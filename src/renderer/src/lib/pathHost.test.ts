import { describe, expect, it } from "vitest";
import { hostForPath, missingFileText, openFailureText } from "./pathHost";

const primary = "local";

describe("hostForPath", () => {
  it("a path under a catalog root opens on that root's host", () => {
    expect(hostForPath({ owners: ["env_box"], primary })).toBe("env_box");
    expect(hostForPath({ owners: ["env_box"], threadHost: "env_box", primary })).toBe("env_box");
  });

  it("a Mac project's file a box thread named opens on the Mac", () => {
    expect(hostForPath({ owners: [primary], threadHost: "env_box", primary })).toBe(primary);
  });

  it("a path outside every root opens on the thread's host, not this machine", () => {
    expect(hostForPath({ owners: [], threadHost: "env_box", primary })).toBe("env_box");
  });

  it("a path no thread named and no root holds is one the person opened here", () => {
    expect(hostForPath({ owners: [], primary })).toBe(primary);
  });

  it("a Mac home's file a bridged box thread named opens on that Mac; a root still wins", () => {
    const at = "/Users/landon/Downloads/sid2go/contractors.csv";
    expect(hostForPath({ owners: [], threadHost: "env_box", primary, bridgeMac: primary, path: at })).toBe(primary);
    expect(hostForPath({ owners: [], threadHost: "env_box", primary, bridgeMac: "env_mac", path: at })).toBe("env_mac");
    expect(hostForPath({ owners: ["env_box"], threadHost: "env_box", primary, bridgeMac: primary, path: at })).toBe("env_box");
    // the box's own files, and a thread with no bridge, stay the thread's host's
    expect(hostForPath({ owners: [], threadHost: "env_box", primary, bridgeMac: primary, path: "/tmp/shot.png" })).toBe("env_box");
    expect(hostForPath({ owners: [], threadHost: "env_box", primary, path: at })).toBe("env_box");
  });

  it("two hosts holding the same root: the thread's host wins", () => {
    expect(hostForPath({ owners: [primary, "env_box"], threadHost: "env_box", primary })).toBe("env_box");
    expect(hostForPath({ owners: [primary, "env_box"], primary })).toBe(primary);
  });
});

describe("openFailureText", () => {
  it("a missing file says where it is missing from", () => {
    const message = "/tmp/shot.png: ENOENT: no such file or directory, stat '/tmp/shot.png'";
    expect(openFailureText(message, "The box")).toBe("No such file on the box.");
    expect(openFailureText(message, null)).toBe("No such file.");
  });

  it("the fence's refusal says what is true, never the method or the roots", () => {
    expect(openFailureText("forbidden: fs.readText is outside app-managed roots", "The box")).toBe("The box lets this device open only the files of its projects.");
    expect(openFailureText("forbidden: fs.readBase64 names a key or sign-in", "The box")).toBe("The box does not share keys or sign-ins.");
    expect(openFailureText("forbidden: fs.readText names a key or sign-in", null)).toBe("That computer does not share keys or sign-ins.");
  });

  it("every other failure keeps the host's words", () => {
    expect(openFailureText("Binary files cannot be edited.", "The box")).toBe("Binary files cannot be edited.");
  });
});

describe("missingFileText", () => {
  it("names the host the file is missing from, and nothing on this machine", () => {
    expect(missingFileText("The box")).toBe("No such file on the box.");
    expect(missingFileText(null)).toBe("No such file.");
  });
});
