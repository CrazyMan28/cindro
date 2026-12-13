// Release builds on Windows use the GUI subsystem, so no console window opens.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // args() panics on an argument that is not valid Unicode; a launcher could pass one.
    let args = std::env::args_os().map(|a| a.to_string_lossy().into_owned());
    std::process::exit(cindro_sidebar_lib::launch(args));
}
