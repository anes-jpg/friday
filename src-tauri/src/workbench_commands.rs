use std::io::Read;

/// Read-only previews are bounded; large or binary files never enter the text editor.
#[tauri::command]
pub fn workbench_read_bytes(path: String) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(&path).map_err(|e| format!("Cannot open file: {e}"))?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Select a file.".into());
    }
    let mut bytes = Vec::new();
    file.take(16 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err("Preview supports files up to 16 MB.".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn workbench_choose_files() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        use std::sync::{
            atomic::{AtomicBool, Ordering},
            Arc,
        };
        struct PickerLifetime(Arc<AtomicBool>);
        impl Drop for PickerLifetime {
            fn drop(&mut self) {
                self.0.store(true, Ordering::Release);
            }
        }
        let lifetime = PickerLifetime(Arc::new(AtomicBool::new(false)));
        let cancelled = lifetime.0.clone();
        let (send, receive) = tokio::sync::oneshot::channel();
        std::thread::spawn(move || {
            let result = native_choose_files(cancelled);
            let _ = send.send(result);
        });
        receive
            .await
            .map_err(|_| "The native file picker was interrupted.".to_string())?
    }
    #[cfg(not(windows))]
    Err("File selection requires the Windows app.".into())
}

#[cfg(windows)]
fn native_choose_files(
    cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<Vec<String>, String> {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use windows_webview::Win32::{
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{
            FileOpenDialog, IFileOpenDialog, FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST,
            FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
        },
    };
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe {
                CoUninitialize();
            }
        }
    }
    struct Monitor {
        done: Arc<AtomicBool>,
        worker: Option<std::thread::JoinHandle<()>>,
    }
    impl Drop for Monitor {
        fn drop(&mut self) {
            self.done.store(true, Ordering::Release);
            if let Some(worker) = self.worker.take() {
                let _ = worker.join();
            }
        }
    }
    unsafe extern "system" fn cancel_dialog(
        window: windows_webview::Win32::Foundation::HWND,
        _: windows_webview::Win32::Foundation::LPARAM,
    ) -> windows_webview::core::BOOL {
        use windows_webview::Win32::{
            Foundation::{LPARAM, WPARAM},
            UI::WindowsAndMessaging::{GetClassNameW, PostMessageW, WM_CLOSE},
        };
        let mut class = [0u16; 32];
        let length = GetClassNameW(window, &mut class);
        if length > 0 && String::from_utf16_lossy(&class[..length as usize]) == "#32770" {
            let _ = PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
        windows_webview::core::BOOL(1)
    }
    // This fresh owned thread initializes and releases its own STA. COM dialog
    // interfaces never cross threads or enter webpage code.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let _apartment = Apartment;
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("The Windows file picker could not open: {e}"))?;
        dialog
            .SetOptions(
                FOS_ALLOWMULTISELECT
                    | FOS_FILEMUSTEXIST
                    | FOS_PATHMUSTEXIST
                    | FOS_FORCEFILESYSTEM
                    | FOS_NOCHANGEDIR,
            )
            .map_err(|e| e.to_string())?;
        if cancelled.load(Ordering::Acquire) {
            return Ok(vec![]);
        }
        let thread = windows::Win32::System::Threading::GetCurrentThreadId();
        let done = Arc::new(AtomicBool::new(false));
        let monitor_done = done.clone();
        let _monitor = Monitor {
            done,
            worker: Some(std::thread::spawn(move || {
                while !monitor_done.load(Ordering::Acquire) {
                    if cancelled.load(Ordering::Acquire) {
                        // Only this fresh picker thread's native dialog can receive
                        // WM_CLOSE. Joining the monitor prevents thread-id reuse.
                        let _ = windows_webview::Win32::UI::WindowsAndMessaging::EnumThreadWindows(
                            thread,
                            Some(cancel_dialog),
                            windows_webview::Win32::Foundation::LPARAM(0),
                        );
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
            })),
        };
        if let Err(error) = dialog.Show(None) {
            if error.code().0 == 0x800704c7u32 as i32 {
                return Ok(vec![]);
            }
            return Err(format!("The Windows file picker failed: {error}"));
        }
        let selected = dialog.GetResults().map_err(|e| e.to_string())?;
        let count = selected.GetCount().map_err(|e| e.to_string())?;
        let mut paths = Vec::new();
        for index in 0..count {
            let item = selected.GetItemAt(index).map_err(|e| e.to_string())?;
            let raw = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|e| e.to_string())?;
            paths.push(webview2_com::take_pwstr(raw));
        }
        Ok(paths)
    }
}
