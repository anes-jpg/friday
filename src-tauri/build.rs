fn main() {
    // Tauri's Windows resource compiler does not track icon files itself.
    // Rebuild the resource and application context whenever approved artwork changes.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build();
}
