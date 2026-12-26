//! The window is drawn by WebView2, a part of Windows that a clean computer may not have. Without it nothing could be shown,
//! so this speaks through a plain box of Windows and offers to bring it.

#[cfg(not(windows))]
pub fn ready() -> bool {
    true
}

#[cfg(windows)]
pub fn ready() -> bool {
    use std::{thread, time::Duration};
    let there = || tauri::webview_version().is_ok();
    if there() {
        return true;
    }
    if !ask("O Primorion precisa do WebView2, um componente gratuito da Microsoft que falta neste Windows.\n\nInstalar agora? Leva um ou dois minutos e precisa de internet.") {
        return false;
    }
    if bring() {
        // The installer of Microsoft may answer before the end.
        for _ in 0..120 {
            if there() {
                return true;
            }
            thread::sleep(Duration::from_secs(1));
        }
    }
    tell("Não consegui instalar o WebView2. Confira a internet e abra o Primorion de novo.\n\nSe preferir, baixe na página da Microsoft:\nhttps://developer.microsoft.com/microsoft-edge/webview2");
    false
}

/// From the address of Microsoft, with the `curl` that comes with Windows. Its own window shows the progress.
#[cfg(windows)]
fn bring() -> bool {
    use std::{os::windows::process::CommandExt, path::PathBuf, process::Command};
    let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| "C:\\Windows".into()).join("System32");
    let file = std::env::temp_dir().join(format!("PrimorionWebView2-{}.exe", std::process::id()));
    let came = Command::new(system.join("curl.exe"))
        .args(["-sSL", "--fail", "--retry", "3", "-o"])
        .arg(&file)
        .arg("https://go.microsoft.com/fwlink/p/?LinkId=2124703")
        .creation_flags(0x0800_0000)
        .status()
        .is_ok_and(|s| s.success());
    let done = came && Command::new(&file).arg("/install").status().is_ok();
    let _ = std::fs::remove_file(&file);
    done
}
#[cfg(windows)]
fn show(text: &str, style: u32) -> i32 {
    let wide = |t: &str| t.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (text, title) = (wide(text), wide("Primorion"));
    // Both texts end in zero and live until the box is closed.
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), style) }
}
/// Yes or no, in front of the other windows.
#[cfg(windows)]
fn ask(text: &str) -> bool {
    show(text, 0x4 | 0x40 | 0x1_0000) == 6
}
#[cfg(windows)]
fn tell(text: &str) {
    show(text, 0x30 | 0x1_0000);
}
