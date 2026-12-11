//! A PC's whole screen driven from another of his computers (docs/computer-protocol.md §30 "A whole screen"): the
//! input records the host writes on the bytes pipe under a screen stream's number, decoded as
//! `src/shared/video/nsl1.ts` `parseInput` decodes them (and refusing what it refuses), and turned into what
//! `SendInput` posts: a key by its scan code (USB HID usage to PS/2 set 1, so the PC's own layout reads it), text by
//! UTF-16 unit, the pointer absolute over the virtual desktop. What the stream holds down is kept, so release all and
//! the stream's end let go of all of it. Pure; `platform::io` posts. `ScreenInput.swift` is the Mac's.

use std::collections::BTreeSet;

pub const INPUT_TYPE: u8 = 3;
pub const RECORD_BYTES: usize = 16;

/// A pointer button as the record names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ScreenButton {
    Left = 1,
    Middle = 2,
    Right = 3,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ScreenInput {
    /// a key by its HID usage code
    KeyDown(u16),
    KeyUp(u16),
    PointerMove { x: u16, y: u16 },
    ButtonDown { button: ScreenButton, x: u16, y: u16 },
    ButtonUp { button: ScreenButton, x: u16, y: u16 },
    /// a multiple of 120 a notch; positive turns the wheel away from the person (up, or left)
    Wheel { horizontal: bool, delta: i32, x: u16, y: u16 },
    ReleaseAll,
    Text(char),
}

/// One record's 16 bytes, big-endian, as `encodeInputRecord` writes them.
pub fn decode(b: &[u8]) -> Result<ScreenInput, String> {
    if b.len() != RECORD_BYTES {
        return Err("Invalid input message".into());
    }
    let u16_at = |i: usize| u16::from_be_bytes([b[i], b[i + 1]]);
    let (kind, code, value) = (b[0], u16_at(2), i32::from_be_bytes([b[4], b[5], b[6], b[7]]));
    let (x, y, buttons, modifiers) = (u16_at(8), u16_at(10), u16_at(12), u16_at(14));
    if b[1] != 0 || !(1..=8).contains(&kind) {
        return Err("Unknown input type".into());
    }
    if buttons > 31 || modifiers > 255 {
        return Err("Invalid input masks".into());
    }
    if kind != 6 && kind != 8 && value != 0 {
        return Err("Invalid input value".into());
    }
    let button = || match code {
        1 => Ok(ScreenButton::Left),
        2 => Ok(ScreenButton::Middle),
        3 => Ok(ScreenButton::Right),
        _ => Err("Invalid button".to_string()),
    };
    Ok(match kind {
        1 | 2 if code > 231 => return Err("Invalid key".into()),
        1 => ScreenInput::KeyDown(code),
        2 => ScreenInput::KeyUp(code),
        3 if code != 0 => return Err("Invalid pointer move".into()),
        3 => ScreenInput::PointerMove { x, y },
        4 => ScreenInput::ButtonDown { button: button()?, x, y },
        5 => ScreenInput::ButtonUp { button: button()?, x, y },
        6 if code > 1 || value % 120 != 0 || !(-1200..=1200).contains(&value) => return Err("Invalid wheel".into()),
        6 => ScreenInput::Wheel { horizontal: code == 1, delta: value, x, y },
        7 if code != 0 || value != 0 || buttons != 0 || modifiers != 0 => return Err("Invalid release".into()),
        7 => ScreenInput::ReleaseAll,
        _ => match (code, buttons, modifiers, u32::try_from(value).ok().and_then(char::from_u32)) {
            (0, 0, 0, Some(c)) if c != '\0' => ScreenInput::Text(c),
            _ => return Err("Invalid Unicode scalar".into()),
        },
    })
}

/// A key as `SendInput` takes it: a set 1 scan code (with the E0 prefix as `extended`), or a virtual key where a scan
/// code will not do (Pause's E1 sequence, NumLock).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PcKey {
    Scan { code: u16, extended: bool },
    Vk(u16),
}

