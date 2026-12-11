//! A whole screen's pure parts (docs/computer-protocol.md §30 "A whole screen"): the input record as
//! `src/shared/video/nsl1.ts` writes it, the HID-to-scan-code table, the point over the virtual desktop, and the
//! plate the secure desktop shows as.

use tc_computer_win::video::picture::{secure_plate, Picture};
use tc_computer_win::video::screen::{decode, pc_key, PcKey, Post, ScreenButton, ScreenGeometry, ScreenHeld, ScreenInput};

fn record(kind: u8, code: u16, value: i32, x: u16, y: u16, buttons: u16, modifiers: u16) -> Vec<u8> {
    let mut b = vec![kind, 0];
    b.extend(code.to_be_bytes());
    b.extend(value.to_be_bytes());
    b.extend(x.to_be_bytes());
    b.extend(y.to_be_bytes());
    b.extend(buttons.to_be_bytes());
    b.extend(modifiers.to_be_bytes());
    b
}

#[test]
fn records_decode_as_the_host_writes_them() {
    assert_eq!(decode(&record(1, 0x04, 0, 0, 0, 0, 1)), Ok(ScreenInput::KeyDown(0x04)));
    assert_eq!(decode(&record(3, 0, 0, 100, 200, 1, 0)), Ok(ScreenInput::PointerMove { x: 100, y: 200 }));
    assert_eq!(decode(&record(5, 3, 0, 1, 2, 0, 0)), Ok(ScreenInput::ButtonUp { button: ScreenButton::Right, x: 1, y: 2 }));
    assert_eq!(decode(&record(6, 0, -240, 5, 6, 0, 0)), Ok(ScreenInput::Wheel { horizontal: false, delta: -240, x: 5, y: 6 }));
    assert_eq!(decode(&record(7, 0, 0, 0, 0, 0, 0)), Ok(ScreenInput::ReleaseAll));
    assert_eq!(decode(&record(8, 0, 0xE9, 0, 0, 0, 0)), Ok(ScreenInput::Text('é')));
}

#[test]
fn what_parse_input_refuses_is_refused() {
    for bad in [
        record(0, 0, 0, 0, 0, 0, 0),
        record(9, 0, 0, 0, 0, 0, 0),
        record(1, 232, 0, 0, 0, 0, 0),
        record(1, 4, 1, 0, 0, 0, 0),
        record(3, 1, 0, 0, 0, 0, 0),
        record(4, 4, 0, 0, 0, 0, 0),
        record(6, 2, 120, 0, 0, 0, 0),
        record(6, 0, 100, 0, 0, 0, 0),
        record(6, 0, 1320, 0, 0, 0, 0),
        record(7, 0, 0, 0, 0, 1, 0),
        record(8, 0, 0xD800, 0, 0, 0, 0),
        record(8, 0, 0, 0, 0, 0, 0),
        record(8, 0, 65, 0, 0, 0, 1),
        record(1, 4, 0, 0, 0, 32, 0),
    ] {
        assert!(decode(&bad).is_err(), "{bad:?}");
    }
    assert!(decode(&[1, 0, 0]).is_err());
    let mut flagged = record(1, 4, 0, 0, 0, 0, 0);
    flagged[1] = 1;
    assert!(decode(&flagged).is_err());
}

#[test]
fn hid_codes_are_the_pc_keyboard_s_scan_codes() {
    let scan = |code| Some(PcKey::Scan { code, extended: false });
    let ext = |code| Some(PcKey::Scan { code, extended: true });
    assert_eq!(pc_key(0x04), scan(0x1E)); // A
    assert_eq!(pc_key(0x1D), scan(0x2C)); // Z
    assert_eq!(pc_key(0x1E), scan(0x02)); // 1
    assert_eq!(pc_key(0x27), scan(0x0B)); // 0
    assert_eq!(pc_key(0x28), scan(0x1C)); // Enter
    assert_eq!(pc_key(0x39), scan(0x3A)); // CapsLock
    assert_eq!(pc_key(0x43), scan(0x44)); // F10
    assert_eq!(pc_key(0x45), scan(0x58)); // F12
    assert_eq!(pc_key(0x4F), ext(0x4D)); // →
    assert_eq!(pc_key(0x58), ext(0x1C)); // keypad Enter
    assert_eq!(pc_key(0x62), scan(0x52)); // keypad 0
    assert_eq!(pc_key(0xE3), ext(0x5B)); // the Windows key
    assert_eq!(pc_key(0xE6), ext(0x38)); // AltGr
    assert_eq!(pc_key(0x48), Some(PcKey::Vk(0x13))); // Pause
    assert_eq!(pc_key(0x53), Some(PcKey::Vk(0x90))); // NumLock
    assert_eq!(pc_key(0x66), None);
    assert_eq!(pc_key(0), None);
}

#[test]
fn a_share_of_the_picture_lands_on_its_monitor_over_the_virtual_desktop() {
    // the primary monitor right of one at negative x
    let g = ScreenGeometry { monitor: (0, 0, 1920, 1080), virtual_desktop: (-1280, 0, 3200, 1080) };
    assert_eq!(g.absolute(0, 0), (26222, 0));
    assert_eq!(g.absolute(65535, 65535), (65535, 65535));
    let alone = ScreenGeometry { monitor: (0, 0, 1920, 1080), virtual_desktop: (0, 0, 1920, 1080) };
    assert_eq!(alone.absolute(32768, 32768), (32768, 32768));
}

#[test]
fn what_is_held_goes_up_once_and_modifiers_last() {
    let g = ScreenGeometry { monitor: (0, 0, 100, 100), virtual_desktop: (0, 0, 100, 100) };
    let mut held = ScreenHeld::default();
    held.posts(&ScreenInput::KeyDown(0xE0), &g);
    held.posts(&ScreenInput::KeyDown(0x04), &g);
    // a repeat of a held key posts it again, as a held key on a PC repeats
    assert_eq!(held.posts(&ScreenInput::KeyDown(0x04), &g).len(), 1);
    held.posts(&ScreenInput::ButtonDown { button: ScreenButton::Middle, x: 0, y: 0 }, &g);
    // an up of nothing held posts nothing
    assert!(held.posts(&ScreenInput::KeyUp(0x05), &g).is_empty());
    assert!(held.posts(&ScreenInput::ButtonUp { button: ScreenButton::Left, x: 0, y: 0 }, &g).is_empty());
    assert!(held.holds());
    assert_eq!(
        held.release(),
        [
            Post::Button { button: ScreenButton::Middle, up: true },
            Post::Key { key: PcKey::Scan { code: 0x1E, extended: false }, up: true },
            Post::Key { key: PcKey::Scan { code: 0x1D, extended: false }, up: true },
        ]
    );
    assert!(!held.holds());
    assert!(held.release().is_empty());
}

#[test]
fn the_plate_dims_the_last_picture_and_draws_a_padlock() {
    let last = Picture::solid(240, 160, [200, 120, 40, 255], 5);
    let plate = secure_plate(&last, 9);
    assert_eq!((plate.width, plate.height, plate.at_us), (240, 160, 9));
    let px = |x: usize, y: usize| plate.bgra[(y * 240 + x) * 4..(y * 240 + x) * 4 + 4].to_vec();
    assert_eq!(px(0, 0), [50, 30, 10, 255]);
    // the padlock's body sits just below the middle
    assert_eq!(px(120, 90), [235, 235, 235, 255]);
}
