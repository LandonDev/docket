import Foundation
import Security
import Synchronization

/// Where a paired environment's key lives: the Keychain on the phone, memory
/// in tests. A key is `tc_<id>.<secret>`; nothing else ever stores it.
public protocol KeyStore: Sendable {
    func key(for environmentId: String) throws -> String?
    func set(_ key: String, for environmentId: String) throws
    func remove(for environmentId: String) throws
}

public enum KeyStoreError: Error, Hashable, Sendable, LocalizedError {
    case keychain(OSStatus)

    public var errorDescription: String? {
        switch self {
        case .keychain(let status):
            let text = (SecCopyErrorMessageString(status, nil) as String?) ?? "status \(status)"
            return "Keychain: \(text) (\(status))"
        }
    }
}

/// Generic-password items, one per environment id, readable after the first
/// unlock and never backed up to another device. A key read once is held in
/// memory for the process (`KeyMemo`), so a media request does not pay a
/// Keychain round trip on the main actor each time.
public struct KeychainKeyStore: KeyStore {
    public let service: String

    public init(service: String = "dev.landon.tempcode.remote-key") {
        self.service = service
    }

    private func query(_ environmentId: String) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: environmentId
        ]
    }

    public func key(for environmentId: String) throws -> String? {
        try KeyMemo.shared.key(memoKey(environmentId)) { () throws in try read(environmentId) }
    }

    private func memoKey(_ environmentId: String) -> String {
        "\(service)\n\(environmentId)"
    }

    private func read(_ environmentId: String) throws -> String? {
        var query = query(environmentId)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        switch status {
        case errSecSuccess:
            guard let data = out as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        case errSecItemNotFound:
            return nil
        default:
            throw KeyStoreError.keychain(status)
        }
    }

    public func set(_ key: String, for environmentId: String) throws {
        // Forgotten first: a failed write leaves the next read to the Keychain.
        KeyMemo.shared.set(nil, for: memoKey(environmentId))
        try write(key, for: environmentId)
        KeyMemo.shared.set(key, for: memoKey(environmentId))
    }

    private func write(_ key: String, for environmentId: String) throws {
        let data = Data(key.utf8)
        let update: [CFString: Any] = [kSecValueData: data]
        let status = SecItemUpdate(query(environmentId) as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw KeyStoreError.keychain(status) }
        var item = query(environmentId)
        item[kSecValueData] = data
        item[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let added = SecItemAdd(item as CFDictionary, nil)
        guard added == errSecSuccess else { throw KeyStoreError.keychain(added) }
    }

    public func remove(for environmentId: String) throws {
        KeyMemo.shared.set(nil, for: memoKey(environmentId))
        let status = SecItemDelete(query(environmentId) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeyStoreError.keychain(status) }
    }
}

/// Keys read from a slow store, held for the process and shared by every
/// `KeychainKeyStore`, so one store's write is every other's next read. A
/// missing key is not held: a key paired later is read when it lands.
final class KeyMemo: Sendable {
    static let shared = KeyMemo()
    private let keys = Mutex<[String: String]>([:])

    /// The held key, else `load`'s, held when found. The lock spans the load,
    /// so a `set` cannot be overwritten by a read that started before it.
    func key(_ account: String, load: () throws -> String?) throws -> String? {
        try keys.withLock { (keys) throws -> String? in
            if let held = keys[account] { return held }
            let loaded = try load()
            keys[account] = loaded
            return loaded
        }
    }

    /// Holds `key` for `account`; nil forgets it.
    func set(_ key: String?, for account: String) {
        keys.withLock { $0[account] = key }
    }
}

/// Keys held in memory only: tests, previews, and the proof runs where the
/// key arrives in the process environment.
public final class InMemoryKeyStore: KeyStore {
    private let keys = Mutex<[String: String]>([:])

    public init() {}

    public func key(for environmentId: String) throws -> String? {
        keys.withLock { $0[environmentId] }
    }

    public func set(_ key: String, for environmentId: String) throws {
        keys.withLock { $0[environmentId] = key }
    }

    public func remove(for environmentId: String) throws {
        _ = keys.withLock { $0.removeValue(forKey: environmentId) }
    }
}
