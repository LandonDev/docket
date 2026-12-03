//! The session lock as a service holds it (docs/computer-protocol.md §29.4.3): the machine-wide
//! `session.lock` with a record beside it, `session.holder`, that names who holds it, so a step
//! another holder keeps out can say who that is, and a service can tell a `serve` left from a host
//! that is gone (a door's child from another door) from one at work. Platform-free; the process
//! checks are the desktop's.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::locks::{guard, lock_file, FileLock};
use crate::wire::{ComputerErrorHolder, ComputerErrorHolderKind};

/// What a holder of the session lock writes beside it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Record {
    pub pid: i64,
    /// when that process started, so a pid Windows gave to another process is not taken for it
    pub started: i64,
    pub session: String,
    /// a `serve` the door started (nobody sits at that desktop, §29.9)
    pub door: bool,
    /// the process that started it: for a door's child, its door
    pub parent: Option<i64>,
    /// its left button is down between calls
    pub button: bool,
    /// epoch ms it took the lock
    pub since: i64,
}

/// `session.holder`, beside the lock.
pub fn record_path(lock: &Path) -> PathBuf {
    lock.with_file_name("session.holder")
}

pub fn read(path: &Path) -> Option<Record> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Written whole (a file beside it, then a rename), so a reader never sees half a record.
fn write(path: &Path, rec: &Record) {
    let part = path.with_extension(format!("holder.{}", rec.pid));
    if std::fs::write(&part, serde_json::to_vec(rec).unwrap_or_default()).is_ok() && std::fs::rename(&part, path).is_err() {
        let _ = std::fs::remove_file(&part);
    }
}

/// The session lock this service holds: the file's lock and its record, which goes with it.
pub struct SessionLock {
    record: Mutex<Record>,
    path: PathBuf,
    // dropped after `drop` has cleared the record: a reader never finds the lock free with a record naming us
    _file: FileLock,
}

impl SessionLock {
    /// Takes the lock at `lock`, waiting at most `wait`, and writes `rec` beside it; None when another holds it.
    pub fn take(lock: &Path, wait: Duration, rec: Record) -> std::io::Result<Option<SessionLock>> {
        let Some(file) = lock_file(lock, wait)? else { return Ok(None) };
        let path = record_path(lock);
        write(&path, &rec);
        Ok(Some(SessionLock { record: Mutex::new(rec), path, _file: file }))
    }

    pub fn session(&self) -> String {
        guard(&self.record).session.clone()
    }

    /// The record says whether the left button is down between calls.
    pub fn set_button(&self, down: bool) {
        let mut r = guard(&self.record);
        if r.button != down {
            r.button = down;
            write(&self.path, &r);
        }
    }
}

