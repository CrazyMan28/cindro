// Release builds on Windows use the GUI subsystem, so no console window opens.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if cindro_sidebar_lib::selftest_requested(std::env::args_os()) {
        std::process::exit(cindro_sidebar_lib::run_selftest());
    }
    cindro_sidebar_lib::run();
}
