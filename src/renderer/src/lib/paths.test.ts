import { describe, expect, it } from "vitest";
import { parseFileHref, parseLinkHref, resolveWorkspacePath } from "./paths";

describe("parseFileHref", () => {
  it("reads :line, :line:col and #L suffixes before resolving", () => {
    expect(parseFileHref("src/App.tsx:42", "/repo")).toEqual({ path: "/repo/src/App.tsx", line: 42 });
    expect(parseFileHref("src/App.tsx:42:7", "/repo")).toEqual({
      path: "/repo/src/App.tsx",
      line: 42,
      column: 7,
    });
    expect(parseFileHref("/abs/Main.java#L10-L20")).toEqual({ path: "/abs/Main.java", line: 10 });
    expect(parseFileHref("file:///abs/Main.java#L3")).toEqual({ path: "/abs/Main.java", line: 3 });
  });

  it("leaves a plain path without navigation and rejects non-files", () => {
    expect(parseFileHref("README.md", "/repo")).toEqual({ path: "/repo/README.md" });
    expect(parseFileHref("src/App.tsx:0", "/repo")).toEqual({ path: "/repo/src/App.tsx" });
    expect(parseFileHref("https://example.com/a.ts:3")).toBeUndefined();
    expect(parseFileHref("#thread:abcdef", "/repo")).toBeUndefined();
    expect(parseFileHref("src/App.tsx:3")).toBeUndefined();
  });

  it("matches resolveWorkspacePath on the path", () => {
    for (const href of ["src/a.ts:12", "docs/b.md", "/x/y.rs#L4"]) {
      expect(parseFileHref(href, "/repo")?.path).toBe(resolveWorkspacePath(href, "/repo"));
    }
  });
});

describe("parseLinkHref", () => {
  it.each([
    ["/Users/me/Docket%20model%20test%20pages", { path: "/Users/me/Docket model test pages" }],
    ["~/notes.md", { path: "~/notes.md" }],
    ["file:///tmp/a%20b.pdf", { path: "/tmp/a b.pdf" }],
    ["file://localhost/tmp/a.pdf", { path: "/tmp/a.pdf" }],
    ["file://macbook-pro/Users/me/a.pdf", { path: "/Users/me/a.pdf", computer: "macbook-pro" }],
    ["file://mac-mini/~/a.pdf", { path: "~/a.pdf", computer: "mac-mini" }],
    ["file:///C:/Users/me/a.txt", { path: "C:/Users/me/a.txt" }],
    ["C:%5CUsers%5Cme%5Ca.txt:7", { path: "C:/Users/me/a.txt", line: 7 }],
    ["src/a.ts:12", { path: "/repo/src/a.ts", line: 12 }],
    ["a.ts:12:4", { path: "/repo/a.ts", line: 12, column: 4 }],
    ["src/a.ts#L9-L12", { path: "/repo/src/a.ts", line: 9 }],
    ["../other/b.ts", { path: "/other/b.ts" }],
    ["Makefile", { path: "/repo/Makefile" }],
    ["Makefile:3", { path: "/repo/Makefile", line: 3 }],
    ["docs", { path: "/repo/docs" }],
  ])("%s", (href, file) => expect(parseLinkHref(href, "/repo")).toEqual(file));
  it.each(["https://example.com/a.ts", "http://x", "mailto:a@b.c", "tel:1", "localhost:3000", "#thread:abc", "#heading", "?q=1", "", "javascript:alert(1)", "data:text/html,x", "vbscript:x", "docket://setup"])(
    "leaves %s alone",
    (href) => expect(parseLinkHref(href, "/repo")).toBeUndefined(),
  );
  it("needs the thread's folder for a bare name", () => expect(parseLinkHref("src/a.ts")).toBeUndefined());
});
