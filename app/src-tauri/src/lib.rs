// F01 red: the tests below describe the selftest entry point; the code does not exist yet.

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selftest_flag_is_detected_after_argv0() {
        assert!(selftest_requested(["cindro-sidebar", "--selftest"]));
        assert!(selftest_requested([
            "cindro-sidebar",
            "--toggle",
            "--selftest"
        ]));
    }

    #[test]
    fn selftest_flag_is_not_detected_when_absent_or_only_argv0() {
        assert!(!selftest_requested(["cindro-sidebar"]));
        assert!(!selftest_requested(["--selftest"]));
        assert!(!selftest_requested(["cindro-sidebar", "--selftest=1"]));
        assert!(!selftest_requested(["cindro-sidebar", "--", "--selftest"]));
    }

    #[test]
    fn selftest_report_checks_the_bundled_config() {
        let report = selftest().expect("selftest passes on the bundled config");
        assert_eq!(report.product_name, "Cindro");
        assert_eq!(report.identifier, "com.cindro.app");
        assert!(report.has_main_window);
    }
}
