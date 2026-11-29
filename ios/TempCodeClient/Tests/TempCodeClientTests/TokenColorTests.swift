import Foundation
import Testing
@testable import TempCodeClient

/// The desktop's token colours as the phone holds them (`TokenColor`,
/// `TokenValue`): channels, the CSS a page reads, and the Increase Contrast pick.
@Suite struct TokenColorTests {
    @Test func `a colour reads its channels from its hex`() {
        let ground = TokenColor(0x141516)
        #expect(ground.red == 0x14 / 255.0)
        #expect(ground.green == 0x15 / 255.0)
        #expect(ground.blue == 0x16 / 255.0)
        #expect(ground.alpha == 1)
        // Bits past the 24 are dropped, never read as red.
        #expect(TokenColor(0x1_00ff00).rgb == 0x00ff00)
    }

    @Test func `a page reads a solid colour as hex and a thin one as rgb with alpha`() {
        #expect(TokenColor(0x0d63d3).css == "#0d63d3")
        #expect(TokenColor(0x000000).css == "#000000")
        #expect(TokenColor(0xffffff, alpha: 0.09).css == "rgb(255 255 255 / 0.09)")
        #expect(TokenColor(0x0f172a, alpha: 0.18).css == "rgb(15 23 42 / 0.18)")
    }

    @Test func `a value takes the theme's colour, and the firmer one under Increase Contrast`() {
        let border = TokenValue(dark: TokenColor(0xffffff, alpha: 0.09), light: TokenColor(0x0f172a, alpha: 0.1))
        let input = TokenValue(dark: TokenColor(0xffffff, alpha: 0.12), light: TokenColor(0x0f172a, alpha: 0.18))
        #expect(border.of(dark: true) == border.dark)
        #expect(border.of(dark: false) == border.light)
        #expect(border.of(dark: true, highContrast: false, firmer: input) == border.dark)
        #expect(border.of(dark: true, highContrast: true, firmer: input) == input.dark)
        #expect(border.of(dark: false, highContrast: true, firmer: input) == input.light)
        // A token with no firmer step keeps its own.
        #expect(border.of(dark: false, highContrast: true, firmer: nil) == border.light)
    }
}
