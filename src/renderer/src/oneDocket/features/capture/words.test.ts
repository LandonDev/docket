import { describe, expect, it } from "vitest";
import { SECURE_WHAT } from "@shared/aim";
import { failWords, refusedWords, targetWords, whatWords, whyWords, windowWords } from "./words";

describe("the sheet's words", () => {
  it("reads a mark as a row: a capital, an area by its size, a password field as that alone", () => {
    expect(whatWords('button "Book a mooring"')).toBe('Button "Book a mooring"');
    expect(whatWords("area 240 × 96 at 1136, 318 · picture only")).toBe("Area 240 × 96");
    expect(whatWords(SECURE_WHAT)).toBe("A password field");
  });

  it("names a window and a destination", () => {
    expect(windowWords({ app: "TextEdit", title: "Untitled" })).toBe("TextEdit — Untitled");
    expect(windowWords({ app: "Finder", title: "" })).toBe("Finder");
    expect(targetWords({ kind: "thread", environmentId: "box", sessionId: "s", title: "Tide chart" })).toBe("Tide chart");
    expect(targetWords({ kind: "new-thread", environmentId: "box", workspaceId: "w", workspace: "Harbor", projectId: "p" })).toBe("New thread in Harbor");
    expect(targetWords({ kind: "new-chat" })).toBe("New chat");
  });

  it("says why a thread leads, and nothing for a recent one", () => {
    expect(whyWords("open")).toBe("Open now");
    expect(whyWords("master")).toBe("Master");
    expect(whyWords("last")).toBe("Last time");
    expect(whyWords("recent")).toBeNull();
    expect(whyWords(undefined)).toBeNull();
  });

  it("says a send did not go and why, the computer named", () => {
    expect(failWords("silent", "The box")).toBe("Not sent. The box did not answer.");
    expect(failWords("unreachable")).toBe("Not sent. That computer is out of reach.");
    expect(failWords("Not connected")).toBe("Not sent. Not connected.");
    expect(failWords("It is over the limit.")).toBe("Not sent. It is over the limit.");
    expect(failWords("stalled")).toBe("Not sent. Capture stopped before the picture was taken.");
  });

  it("names the grant an aim needs and offers its pane", () => {
    expect(refusedWords("screen-recording")).toEqual({ line: "Capture needs Screen Recording to see other apps", pane: "Open Settings" });
    expect(refusedWords("accessibility").pane).toBe("Open Settings");
    expect(refusedWords("other").pane).toBeNull();
    expect(refusedWords("refused-app")).toEqual({ line: "That app is never captured", pane: null });
    expect(refusedWords("sleep").line).toBe("Capture stopped before the picture was taken");
  });
});
