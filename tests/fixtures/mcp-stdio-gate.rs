#[path = "../../src-tauri/src/mcp_host/stdio_child.rs"]
mod stdio_child;
fn main() {
    std::process::exit(match stdio_child::run() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("{error}");
            1
        }
    });
}