const fn s(code: u16) -> Option<PcKey> {
    Some(PcKey::Scan { code, extended: false })
}
const fn e(code: u16) -> Option<PcKey> {
    Some(PcKey::Scan { code, extended: true })
}

/// A HID usage code's key on a PC; None for one a PC keyboard has not.
pub fn pc_key(hid: u16) -> Option<PcKey> {
    const LETTERS: [u16; 26] = [0x1E, 0x30, 0x2E, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32, 0x31, 0x18, 0x19, 0x10, 0x13, 0x1F, 0x14, 0x16, 0x2F, 0x11, 0x2D, 0x15, 0x2C];
    // Enter … CapsLock (0x28…0x39)
    const ROW: [u16; 18] = [0x1C, 0x01, 0x0E, 0x0F, 0x39, 0x0C, 0x0D, 0x1A, 0x1B, 0x2B, 0x2B, 0x27, 0x28, 0x29, 0x33, 0x34, 0x35, 0x3A];
    // Keypad 1 … Keypad . (0x59…0x63)
    const PAD: [u16; 11] = [0x4F, 0x50, 0x51, 0x4B, 0x4C, 0x4D, 0x47, 0x48, 0x49, 0x52, 0x53];
    // F13 … F24 (0x68…0x73)
    const HIGH_F: [u16; 12] = [0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x76];
    match hid {
        0x04..=0x1D => s(LETTERS[(hid - 0x04) as usize]),
        // 1 … 9, then 0
        0x1E..=0x27 => s(hid - 0x1E + 0x02),
        0x28..=0x39 => s(ROW[(hid - 0x28) as usize]),
        0x3A..=0x43 => s(hid - 0x3A + 0x3B),
        0x44 => s(0x57),
        0x45 => s(0x58),
        0x46 => e(0x37),
        0x47 => s(0x46),
        0x48 => Some(PcKey::Vk(0x13)),
        0x49 => e(0x52),
        0x4A => e(0x47),
        0x4B => e(0x49),
        0x4C => e(0x53),
        0x4D => e(0x4F),
        0x4E => e(0x51),
        0x4F => e(0x4D),
        0x50 => e(0x4B),
        0x51 => e(0x50),
        0x52 => e(0x48),
        0x53 => Some(PcKey::Vk(0x90)),
        0x54 => e(0x35),
        0x55 => s(0x37),
        0x56 => s(0x4A),
        0x57 => s(0x4E),
        0x58 => e(0x1C),
        0x59..=0x63 => s(PAD[(hid - 0x59) as usize]),
        0x64 => s(0x56),
        0x65 => e(0x5D),
        0x67 => s(0x59),
        0x68..=0x73 => s(HIGH_F[(hid - 0x68) as usize]),
        0x7F => e(0x20),
        0x80 => e(0x30),
        0x81 => e(0x2E),
        0xE0 => s(0x1D),
        0xE1 => s(0x2A),
        0xE2 => s(0x38),
        0xE3 => e(0x5B),
        0xE4 => e(0x1D),
        0xE5 => s(0x36),
        0xE6 => e(0x38),
        0xE7 => e(0x5C),
        _ => None,
    }
}

/// Where the picture is on the PC: the monitor it shows and the virtual desktop `SendInput` measures, in pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenGeometry {
    pub monitor: (i32, i32, i32, i32),
    pub virtual_desktop: (i32, i32, i32, i32),
}

impl ScreenGeometry {
    /// A share of the picture (0…65535 each way) as `SendInput`'s absolute point over the virtual desktop (0…65535).
    pub fn absolute(&self, x: u16, y: u16) -> (i32, i32) {
        let (mx, my, mw, mh) = self.monitor;
        let (vx, vy, vw, vh) = self.virtual_desktop;
        let px = mx as f64 + x as f64 / 65535.0 * (mw.max(1) - 1) as f64;
        let py = my as f64 + y as f64 / 65535.0 * (mh.max(1) - 1) as f64;
        let ax = ((px - vx as f64) * 65535.0 / (vw.max(2) - 1) as f64).round();
        let ay = ((py - vy as f64) * 65535.0 / (vh.max(2) - 1) as f64).round();
        (ax.clamp(0.0, 65535.0) as i32, ay.clamp(0.0, 65535.0) as i32)
    }
}

