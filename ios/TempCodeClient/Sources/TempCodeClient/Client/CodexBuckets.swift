import Foundation

/// A Codex model's own usage bucket, as a line he reads names it
/// (docs/agents/provider-traffic.md "Codex buckets"). The desktop's
/// src/shared/codexBuckets.ts word for word: aliax-core files such a bucket's
/// windows under `<key>:<span>`, the key the bucket's name folded to lowercase
/// words joined by `-`, the span its window's length (`5h`, `week`) or `gate`
/// for "this model is unavailable until". The phone holds no catalog, so a
/// model's name is read from its key by OpenAI's rule, which gives every
/// listed Codex model's label.
public enum CodexBuckets {
    /// The span of a model's availability fact: full or absent, never a share to draw.
    public static let gate = "gate"

    public static func key(_ name: String) -> String {
        var out = ""
        var dash = false
        for c in name.lowercased() {
            if c.isASCII && (c.isLetter || c.isNumber) {
                if dash && !out.isEmpty { out.append("-") }
                out.append(c)
                dash = false
            } else {
                dash = true
            }
        }
        return out
    }

    /// A model bucket's label taken apart; nil for an account's own windows and every other provider's labels.
    public static func bucket(_ label: String) -> (key: String, span: String)? {
        guard let at = label.lastIndex(of: ":"), at > label.startIndex, label.index(after: at) < label.endIndex else { return nil }
        return (String(label[..<at]), String(label[label.index(after: at)...]))
    }

    /// The labels a Codex model's own bucket may go by, as core's `tiersFor` lists them before it has seen any.
    public static func scopedLabels(_ model: String) -> [String] {
        ["5h", "week", gate].map { "\(key(model)):\($0)" }
    }

    /// "GPT-6.3 Astra" for `gpt-6-3-astra`: the key read as OpenAI writes its names.
    public static func modelName(_ key: String) -> String {
        guard let match = key.wholeMatch(of: /gpt-((?:\d+-)*\d+)-(.+)/) else { return key }
        let words = match.2.split(separator: "-").map { $0.prefix(1).uppercased() + $0.dropFirst() }
        return "GPT-\(match.1.replacingOccurrences(of: "-", with: ".")) \(words.joined(separator: " "))"
    }

    /// What a model limit's `model` reads as: a Codex bucket's label (`gpt-6-3-astra:week`) or bare key is the
    /// model's name; anything else (Claude's "Fable", an Antigravity group) is already a name.
    public static func limitModelName(_ model: String) -> String {
        let key = bucket(model)?.key ?? model
        return key == Self.key(key) && key.hasPrefix("gpt-") ? modelName(key) : model
    }
}
