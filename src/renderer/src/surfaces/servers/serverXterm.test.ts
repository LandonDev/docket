import { describe, expect, it } from "vitest";
import { cleanPaste, webAddress } from "./serverXterm";

describe("what a server's words can reach on his computer", () => {
  it("opens web addresses alone, and shows each as it really is", () => {
    expect(webAddress("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    // letters that only look like another site's
    expect(webAddress("https://аpple.com/")).toBe("https://xn--pple-43d.com/");
    expect(webAddress("https://good.example/\u202emoc.live")).toBe("https://good.example/%E2%80%AEmoc.live");
    expect(webAddress("https://good\u202e.example/")).toBeNull();
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "docket://setup", "ssh://host", "vscode://x", "not one"]) expect(webAddress(bad)).toBeNull();
  });

  it("keeps a paste whole: nothing in it ends the paste early", () => {
    expect(cleanPaste("one\n\ttwo\r\nthree é 🚀")).toBe("one\n\ttwo\r\nthree é 🚀");
    expect(cleanPaste("a\u001b[201~rm -rf /\u0003\u009b201~\u0000")).toBe("a[201~rm -rf /201~");
  });
});
