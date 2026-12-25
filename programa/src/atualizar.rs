//! Installing a new version without the window of the Windows installer. A copy of this program, outside the
//! installation, shows the progress in a window like the ones of the Primorion, runs the installer without a
//! window and opens the new version at the end. The installed program cannot do it: it is one of the files replaced.
use std::{
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::{Duration, Instant},
};

use tauri::{webview::WebviewWindowBuilder, AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow};

use crate::{behind, dark, data_folder, encoded, ACTIONS, WINDOW};

const FLAG: &str = "--atualizando";
/// Copying the files takes less than a minute, also in a slow computer. After this, the person is told.
const LIMIT: Duration = Duration::from_secs(6 * 60);

/// Starts the copy. False when it was not possible, and then the installer opens as it always did.
pub fn start(installer: &Path, again: bool) -> bool {
    let copied = || -> std::io::Result<()> {
        let own = std::env::current_exe()?;
        let folder = data_folder().join("atualizador");
        std::fs::create_dir_all(&folder)?;
        let copy = folder.join(if cfg!(windows) { "harness-atualizador.exe" } else { "harness-atualizador" });
        std::fs::copy(&own, &copy)?;
        let library = own.with_file_name("WebView2Loader.dll");
        if library.exists() {
            std::fs::copy(&library, folder.join("WebView2Loader.dll"))?;
        }
        // The folder of the installation must not be the current one of anything: it is emptied.
        Command::new(copy).current_dir(&folder).arg(FLAG).arg(installer).arg(&own).arg(if again { "abrir" } else { "fechar" }).spawn()?;
        Ok(())
    };
    copied().is_ok()
}

struct Order {
    installer: PathBuf,
    program: PathBuf,
    again: bool,
}
/// The order, when this is the copy.
fn order() -> Option<Order> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != FLAG {
        return None;
    }
    Some(Order { installer: args.next()?.into(), program: args.next()?.into(), again: args.next()? == "abrir" })
}

/// Runs the copy to its end. False when this is the program itself.
pub fn run() -> bool {
    let Some(order) = order() else { return false };
    let program = order.program.clone();
    tauri::Builder::default()
        .setup(move |app| {
            let app = app.handle().clone();
            let (inside, open) = (app.clone(), order.program.clone());
            let window = WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::App(format!("index.html#{}&atualizando", if dark() { "escuro" } else { "claro" }).into()))
                .title("Primorion")
                .inner_size(520.0, 380.0)
                .resizable(false)
                .minimizable(false)
                .maximizable(false)
                .center()
                // Its own folder: the new version opens while this window still exists.
                .data_directory(data_folder().join("atualizador").join("janela"))
                .background_color(behind())
                .on_navigation(move |url| {
                    if url.host_str() == Some(ACTIONS) {
                        if url.path() == "/tentar" {
                            let _ = Command::new(&open).spawn();
                        }
                        inside.exit(0);
                        return false;
                    }
                    crate::is_local_page(url)
                })
                .build()?;
            thread::spawn(move || install(&app, &window, &order));
            Ok(())
        })
        .build(tauri::generate_context!())
        .map(|app| {
            app.run(|_, event| {
                // Closing the window in the middle would hide what is still happening.
                if let RunEvent::WindowEvent { event: tauri::WindowEvent::CloseRequested { api, .. }, .. } = event {
                    api.prevent_close();
                }
            })
        })
        // Without a window, the version still goes in and the Primorion still opens.
        .unwrap_or_else(|_| {
            if let Some(order) = crate::atualizar::order() {
                let _ = Command::new(&order.installer).args(["/P", "/UPDATE"]).status();
                if order.again {
                    let _ = Command::new(program).spawn();
                }
            }
        });
    true
}

fn count(folder: &Path) -> usize {
    std::fs::read_dir(folder).map_or(0, |entries| entries.flatten().map(|e| if e.file_type().is_ok_and(|t| t.is_dir()) { count(&e.path()) } else { 1 }).sum())
}

fn install(app: &AppHandle, window: &WebviewWindow, order: &Order) {
    let files = order.program.with_file_name("recursos");
    // The new version has about as many files as the one that is leaving.
    let expected = count(&files).max(1);
    // The program that ordered it is still ending.
    thread::sleep(Duration::from_millis(800));
    let began = Instant::now();
    let mut emptied = false;
    let failed = |reason: &str| {
        let theme = if dark() { "escuro" } else { "claro" };
        let _ = window.eval(format!("location.hash = \"{theme}&naoatualizou={}\"", encoded(reason)));
    };
    // `/S`: no window of the installer. It waits by itself for the files that are still in use.
    let mut child = match Command::new(&order.installer).args(["/S", "/UPDATE"]).spawn() {
        Ok(child) => child,
        Err(_) => return failed("O instalador não abriu. A versão que você tinha continua funcionando."),
    };
    loop {
        match child.try_wait() {
            Ok(None) if began.elapsed() < LIMIT => {
                let now = count(&files);
                emptied = emptied || now * 2 < expected;
                // Real steps: while the old files leave, a little; then, as the new ones arrive.
                let done = if emptied { 8 + (now * 90 / expected).min(90) } else { 4 };
                let _ = window.eval(format!("andamento({done})"));
                thread::sleep(Duration::from_millis(250));
            }
            Ok(Some(status)) if status.success() => break,
            Ok(None) => return failed("Está demorando mais que o normal. Espere um pouco e abra o Primorion de novo."),
            _ => return failed("A instalação não terminou. Tente abrir o Primorion. Se ele não abrir, instale de novo: os seus dados não são apagados."),
        }
    }
    let _ = window.eval("andamento(100)");
    if order.again {
        let _ = Command::new(&order.program).current_dir(order.program.parent().unwrap_or(Path::new("."))).spawn();
    }
    // Long enough for the bar to reach the end and for the new window to appear in its place.
    thread::sleep(Duration::from_millis(if order.again { 1500 } else { 900 }));
    let _ = window.app_handle();
    app.exit(0);
}
