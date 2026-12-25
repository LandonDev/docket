import Testing
@testable import TempCodeClient

@Suite struct MarkdownBlocksTests {
    @Test func `code, headings, lists, quotes and rules each get their own block`() {
        let text = """
        # Title
        A paragraph with **bold**
        that continues.

        - one
        - two
          more of two
        1. first
        2. second

        > quoted

        ---
        ```swift
        let x = 1

        print(x)
        ```
        tail
        """
        let blocks = MarkdownBlocks.split(text)
        #expect(blocks == [
            .heading(1, "Title"),
            .paragraph("A paragraph with **bold**\nthat continues."),
            .list(["one", "two\nmore of two"], ordered: false),
            .list(["first", "second"], ordered: true),
            .quote("quoted"),
            .rule,
            .code("let x = 1\n\nprint(x)", language: "swift"),
            .paragraph("tail")
        ])
    }

    @Test func `an unclosed fence still becomes code and inline markdown parses`() {
        #expect(MarkdownBlocks.split("```\nraw") == [.code("raw", language: nil)])
        #expect(String(MarkdownBlocks.inline("a **b** c").characters) == "a b c")
        #expect(String(MarkdownBlocks.inline("not *closed").characters).contains("closed"))
    }

    @Test func `only its own mark closes a fence, and lines that look like other blocks stay code`() {
        let text = "```swift\n~~~\n- a `tick`\n  # b\n\n| c |\n  ```\nafter\n~~~\n```\n~~~"
        #expect(MarkdownBlocks.split(text) == [
            .code("~~~\n- a `tick`\n  # b\n\n| c |", language: "swift"),
            .paragraph("after"),
            .code("```", language: nil)
        ])
        #expect(MarkdownBlocks.split("- one\n  more\n\tstill\n- two") == [.list(["one\nmore\nstill", "two"], ordered: false)])
    }

    /// A reply is split again at each step of its reveal, so a long open block must cost its lines, never their square.
    @Test func `a block eight times as long costs about eight times as much`() {
        func least(_ text: String) -> Duration {
            (0..<5).map { _ in ContinuousClock().measure { _ = MarkdownBlocks.split(text) } }.min()!
        }
        for (open, line) in [("```swift\n", "    let value = compute(index)\n"), ("- item\n", "  goes on\n")] {
            let short = least(open + String(repeating: line, count: 1_000))
            let long = least(open + String(repeating: line, count: 8_000))
            #expect(long < short * 24)
        }
    }

    @Test func `a pipe table is one block with every row padded to the header`() {
        let text = """
        Before

        | Name | Count |
        | --- | ---: |
        | a | 1 |
        | b \\| c |
        after
        """
        #expect(MarkdownBlocks.split(text) == [
            .paragraph("Before"),
            .table([["Name", "Count"], ["a", "1"], ["b | c", ""]]),
            .paragraph("after")
        ])
        // A lone pipe row with no separator under it stays a paragraph.
        #expect(MarkdownBlocks.split("| just | text |") == [.paragraph("| just | text |")])
    }

    @Test func `inline code keeps its intent for the view's wash`() {
        let styled = MarkdownBlocks.inline("call `rows(_:turnOpen:)` here")
        #expect(String(styled.characters) == "call rows(_:turnOpen:) here")
        let code = styled.runs.filter { $0.inlinePresentationIntent?.contains(.code) == true }
        #expect(code.count == 1)
        #expect(code.first.map { String(styled[$0.range].characters) } == "rows(_:turnOpen:)")
    }
}
