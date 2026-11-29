import Foundation
import Synchronization

/// The device a person holds and the words that name it ("this iPhone", "this iPad"), for strings that speak
/// to him. The client package cannot ask UIKit, so the app sets the kind once at launch, before its first
/// scene; until it does, every answer is the phone's, so nothing changes on a phone and nothing changes before
/// the app opts in. Strings name the helper themselves (`"Allow \(ThisDevice.thisDevice) to …"`); nothing
/// rewrites text. (`DeviceWords`, Client/HostExtrasText.swift, is another subject: a Mac's simulators.)
///
/// The kind is an atomic byte, not a `nonisolated(unsafe)` static: a string built off the main actor (a notice,
/// a background report) may read it while launch sets it, and an atomic makes that read defined at the cost
/// of one relaxed load, with no lock on the read path.
public enum ThisDevice {
    public enum Kind: UInt8, Sendable, Hashable, CaseIterable {
        case phone
        case pad
    }

    /// The sensor the owner's check uses, as the app maps `LAContext.biometryType`.
    public enum Biometry: Sendable, Hashable, CaseIterable {
        case faceID
        case touchID
        /// No sensor enrolled: the check asks for the passcode.
        case none
    }

    /// Where the launch's kind is kept. One per process (`shared`); a test makes its own, so no test ever moves the
    /// kind the app's strings read under another test.
    public final class Store: Sendable {
        private let stored = Atomic<UInt8>(Kind.phone.rawValue)
        public init() {}
        public var kind: Kind { Kind(rawValue: stored.load(ordering: .relaxed)) ?? .phone }
        public func set(_ kind: Kind) { stored.store(kind.rawValue, ordering: .relaxed) }
    }

    private static let shared = Store()

    /// A kind for the current task alone, over the one set at launch: a test reads a string as the iPad says it
    /// without touching the kind every other test reads (`ThisDevice.$forced.withValue(.pad) { … }`).
    @TaskLocal public static var forced: Kind?

    /// The device's kind: the phone's until `set` is called.
    public static var kind: Kind { forced ?? shared.kind }

    /// Set once by the app at launch from the device's idiom.
    public static func set(_ kind: Kind) {
        shared.set(kind)
    }

    /// "this iPhone" / "this iPad".
    public static var thisDevice: String { thisDevice(kind) }
    /// "this phone" / "this iPad": the phone's strings say both today, and on an iPad both read "this iPad".
    public static var thisPhone: String { thisPhone(kind) }
    /// "iPhone" / "iPad".
    public static var name: String { name(kind) }
    /// "the phone" / "the iPad".
    public static var thePhone: String { thePhone(kind) }

    /// The same words opening a sentence: "This phone could not …", "This iPad could not …".
    public enum Opening {
        /// "This phone" / "This iPad".
        public static var thisPhone: String { capitalized(ThisDevice.thisPhone) }
        /// "This iPhone" / "This iPad".
        public static var thisDevice: String { capitalized(ThisDevice.thisDevice) }
        /// "The phone" / "The iPad".
        public static var thePhone: String { capitalized(ThisDevice.thePhone) }

        static func capitalized(_ words: String) -> String { words.prefix(1).uppercased() + words.dropFirst() }
    }

    public static func thisDevice(_ kind: Kind) -> String { "this \(name(kind))" }

    public static func thisPhone(_ kind: Kind) -> String {
        switch kind {
        case .phone: "this phone"
        case .pad: "this iPad"
        }
    }

    public static func thePhone(_ kind: Kind) -> String {
        switch kind {
        case .phone: "the phone"
        case .pad: "the iPad"
        }
    }

    public static func name(_ kind: Kind) -> String {
        switch kind {
        case .phone: "iPhone"
        case .pad: "iPad"
        }
    }

    /// What the owner's check is called: the sensor's name, else the passcode it falls back to.
    public static func biometry(_ sensor: Biometry) -> String {
        switch sensor {
        case .faceID: "Face ID"
        case .touchID: "Touch ID"
        case .none: "your passcode"
        }
    }
}
