import Foundation
import Testing
@testable import TempCodeClient

@Suite struct LinkTargetTests {
    static let cwd = "/Users/sam/code/app"

    @Test(arguments: [
        ("/Users/sam/code/app/src/a.ts", "/Users/sam/code/app/src/a.ts", nil),
        ("src/a.ts:12", "/Users/sam/code/app/src/a.ts", 12),
        ("./src/../b.ts:3:9", "/Users/sam/code/app/b.ts", 3),
        ("src/a.ts#L7-L9", "/Users/sam/code/app/src/a.ts", 7),
        ("~/notes/a%20b.md", "/Users/sam/notes/a b.md", nil),
        ("sandbox:/tmp/x.png", "/tmp/x.png", nil),
        ("file:///tmp/x.png", "/tmp/x.png", nil),
        ("C:%5CUsers%5Csam%5Ca.txt", #"C:\Users\sam\a.txt"#, nil),
        ("Makefile:4", "/Users/sam/code/app/Makefile", 4),
        ("#docket-file:src/a.ts:12", "/Users/sam/code/app/src/a.ts", 12),
    ] as [(String, String, Int?)])
    func `a file's address is its whole path and line`(address: String, path: String, line: Int?) {
        #expect(LinkTarget(address: address, cwd: Self.cwd) == .file(LinkedFile(path: path, line: line)))
    }

    @Test func `an address that names a computer keeps it`() {
        #expect(LinkTarget(address: "file://macbook-pro/Users/sam/a.md", cwd: nil) == .file(LinkedFile(path: "/Users/sam/a.md", computer: "macbook-pro")))
        #expect(HostName.slug("Sam’s Mac mini") == "sams-mac-mini")
    }

    @Test func `a web address, a thread and a mail go their own ways`() throws {
        let web = try #require(URL(string: "https://example.com/a?b=1"))
        #expect(LinkTarget(web, cwd: Self.cwd) == .web(web))
        #expect(LinkTarget(address: "#thread:abc_1", cwd: Self.cwd) == .thread("abc_1"))
        #expect(LinkTarget(address: "mailto:a@example.com", cwd: nil) == .system(try #require(URL(string: "mailto:a@example.com"))))
    }

    @Test(arguments: ["javascript:alert(1)", "localhost:3000", "tel", "#section", "data:text/html,x", "", "vbscript:x"])
    func `an address no tap can follow does nothing`(address: String) {
        // `tel` alone is a name, and with no folder to read it against it is nothing.
        #expect(LinkTarget(address: address, cwd: nil) == .nothing)
    }

    @Test(arguments: ["src/a.ts", "a.swift:12", "docs/x.md#L3", "/etc/hosts/x", "~/x", "Dockerfile", "report.pdf", #"C:\x\a.txt"#, "logs/run.log", "./go"])
    func `inline code that names a file is a link`(code: String) {
        #expect(LinkTarget.inlineCode(code) != nil)
    }

    @Test(arguments: ["console.log", "process.env", "origin/master", "user.id", "v1.0.574", "foo", "and/or", "git status", "https://a.b/c.ts", "a.map", "/compact", "@media"])
    func `inline code that is not a file stays code`(code: String) {
        #expect(LinkTarget.inlineCode(code) == nil)
    }

    @Test func `a reply's parse links its files and leaves the rest`() throws {
        let prose = MarkdownDocument.prose("See `src/a b.ts`, `src/a.ts:3`, `console.log`, ![shot](/tmp/a%20b.png) and [this](docs/x.md)")
        let links = prose.runs.compactMap { run in run.link.map { (String(prose[run.range].characters), LinkTarget($0, cwd: "/w")) } }
        #expect(links.map(\.0) == ["src/a.ts:3", "shot", "this"])
        #expect(links.map(\.1) == [.file(LinkedFile(path: "/w/src/a.ts", line: 3)), .file(LinkedFile(path: "/tmp/a b.png")), .file(LinkedFile(path: "/w/docs/x.md"))])
    }

    @Test func `a file's kind is its name's, whatever the case`() {
        #expect(FileKind(path: "/a/Shot.PNG") == .picture)
        #expect(FileKind(path: "/a/run.mov") == .clip)
        #expect(FileKind(path: "/a/deck.pptx") == .office)
        #expect(FileKind(path: "/a/index.html") == .page)
        #expect(FileKind(path: "/a/.gitignore") == .text)
        #expect(FileKind(path: "/a/blob") == .unknown)
    }
}
