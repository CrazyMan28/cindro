// Release builds on Windows use the GUI subsystem, so no console window opens.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    std::process::exit(cindro_sidebar_lib::launch(std::env::args()));
}
