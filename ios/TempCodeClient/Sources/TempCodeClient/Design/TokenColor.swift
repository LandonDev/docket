import Foundation

/// One colour of the desktop's token layer in sRGB: a 24-bit `0xrrggbb` and an
/// alpha (a hairline is white at 9 %). The app's TokenValues.swift, written by
/// scripts/gen-ios-tokens.ts from index.css, holds them; the app's `Surface`,
/// `Ink`, `Edge` and `Tint` turn them into colours.
public struct TokenColor: Sendable, Hashable {
    public let rgb: UInt32
    public let alpha: Double

    public init(_ rgb: UInt32, alpha: Double = 1) {
        self.rgb = rgb & 0xff_ffff
        self.alpha = alpha
    }

    public var red: Double { Double((rgb >> 16) & 0xff) / 255 }
    public var green: Double { Double((rgb >> 8) & 0xff) / 255 }
    public var blue: Double { Double(rgb & 0xff) / 255 }

    /// The colour as CSS writes it, for a page's variables: `#141516`, or
    /// `rgb(255 255 255 / 0.09)` when it is thin.
    public var css: String {
        if alpha >= 1 { return "#" + String(format: "%06x", rgb) }
        let channels = [rgb >> 16, rgb >> 8, rgb].map { String($0 & 0xff) }.joined(separator: " ")
        return "rgb(\(channels) / \(alpha))"
    }
}

/// A token's value in each theme.
public struct TokenValue: Sendable, Hashable {
    public let dark: TokenColor
    public let light: TokenColor

    public init(dark: TokenColor, light: TokenColor) {
        self.dark = dark
        self.light = light
    }

    /// The value in the theme the screen wears.
    public func of(dark isDark: Bool) -> TokenColor {
        isDark ? dark : light
    }

    /// The value under the system's Increase Contrast: `firmer` when it is on
    /// (a hairline takes `input`, faint ink takes muted), this one when it is off.
    public func of(dark isDark: Bool, highContrast: Bool, firmer: TokenValue?) -> TokenColor {
        (highContrast ? firmer ?? self : self).of(dark: isDark)
    }
}