/// One thing `SendInput` posts.
#[derive(Debug, Clone, PartialEq)]
pub enum Post {
    Key { key: PcKey, up: bool },
    /// one UTF-16 unit of typed text (KEYEVENTF_UNICODE)
    Unit { unit: u16, up: bool },
    /// the pointer to an absolute point over the virtual desktop
    Move { x: i32, y: i32 },
    Button { button: ScreenButton, up: bool },
    /// Windows' own sign: positive is away from the person on the vertical wheel and to the right on the horizontal
    Wheel { horizontal: bool, delta: i32 },
}

/// What one screen stream holds down, so that nothing stays down after it.
#[derive(Debug, Default)]
pub struct ScreenHeld {
    keys: BTreeSet<u16>,
    buttons: BTreeSet<ScreenButton>,
}

impl ScreenHeld {
    /// What to post for one record. A key down already held is a repeat, as a held key on a PC repeats; a key up or
    /// a button up of nothing held posts nothing.
    pub fn posts(&mut self, input: &ScreenInput, at: &ScreenGeometry) -> Vec<Post> {
        match *input {
            ScreenInput::KeyDown(hid) => pc_key(hid).map_or(vec![], |key| {
                self.keys.insert(hid);
                vec![Post::Key { key, up: false }]
            }),
            ScreenInput::KeyUp(hid) => match pc_key(hid) {
                Some(key) if self.keys.remove(&hid) => vec![Post::Key { key, up: true }],
                _ => vec![],
            },
            ScreenInput::PointerMove { x, y } => {
                let (x, y) = at.absolute(x, y);
                vec![Post::Move { x, y }]
            }
            ScreenInput::ButtonDown { button, x, y } => {
                let (x, y) = at.absolute(x, y);
                self.buttons.insert(button);
                vec![Post::Move { x, y }, Post::Button { button, up: false }]
            }
            ScreenInput::ButtonUp { button, x, y } => {
                if !self.buttons.remove(&button) {
                    return vec![];
                }
                let (x, y) = at.absolute(x, y);
                vec![Post::Move { x, y }, Post::Button { button, up: true }]
            }
            ScreenInput::Wheel { horizontal, delta, x, y } => {
                let (x, y) = at.absolute(x, y);
                // the record's positive is left on the horizontal wheel, Windows' is right
                vec![Post::Move { x, y }, Post::Wheel { horizontal, delta: if horizontal { -delta } else { delta } }]
            }
            ScreenInput::ReleaseAll => self.release(),
            ScreenInput::Text(c) => {
                let mut units = [0u16; 2];
                c.encode_utf16(&mut units).iter().flat_map(|&unit| [Post::Unit { unit, up: false }, Post::Unit { unit, up: true }]).collect()
            }
        }
    }

    /// Every key and button the stream holds, let go: modifiers last, so no chord fires on the way up.
    pub fn release(&mut self) -> Vec<Post> {
        let buttons = std::mem::take(&mut self.buttons).into_iter().map(|button| Post::Button { button, up: true });
        let (mods, keys): (Vec<u16>, Vec<u16>) = std::mem::take(&mut self.keys).into_iter().partition(|k| (0xE0..=0xE7).contains(k));
        let keys = keys.into_iter().chain(mods).filter_map(pc_key).map(|key| Post::Key { key, up: true });
        buttons.chain(keys).collect()
    }

    pub fn holds(&self) -> bool {
        !self.keys.is_empty() || !self.buttons.is_empty()
    }
}
