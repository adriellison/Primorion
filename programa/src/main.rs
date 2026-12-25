//! The desktop program: a window, an icon in the tray and the server of the Primorion, started and ended with it.
//! The screen is the one the server gives. It has no access to this program: no command is exposed to it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod atualizar;

use std::{
    fs::File,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{Color, NewWindowResponse, WebviewWindowBuilder},
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WindowEvent, Wry,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;

const WINDOW: &str = "principal";
const TRAY: &str = "bandeja";
/// Links of the local page. They are caught before any navigation, so nothing is ever requested.
const ACTIONS: &str = "acao.harness";
/// A step in progress has this long to be undone before the server is ended anyway.
const PATIENCE: Duration = Duration::from_secs(60);

#[derive(Default)]
struct Server {
    child: Option<Child>,
    input: Option<ChildStdin>,
    address: Option<Url>,
    ending: bool,
    stopped: bool,
    /// The installer of a new version, opened after the server has ended.
    update: Option<PathBuf>,
    /// Whether the Primorion opens again after it. Not when the person was closing it.
    again: bool,
    /// Which start this is: an answer from an older one is ignored.
    turn: u64,
}
type State = Mutex<Server>;
/// The item of the tray that stops the agents and lets them work again.
struct Agents(MenuItem<Wry>);
/// The menu of the tray and the item that appears first in it while there is a new version.
struct News { menu: Menu<Wry>, item: MenuItem<Wry>, shown: Mutex<bool> }

fn main() {
    if atualizar::run() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| open(app)))
        .plugin(tauri_plugin_autostart::Builder::new().arg("--discreto").build())
        .plugin(tauri_plugin_opener::init())
        .manage(State::default())
        .setup(|app| {
            let app = app.handle();
            tray(app)?;
            window(app, !quiet() && !in_browser())?;
            start(app);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the program could not be prepared")
        .run(|app, event| match event {
            // Closing the window keeps the work going; the icon in the tray shows that it is open.
            RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == WINDOW => {
                api.prevent_close();
                if let Some(window) = app.get_webview_window(WINDOW) {
                    let _ = window.hide();
                }
            }
            RunEvent::Exit => {
                // Dropping the input also asks the server to end.
                app.state::<State>().lock().unwrap().input.take();
            }
            _ => {}
        });
}

fn window(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    let (inside, outside) = (app.clone(), app.clone());
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App(format!("index.html#{}", if dark() { "escuro" } else { "claro" }).into()))
        .title("Primorion")
        .inner_size(1360.0, 860.0)
        .min_inner_size(420.0, 560.0)
        .center()
        .visible(visible)
        .background_color(behind())
        .on_navigation(move |url| {
            if url.host_str() == Some(ACTIONS) {
                match url.path() {
                    "/tentar" => start(&inside),
                    "/fechar" => end_now(&inside),
                    _ => {}
                }
                return false;
            }
            let own = is_local_page(url) || inside.state::<State>().lock().unwrap().address.as_ref().is_some_and(|a| a.origin() == url.origin());
            if !own {
                open_outside(&inside, url);
            }
            own
        })
        .on_new_window(move |url, _| {
            open_outside(&outside, &url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// The theme chosen in the Primorion, kept from the last opening: the first page appears before the server can say it.
fn dark() -> bool {
    match std::fs::read_to_string(data_folder().join("tema")).unwrap_or_default().trim() {
        "dark" => true,
        "light" => false,
        _ => system_dark(),
    }
}
/// The theme of the apps in Windows. Without an answer, light.
#[cfg(windows)]
fn system_dark() -> bool {
    windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|key| key.get_u32("AppsUseLightTheme"))
        .is_ok_and(|light| light == 0)
}
#[cfg(not(windows))]
fn system_dark() -> bool {
    false
}
/// Whether the person chose the browser as the place where the Primorion opens.
fn in_browser() -> bool {
    std::fs::read_to_string(data_folder().join("abrir")).is_ok_and(|t| t.trim() == "browser")
}
/// The colour behind the pages: what shows while one gives place to the other.
fn behind() -> Color {
    if dark() { Color(0x1e, 0x1f, 0x22, 255) } else { Color(0xf3, 0xf6, 0xf9, 255) }
}
fn is_local_page(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || url.as_str() == "about:blank"
}
/// Only web pages go to the browser: a page must not open programs or files.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// Started with Windows: only the icon in the tray.
fn quiet() -> bool {
    std::env::args().any(|a| a == "--discreto")
}
/// The person asked for the Primorion: it opens where they chose. While there is no address yet, the window says what happens.
fn open(app: &AppHandle) {
    let address = app.state::<State>().lock().unwrap().address.clone();
    match address {
        Some(url) if in_browser() => open_outside(app, &url),
        _ => show(app),
    }
}
fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
/// Shows the page of the program itself: opening, ending or an error.
fn page(app: &AppHandle, what: &str) {
    let Some(window) = app.get_webview_window(WINDOW) else { return };
    let base = if cfg!(windows) { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" };
    if let Ok(mut url) = Url::parse(base) {
        url.set_fragment(Some(&format!("{}&{what}", if dark() { "escuro" } else { "claro" })));
        let _ = window.navigate(url);
    }
}
fn encoded(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}
fn failed(app: &AppHandle, reason: &str) {
    hint(app, "Primorion: não abriu");
    page(app, &format!("erro={}", encoded(reason)));
    show(app);
}
fn hint(app: &AppHandle, text: &str) {
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_tooltip(Some(text));
    }
}

// --- The server ---

fn data_folder() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    base.join("AgentHarness")
}

fn command(app: &AppHandle) -> Result<Command, String> {
    // Node.js does not understand the `\\?\` form of a path.
    let base = dunce::simplified(&app.path().resource_dir().map_err(|e| e.to_string())?).join("recursos");
    let node = base.join(if cfg!(windows) { "node.exe" } else { "node" });
    let harness = base.join("harness");
    if !node.exists() || !harness.join("package.json").exists() {
        return Err("A instalação está incompleta. Instale de novo: os seus dados não são apagados.".into());
    }
    let folder = data_folder();
    let _ = std::fs::create_dir_all(&folder);
    let mut command = Command::new(node);
    command
        .arg("--disable-warning=ExperimentalWarning")
        .arg(harness.join("src").join("api").join("server.ts"))
        .arg("--programa")
        .current_dir(&harness)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(File::create(folder.join("programa.log")).map(Stdio::from).unwrap_or_else(|_| Stdio::null()));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: never a terminal.
    }
    Ok(command)
}

fn start(app: &AppHandle) {
    let state = app.state::<State>();
    let mut server = state.lock().unwrap();
    if server.child.is_some() || server.ending {
        return;
    }
    hint(app, "Primorion: abrindo");
    server.turn += 1;
    let turn = server.turn;
    let mut child = match command(app).and_then(|mut c| c.spawn().map_err(|e| e.to_string())) {
        Ok(child) => child,
        Err(reason) => {
            drop(server);
            return later(app, move |app| failed(app, &reason));
        }
    };
    server.input = child.stdin.take();
    let output = child.stdout.take().expect("the output was asked for");
    server.child = Some(child);
    drop(server);
    page(app, "");

    let app = app.clone();
    thread::spawn(move || {
        let mut reason = String::from("O Primorion parou sozinho. O motivo pode estar em programa.log, na pasta AgentHarness dos seus dados.");
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            let Ok(told) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
            match told["estado"].as_str() {
                Some("ajustes") => {
                    let _ = std::fs::write(data_folder().join("tema"), told["tema"].as_str().unwrap_or("system"));
                    let _ = std::fs::write(data_folder().join("abrir"), told["abrir"].as_str().unwrap_or("window"));
                }
                Some("aberto") => {
                    let Some(url) = told["endereco"].as_str().and_then(|a| Url::parse(a).ok()).filter(|u| u.host_str() == Some("127.0.0.1")) else { continue };
                    let version = told["versao"].as_str().unwrap_or("").to_owned();
                    app.state::<State>().lock().unwrap().address = Some(url.clone());
                    later(&app, move |app| {
                        hint(app, &format!("Primorion {version}: aberto"));
                        if let Some(window) = app.get_webview_window(WINDOW) {
                            let _ = window.set_background_color(Some(behind()));
                            let _ = window.navigate(url.clone());
                        }
                        if in_browser() && !quiet() {
                            open_outside(app, &url);
                        }
                    });
                }
                Some(state @ ("parado" | "trabalhando")) => {
                    let stopped = state == "parado";
                    app.state::<State>().lock().unwrap().stopped = stopped;
                    later(&app, move |app| {
                        if let Some(item) = app.try_state::<Agents>() {
                            let _ = item.0.set_text(if stopped { "Religar os agentes" } else { "Parar os agentes" });
                            let _ = item.0.set_enabled(true);
                        }
                    });
                }
                Some(state @ ("atualizar" | "atualizar-ao-sair")) => {
                    let now = state == "atualizar";
                    // Only a file that the server itself put in the data folder, after confirming the signature.
                    let file = told["arquivo"].as_str().map(PathBuf::from).and_then(|f| dunce::canonicalize(f).ok());
                    let own = dunce::canonicalize(data_folder()).ok();
                    if let (Some(file), Some(own)) = (file, own) {
                        if file.starts_with(&own) && file.extension().is_some_and(|e| e == "exe") {
                            {
                                let state = app.state::<State>();
                                let mut server = state.lock().unwrap();
                                // An order to update and open again is not undone by the ending that it started.
                                if server.update.is_none() {
                                    server.update = Some(file);
                                    server.again = now;
                                }
                            }
                            if now {
                                later(&app, end_calmly);
                            }
                        }
                    }
                }
                Some("versao-nova") => {
                    // It comes from the server: only a version number goes to the menu.
                    let version: String = told["versao"].as_str().unwrap_or("").chars().filter(|c| c.is_ascii_digit() || *c == '.').take(24).collect();
                    later(&app, move |app| news(app, &version));
                }
                Some("encerrando") => {
                    let step = encoded(told["passo"].as_str().unwrap_or(""));
                    later(&app, move |app| page(app, &format!("desligando={step}")));
                }
                Some("erro") => reason = told["motivo"].as_str().unwrap_or("erro desconhecido").to_owned(),
                _ => {}
            }
        }
        // The output is over: the server ended. Expected only when it was asked for.
        let state = app.state::<State>();
        let mut server = state.lock().unwrap();
        if server.turn != turn || server.ending {
            return;
        }
        if let Some(mut child) = server.child.take() {
            let _ = child.wait();
        }
        server.input = None;
        server.address = None;
        drop(server);
        later(&app, move |app| failed(app, &reason));
    });
}
fn later(app: &AppHandle, work: impl FnOnce(&AppHandle) + Send + 'static) {
    let own = app.clone();
    let _ = app.run_on_main_thread(move || work(&own));
}

