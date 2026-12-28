import Foundation
import TempCodeContract

/// A thread's state in the desktop's one vocabulary (components/ui/status.tsx
/// `ThreadState`), with its tree's flags folded in (sidebarRows.ts `rowState`).
public enum CardState: Sendable, Hashable {
    case waiting, failed, working, watching, paused, stopped, queued, planReady, idle, done

    /// Whether the state draws a mark at rest (threadStripModel.ts `marksAtRest`).
    public var marksAtRest: Bool { self != .idle && self != .done }

    /// The wire status's own state (`threadStateOf`).
    public nonisolated static func of(_ status: SessionStatus, planReady: Bool = false) -> CardState {
        if planReady, status != .starting, status != .running, status != .waiting, status != .error { return .planReady }
        switch status {
        case .starting, .running: return .working
        case .waiting: return .waiting
        case .paused: return .paused
        case .error: return .failed
        case .queued: return .queued
        case .stopped: return .stopped
        case .watching: return .watching
        case .done: return .done
        case .idle, .unknown: return .idle
        }
    }

    /// `rowState`: a paused tree reads paused; waiting reads waiting unless the
    /// tree needs recovery; a failure the tree has not moved past reads failed;
    /// a plan awaiting its build reads plan-ready; a settled root with live
    /// subagents reads watching, other live work under it working.
    public nonisolated static func row(_ meta: SessionMeta) -> CardState {
        if meta.status == .paused || meta.treeHasPaused == true { return .paused }
        if meta.status == .waiting, meta.treeCanContinue != true { return .waiting }
        if meta.treeHasLiveWork != true, meta.status == .error || meta.treeCanContinue == true { return .failed }
        let own = of(meta.status, planReady: ThreadStrip.planReady(meta))
        if own == .planReady { return own }
        if own == .idle || own == .done, !(meta.background?.agents.isEmpty ?? true) { return .watching }
        if meta.treeHasLiveWork == true, own == .idle || own == .done { return .working }
        return of(meta.status)
    }
}
