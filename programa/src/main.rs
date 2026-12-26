//! The desktop program: a window, an icon in the tray and the server of the Primorion, started and ended with it.
//! The screen is the one the server gives. It has no access to this program: no command is exposed to it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod atualizar;
mod componente;

use std::{
    fs::File,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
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
/// The window with only the installer of an item.
const BOX: &str = "caixa";
const TRAY: &str = "bandeja";
/// Links of the local page. They are caught before any navigation, so nothing is ever requested.
const ACTIONS: &str = "acao.harness";
/// Told to every page before it loads: this is the window of the program. It gives no access to anything.
const MAXIMIZED: &str = "dispatchEvent(new CustomEvent('primorion-janela', { detail: ";
/// A step in progress has this long to be undone before the server is ended anyway.
const PATIENCE: Duration = Duration::from_secs(60);

#[derive(Default)]
struct Server {
    child: Option<Child>,
    input: Option<ChildStdin>,
    /// A file of an item opened with two clicks while the server was still starting.
    waiting: Option<PathBuf>,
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
    if !componente::ready() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, folder| {
            // Two clicks on a file bring only the installer. The window of the program stays as it was, open or in the tray.
            match given(args, folder.as_ref()) {
                Some(file) => hand_over(app, file),
                None => open(app),
            }
        }))
        .plugin(tauri_plugin_autostart::Builder::new().arg("--discreto").build())
        .plugin(tauri_plugin_opener::init())
        .manage(State::default())
        .setup(|app| {
            let app = app.handle();
            tray(app)?;
            app.state::<State>().lock().unwrap().waiting = given(std::env::args().collect(), &std::env::current_dir().unwrap_or_default());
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
            // The button of the bar changes with the window, whoever maximized it.
            RunEvent::WindowEvent { label, event: WindowEvent::Resized(_), .. } if label == WINDOW => {
                if let Some(window) = app.get_webview_window(WINDOW) {
                    let _ = window.eval(format!("{MAXIMIZED}{} }}))", window.is_maximized().unwrap_or(false)));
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
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App(format!("index.html#{}", look()).into()))
        .title("Primorion")
        .inner_size(1360.0, 860.0)
        .min_inner_size(420.0, 560.0)
        .center()
        .decorations(!own_bar())
        .shadow(true)
        // Files dropped on the window go to the page, which shows the installer.
        .disable_drag_drop_handler()
        .initialization_script(format!("window.primorionJanela = {{ barra: {} }};", own_bar()))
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
            if url.host_str() == Some(ACTIONS) {
                frame(&outside, url.path());
            } else {
                open_outside(&outside, &url);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// The file of an item in what Windows passed to the program. Anything else that comes there is ignored.
fn given(args: Vec<String>, folder: &Path) -> Option<PathBuf> {
    args.into_iter().skip(1).map(|a| folder.join(a)).find(|f| {
        let kind = f.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        // The long names are the ones of the files made until 0.32.
        matches!(kind.strip_prefix("primorion-").or(kind.strip_prefix('p')).unwrap_or(""), "tema" | "agente" | "skill" | "fluxo") && f.is_file()
    })
}
/// Only the path goes to the server. The person sees what is inside and decides there.
fn hand_over(app: &AppHandle, file: PathBuf) {
    let path = file.to_string_lossy().into_owned();
    if path.contains(['\n', '\r']) {
        return;
    }
    let state = app.state::<State>();
    let mut server = state.lock().unwrap();
    if server.address.is_none() {
        server.waiting = Some(file);
        return;
    }
    if let Some(input) = server.input.as_mut() {
        let _ = input.write_all(format!("arquivo {path}\n").as_bytes());
        let _ = input.flush();
    }
    drop(server);
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(std::time::Duration::from_millis(250));
        if let Some(window) = app.get_webview_window(BOX) {
            // Already open: the next file takes the place of the one that is there.
            let _ = window.eval("dispatchEvent(new Event('primorion-arquivo'))");
            let _ = window.unminimize();
            let _ = window.set_focus();
        } else if installer_box(&app).is_err() {
            later(&app, open);
        }
    });
}
/// Built outside the main thread: Windows would wait for itself forever.
fn installer_box(app: &AppHandle) -> tauri::Result<()> {
    let Some(mut url) = app.state::<State>().lock().unwrap().address.clone() else { return Ok(()) };
    let (origin, inside) = (url.origin(), app.clone());
    url.set_fragment(Some("/instalador"));
    WebviewWindowBuilder::new(app, BOX, WebviewUrl::External(url))
        .title("Instalador do Primorion")
        .inner_size(820.0, 640.0)
        .min_inner_size(560.0, 480.0)
        .center()
        .decorations(false)
        .shadow(true)
        .visible(false)
        .background_color(behind())
        .on_navigation(move |url| url.origin() == origin)
        .on_new_window(move |url, _| {
            if url.host_str() == Some(ACTIONS) {
                boxed(&inside, url.path());
            }
            NewWindowResponse::Deny
        })
        .build()?;
    // It appears when the page says that it is drawn. If it never says, it appears anyway, and shows why.
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(4));
        if let Some(window) = app.get_webview_window(BOX) {
            let _ = window.show();
        }
    });
    Ok(())
}
/// What the installer asks. The way to open is only letters, numbers, traces and bars.
fn boxed(app: &AppHandle, what: &str) {
    let Some(window) = app.get_webview_window(BOX) else { return };
    match what {
        "/arrastar" => drop(window.start_dragging()),
        "/caixa-pronta" => {
            let _ = window.show();
            let _ = window.set_focus();
        }
        "/fechar-caixa" => drop(window.close()),
        _ => {
            let Some(way) = what.strip_prefix("/abrir/").filter(|w| w.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '/' | '_'))) else { return };
            let address = app.state::<State>().lock().unwrap().address.clone();
            if let (true, Some(mut url)) = (in_browser(), address) {
                url.set_fragment(Some(&format!("/{way}")));
                return open_outside(app, &url);
            }
            if let Some(main) = app.get_webview_window(WINDOW) {
                let _ = main.eval(format!("location.hash = '#/{way}'"));
            }
            show(app);
        }
    }
}