/// Undoes the step in progress, saves and ends. The window and the tray say so meanwhile.
fn end_calmly(app: &AppHandle) {
    {
        let state = app.state::<State>();
        let mut server = state.lock().unwrap();
        if server.ending {
            return;
        }
        server.ending = true;
        if let Some(mut input) = server.input.take() {
            let _ = input.write_all(b"desligar\n");
        }
    }
    hint(app, "Primorion: desligando");
    page(app, "desligando");
    show(app);
    let app = app.clone();
    thread::spawn(move || {
        let began = Instant::now();
        // The server stays in the state meanwhile, so that “Fechar agora” can still end it.
        while began.elapsed() < PATIENCE {
            let over = app.state::<State>().lock().unwrap().child.as_mut().is_none_or(|child| !matches!(child.try_wait(), Ok(None)));
            if over {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        end_now(&app);
    });
}
/// What was in progress asks to be checked at the next opening, as after a power cut.
fn end_now(app: &AppHandle) {
    let mut child = {
        let state = app.state::<State>();
        let mut server = state.lock().unwrap();
        server.ending = true;
        server.input = None;
        server.child.take()
    };
    if let Some(child) = child.as_mut() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let (update, again) = {
        let state = app.state::<State>();
        let mut server = state.lock().unwrap();
        (server.update.take(), server.again)
    };
    if let Some(installer) = update {
        // The progress appears in a window of the Primorion. If it cannot, the installer shows its own, without questions.
        if !atualizar::start(&installer, again) {
            let _ = Command::new(installer).args(if again { &["/P", "/R", "/UPDATE"][..] } else { &["/P", "/UPDATE"][..] }).spawn();
        }
    }
    app.exit(0);
}

// --- The tray ---

fn news(app: &AppHandle, version: &str) {
    let Some(news) = app.try_state::<News>() else { return };
    let mut shown = news.shown.lock().unwrap();
    let _ = news.item.set_text(format!("Atualizar para a {version}"));
    if version.is_empty() == *shown {
        let done = if *shown { news.menu.remove(&news.item) } else { news.menu.prepend(&news.item) };
        if done.is_ok() {
            *shown = !*shown;
        }
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let along = CheckMenuItem::with_id(app, "junto", "Iniciar com o Windows", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
    let agents = MenuItem::with_id(app, "agentes", "Parar os agentes", false, None::<&str>)?;
    app.manage(Agents(agents.clone()));
    let line = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(
        app,
        &[&item("abrir", "Abrir o Primorion")?, &item("navegador", "Abrir no navegador")?, &line()?, &along, &line()?, &agents, &item("desligar", "Desligar o Primorion")?],
    )?;
    app.manage(News { menu: menu.clone(), item: item("versao", "Atualizar")?, shown: Mutex::new(false) });
    let mut icon = TrayIconBuilder::with_id(TRAY)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("Primorion")
        .on_menu_event(move |app, event| match event.id.as_ref() {
            // The notice with the buttons is on every screen of the Primorion.
            "abrir" | "versao" => open(app),
            "navegador" => {
                let address = app.state::<State>().lock().unwrap().address.clone();
                if let Some(url) = address {
                    open_outside(app, &url);
                }
            }
            "junto" => {
                let auto = app.autolaunch();
                let on = auto.is_enabled().unwrap_or(false);
                let _ = if on { auto.disable() } else { auto.enable() };
                let _ = along.set_checked(auto.is_enabled().unwrap_or(false));
            }
            "desligar" => end_calmly(app),
            "agentes" => {
                let state = app.state::<State>();
                let mut server = state.lock().unwrap();
                let order: &[u8] = if server.stopped { b"religar\n" } else { b"parar\n" };
                if let Some(input) = server.input.as_mut() {
                    let _ = input.write_all(order);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                open(tray.app_handle());
            }
        });
    if let Some(image) = app.default_window_icon() {
        icon = icon.icon(image.clone());
    }
    icon.build(app)?;
    Ok(())
}
