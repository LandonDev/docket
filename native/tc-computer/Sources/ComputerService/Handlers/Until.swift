import ApplicationServices
import ComputerCore
import ComputerProtocol
import struct ComputerProtocol.WindowRef
import ComputerServiceKit
import Foundation

extension ComputerService {
    /// §7.1: a `wait` with `until`, as one step. It sends nothing: it looks at the window every tick, as `UntilRule`
    /// asks (the change stamp and the pixel watch from memory; the signature, the title, the tab's address, the app's
    /// windows and the names on the worker, each at its own pace), and ends the moment its thing happens, or at
    /// `duration`. The read after it is the host's own request.
    func waitUntil(_ index: Int, _ action: ComputerAction, target: Resolved, cancel: CancelFlag) async -> StepResult {
        func failed(_ error: ComputerError) -> StepResult { .failed(FailedStep(index: index, action: .wait, error: error)) }
        guard let until = action.until, UntilRule.known(until) else {
            return failed(ComputerError(kind: .actionUnsupported, message: "This service does not know until \"\(action.until?.rawValue ?? "")\"."))
        }
        let named = action.named ?? ""
        if until == .shown || until == .gone, named.isEmpty {
            return failed(ComputerError(kind: .actionUnsupported, message: "wait until \(until.rawValue) needs named."))
        }
        let t0 = MachTime.now()
        let maxMs = Int(((action.duration ?? 0) * 1000).rounded())
        let pid = target.pid
        let windowID = target.windowID
        let source = modules.windows
        let pixel = await pixelWatch(target)
        let keepAlive = keepWatchAlive(target, while: pixel != nil)
        defer { keepAlive?.cancel() }
        let browser = target.info.tabs != nil
        let baseline: UntilRule.Baseline
        let change: ChangeBox?
        do {
            (baseline, change) = try await target.worker.run { state -> (UntilRule.Baseline, ChangeBox?) in
                guard let window = state.windows[windowID] else { throw ComputerError(kind: .windowNotFound, message: "The window is gone.") }
                let look = state.reader?.look(window: window, address: browser)
                let ids = Set(((try? source.list(pid: pid)) ?? []).map(\.id))
                let base = UntilRule.Baseline(signature: state.reader?.changes.signature() ?? 0, title: look?.title, address: look?.address, windows: ids)
                return (base, state.reader.map { ChangeBox(signal: $0.changes) })
            }
        } catch {
            return failed(ComputerService.failure(error, or: .windowNotFound))
        }
        var rule = UntilRule(until: until, maxMs: maxMs, baseline: baseline)
        var lastLook = Int.min / 2, lastAddress = Int.min / 2, lastWindows = Int.min / 2
        while true {
            let at = MachTime.ms(from: t0, to: MachTime.now())
            if cancel.isSet || Task.isCancelled { return failed(Router.cancelledError) }
            var sample = UntilRule.Sample(at: at)
            if !inventory.isRunning(pid) {
                sample.gone = true
            } else {
                if let stamp = change?.signal.lastChange, stamp > t0 { sample.axLastChange = MachTime.ms(from: t0, to: stamp) }
                if let pixel, pixel.live, pixel.lastChange > t0 { sample.pixelLastChange = MachTime.ms(from: t0, to: pixel.lastChange) }
                let look = at - lastLook >= UntilRule.lookEveryMs
                let address = browser && until == .title && at - lastAddress >= UntilRule.addressEveryMs
                let windows = until == .window && at - lastWindows >= UntilRule.windowsEveryMs
                let names = rule.wantsNames(at: at)
                if look { lastLook = at }
                if address { lastAddress = at }
                if windows { lastWindows = at }
                if look || windows || names {
                    let read = try? await target.worker.run { state -> UntilRule.Sample in
                        var s = UntilRule.Sample(at: at)
                        guard let window = state.windows[windowID], let reader = state.reader else { return s }
                        if look {
                            s.signature = change?.signal.signature()
                            let l = reader.look(window: window, address: address)
                            s.title = l.title
                            s.address = l.address
                            s.gone = l.gone
                        }
                        if windows { s.windows = ((try? source.list(pid: pid)) ?? []).map(\.id) }
                        if names, !s.gone { s.present = try? reader.shows(named, window: window) }
                        return s
                    }
                    if let read {
                        sample.signature = read.signature
                        sample.title = read.title
                        sample.address = read.address
                        sample.windows = read.windows
                        sample.present = read.present
                        sample.gone = read.gone
                    }
                }
                sample.at = MachTime.ms(from: t0, to: MachTime.now())
                if cancel.isSet || Task.isCancelled { return failed(Router.cancelledError) }
            }
            switch rule.take(sample) {
            case .waiting:
                try? await Task.sleep(for: env.timing.waitTick)
            case .met(_, let openedID):
                var opened: OkStep.Opened?
                if let openedID, let info = try? await target.worker.run({ state -> WindowInfo in
                    let (element, info) = try source.resolve(pid: pid, ref: WindowRef(id: openedID))
                    state.windows[UInt32(truncatingIfNeeded: info.id)] = element
                    return info
                }) {
                    opened = OkStep.Opened(id: info.id, title: info.title)
                }
                let report = UntilRule.report(.met(at: sample.at, opened: openedID))
                trace.wait(report, ax: 0, sig: 0, px: 0)
                return .ok(OkStep(index: index, action: .wait, tier: nil, effect: .changed, waited: report, opened: opened))
            case .timedOut(let at):
                let report = UntilRule.report(.timedOut(at: at))
                trace.wait(report, ax: 0, sig: 0, px: 0)
                return .ok(OkStep(index: index, action: .wait, tier: nil, effect: .none, waited: report))
            case .lost:
                return failed(ComputerError(kind: .windowNotFound, message: inventory.isRunning(pid) ? "The window closed." : "\(target.app.name) quit.", reason: .gone))
            }
        }
    }
}