/// What the bar drawn by the Primorion asks. Only the window moves: nothing here reads or changes anything else.
fn frame(app: &AppHandle, what: &str) {
    let Some(window) = app.get_webview_window(WINDOW) else { return };
    let _ = match what {
        "/arrastar" => window.start_dragging(),
        "/minimizar" => window.minimize(),
        "/maximizar" if window.is_maximized().unwrap_or(false) => window.unmaximize(),
        "/maximizar" => window.maximize(),
        // The same as the X of Windows: the work goes on, and the icon stays in the tray.
        "/esconder" => window.hide(),
        _ => Ok(()),
    };
}
/// Whether the bar of the window is the one of the Primorion. The person can go back to the one of Windows.
fn own_bar() -> bool {
    !std::fs::read_to_string(data_folder().join("barra")).is_ok_and(|t| t.trim() == "windows")
}
/// How the pages of the program itself look: the theme, whether they draw the bar, and the scene of the time of the year.
fn look() -> String {
    // Two answers for each season, in the order of SEASONS. Only the four known ones go on to the address of the page.
    let kept = std::fs::read_to_string(data_folder().join("cena")).unwrap_or_default();
    let scene: Vec<_> = kept.trim().split('-').filter(|s| matches!(*s, "auto" | "on" | "still" | "off")).collect();
    let scene = if scene.len() >= 2 && scene.len() % 2 == 0 { scene.join("-") } else { "on-on".into() };
    let moves = match std::fs::read_to_string(data_folder().join("mover")).unwrap_or_default().trim() {
        "auto" => "auto",
        "still" => "still",
        _ => "on",
    };
    format!("{}{}+cena-{scene}+mover-{moves}", if dark() { "escuro" } else { "claro" }, if own_bar() { "+barra" } else { "" })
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
        url.set_fragment(Some(&format!("{}&{what}", look())));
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
                    let _ = std::fs::write(data_folder().join("barra"), told["barra"].as_str().unwrap_or("primorion"));
                    let _ = std::fs::write(data_folder().join("cena"), told["cena"].as_str().unwrap_or("on-on"));
                    let _ = std::fs::write(data_folder().join("mover"), told["mover"].as_str().unwrap_or("on"));
                    later(&app, |app| {
                        if let Some(window) = app.get_webview_window(WINDOW) {
                            // Only when it changed: Windows redraws the whole window.
                            if window.is_decorated().is_ok_and(|now| now == own_bar()) {
                                let _ = window.set_decorations(!own_bar());
                            }
                        }
                    });
                }
                Some("aberto") => {
                    let Some(url) = told["endereco"].as_str().and_then(|a| Url::parse(a).ok()).filter(|u| u.host_str() == Some("127.0.0.1")) else { continue };
                    let version = told["versao"].as_str().unwrap_or("").to_owned();
                    let waiting = {
                        let state = app.state::<State>();
                        let mut server = state.lock().unwrap();
                        server.address = Some(url.clone());
                        server.waiting.take()
                    };
                    if let Some(file) = waiting {
                        hand_over(&app, file);
                    }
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