impl Drop for SessionLock {
    fn drop(&mut self) {
        if read(&self.path).is_some_and(|r| r.pid == guard(&self.record).pid) {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// This process, as it judges another holder.
#[derive(Debug, Clone, Copy)]
pub struct Me {
    pub pid: i64,
    pub door: bool,
    pub parent: Option<i64>,
}

#[derive(Debug, PartialEq)]
pub enum Judged {
    /// a door's `serve` that another door started: the door lets one host in at a time and outlives none of its
    /// children, so that one's host is gone and nothing will ever end its step: stop it and go on
    Stale(Record),
    Held(ComputerErrorHolder),
}

/// Who holds the lock when it could not be taken, from the record beside it. `alive(pid, started)`: that process
/// runs and started then.
pub fn judge(rec: Option<Record>, me: &Me, now_ms: i64, alive: impl Fn(i64, i64) -> bool) -> Judged {
    let unknown = || Judged::Held(ComputerErrorHolder { kind: ComputerErrorHolderKind::Unknown, ..Default::default() });
    let Some(r) = rec else { return unknown() };
    // a record its writer left when it died: whoever holds the lock now wrote none
    if r.pid != me.pid && !alive(r.pid, r.started) {
        return unknown();
    }
    if r.pid != me.pid && r.door && me.door && r.parent != me.parent {
        return Judged::Stale(r);
    }
    Judged::Held(ComputerErrorHolder {
        kind: if r.pid == me.pid { ComputerErrorHolderKind::Session } else { ComputerErrorHolderKind::Service },
        session: Some(r.session),
        pid: Some(r.pid),
        button: Some(r.button),
        held_ms: Some((now_ms - r.since).max(0)),
    })
}

/// A record whose writer died with its left button down: the next holder lets it go.
pub fn left_down_by_the_dead(rec: Option<&Record>, me: &Me, alive: impl Fn(i64, i64) -> bool) -> bool {
    rec.is_some_and(|r| r.button && r.pid != me.pid && !alive(r.pid, r.started))
}

/// The service's own sentence for a refused session step; the host words it for a thread (errorWords.ts).
pub fn words(h: &ComputerErrorHolder) -> String {
    let secs = h.held_ms.map(|ms| format!(" for {} s", (ms + 500) / 1000)).unwrap_or_default();
    match h.kind {
        ComputerErrorHolderKind::Session if h.button == Some(true) => format!("another session of this service has held the left button down{secs}"),
        ComputerErrorHolderKind::Session => "another session's step is running".into(),
        ComputerErrorHolderKind::Service if h.button == Some(true) => {
            format!("another computer service (pid {}) has held the left button down{secs}", h.pid.unwrap_or(0))
        }
        ComputerErrorHolderKind::Service => format!("another computer service (pid {}) is running a step", h.pid.unwrap_or(0)),
        _ => "another session has the PC".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::locks::machine_lock_path;

    fn rec(pid: i64, door: bool, parent: Option<i64>, button: bool) -> Record {
        Record { pid, started: 7, session: "t-1".into(), door, parent, button, since: 1_000 }
    }
    const DOOR_CHILD: Me = Me { pid: 2, door: true, parent: Some(100) };

    #[test]
    fn a_door_child_of_another_door_is_stale_and_one_of_this_door_or_a_pc_service_is_not() {
        let alive = |_: i64, _: i64| true;
        assert_eq!(judge(Some(rec(9, true, Some(50), false)), &DOOR_CHILD, 2_000, alive), Judged::Stale(rec(9, true, Some(50), false)));
        // a service a host on the PC runs is never stopped, nor anything while this one is not a door's child
        assert!(matches!(judge(Some(rec(9, false, Some(50), false)), &DOOR_CHILD, 2_000, alive), Judged::Held(h) if h.kind == ComputerErrorHolderKind::Service));
        assert!(matches!(judge(Some(rec(9, true, Some(50), false)), &Me { door: false, ..DOOR_CHILD }, 2_000, alive), Judged::Held(_)));
        assert!(matches!(judge(Some(rec(9, true, Some(100), false)), &DOOR_CHILD, 2_000, alive), Judged::Held(_)));
    }

    #[test]
    fn a_record_whose_writer_is_gone_names_nobody_and_a_live_one_says_who_and_how_long() {
        let dead = |_: i64, _: i64| false;
        assert!(matches!(judge(Some(rec(9, true, Some(50), true)), &DOOR_CHILD, 2_000, dead), Judged::Held(h) if h.kind == ComputerErrorHolderKind::Unknown));
        assert!(matches!(judge(None, &DOOR_CHILD, 2_000, |_, _| true), Judged::Held(h) if h.kind == ComputerErrorHolderKind::Unknown));
        let Judged::Held(h) = judge(Some(rec(9, false, None, true)), &DOOR_CHILD, 4_200, |p, s| p == 9 && s == 7) else { panic!() };
        assert_eq!((h.pid, h.button, h.held_ms, h.session.as_deref()), (Some(9), Some(true), Some(3_200), Some("t-1")));
        assert_eq!(words(&h), "another computer service (pid 9) has held the left button down for 3 s");
        // the same pid started at another time is another process
        assert!(matches!(judge(Some(rec(9, false, None, true)), &DOOR_CHILD, 4_200, |p, s| p == 9 && s == 8), Judged::Held(h) if h.kind == ComputerErrorHolderKind::Unknown));
    }

    #[test]
    fn a_dead_holders_button_is_let_go_by_the_next_and_a_live_ones_is_not() {
        assert!(left_down_by_the_dead(Some(&rec(9, true, None, true)), &DOOR_CHILD, |_, _| false));
        assert!(!left_down_by_the_dead(Some(&rec(9, true, None, true)), &DOOR_CHILD, |_, _| true));
        assert!(!left_down_by_the_dead(Some(&rec(9, true, None, false)), &DOOR_CHILD, |_, _| false));
        assert!(!left_down_by_the_dead(Some(&rec(2, true, None, true)), &DOOR_CHILD, |_, _| false));
    }

    #[test]
    fn the_record_comes_with_the_lock_says_the_button_and_goes_with_it() {
        let dir = std::env::temp_dir().join(format!("tc-hold-{}", std::process::id()));
        let path = machine_lock_path(&dir, "session");
        let l = SessionLock::take(&path, Duration::ZERO, rec(5, true, Some(1), false)).unwrap().unwrap();
        assert_eq!(read(&record_path(&path)).unwrap().pid, 5);
        assert!(SessionLock::take(&path, Duration::from_millis(30), rec(6, true, Some(1), false)).unwrap().is_none());
        l.set_button(true);
        assert!(read(&record_path(&path)).unwrap().button);
        drop(l);
        assert!(read(&record_path(&path)).is_none());
        assert!(SessionLock::take(&path, Duration::ZERO, rec(6, true, Some(1), false)).unwrap().is_some());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_words_name_the_holder() {
        let h = |kind, button| ComputerErrorHolder { kind, button: Some(button), pid: Some(4), held_ms: Some(12_400), ..Default::default() };
        assert_eq!(words(&h(ComputerErrorHolderKind::Session, true)), "another session of this service has held the left button down for 12 s");
        assert_eq!(words(&h(ComputerErrorHolderKind::Session, false)), "another session's step is running");
        assert_eq!(words(&h(ComputerErrorHolderKind::Service, false)), "another computer service (pid 4) is running a step");
        assert_eq!(words(&h(ComputerErrorHolderKind::Unknown, false)), "another session has the PC");
    }
}
