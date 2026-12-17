// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[path = "mcp_host/stdio_child.rs"]
mod mcp_stdio_child;

fn main() {
    if std::env::args_os().nth(1).is_some_and(|arg|arg=="--dsh-native-epoch-pulse") {
        let code=match friday_lib::dsh_native_epoch::pulse_main(){Ok(())=>0,Err(_)=>1};std::process::exit(code);
    }
    if std::env::args_os().nth(1).is_some_and(|arg|arg=="--dsh-native-epoch-guardian") {
        let code=match friday_lib::dsh_native_epoch::guardian_main(){Ok(())=>0,Err(error)=>{eprintln!("{error}");1}};
        std::process::exit(code);
    }
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--mcp-stdio-child")
    {
        let code = match mcp_stdio_child::run() {
            Ok(code) => code,
            Err(error) => {
                eprintln!("{error}");
                1
            }
        };
        std::process::exit(code);
    }
    std::panic::set_hook(Box::new(|info| {
        let msg = format!("PANIC: {}", info);
        let _ = std::fs::write("friday_panic.log", &msg);
        eprintln!("{}", msg);
    }));

    friday_lib::run();
}
