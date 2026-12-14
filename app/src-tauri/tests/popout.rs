//! L03: a card's pop-out window (N.widget-popout). Rust checks what the page asks for before it
//! opens anything: the ids, the title, and where the window points.

use cindro_sidebar_lib::desktop::popout::{popout_target, PopoutTarget};

#[test]
fn a_card_gets_a_window_label_and_path() {
    let t: PopoutTarget = popout_target("s_forge", "widget_cpu", "CPU now").unwrap();
    assert!(t.label.starts_with("popout-"));
    assert_eq!(t.path, "popout/s_forge/widget_cpu");
    assert_eq!(t.title, "CPU now");
}

#[test]
fn the_same_card_gets_the_same_label_and_another_card_another() {
    let a = popout_target("s1", "widget_a", "A").unwrap();
    let b = popout_target("s1", "widget_a", "Other title").unwrap();
    let c = popout_target("s1", "widget_b", "A").unwrap();
    assert_eq!(a.label, b.label);
    assert_ne!(a.label, c.label);
    assert!(a.label.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'));
}

#[test]
fn a_card_id_with_colons_is_encoded_in_the_path() {
    let t = popout_target("s1", "__todo__:s1", "Todo").unwrap();
    assert_eq!(t.path, "popout/s1/__todo__%3As1");
}

#[test]
fn odd_ids_are_refused() {
    for (sid, card) in [
        ("", "widget_a"),
        ("s1", ""),
        ("../x", "widget_a"),
        ("s1", "a/b"),
        ("s1", "a b"),
        ("s1", "a?b"),
        ("s1", "a#b"),
        (&"s".repeat(65) as &str, "widget_a"),
        ("s1", &"w".repeat(97) as &str),
    ] {
        assert!(popout_target(sid, card, "t").is_err(), "{sid:?} {card:?}");
    }
}

#[test]
fn the_title_is_cut_to_100_and_loses_control_characters() {
    let t = popout_target("s1", "widget_a", &format!("Hi\u{0007}\nthere{}", "x".repeat(200))).unwrap();
    assert!(t.title.starts_with("Hi there"));
    assert!(t.title.chars().count() <= 100);
    assert!(!t.title.chars().any(char::is_control));
    assert_eq!(popout_target("s1", "widget_a", "").unwrap().title, "Cindro");
}
