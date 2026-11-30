import { describe, expect, it } from "vitest";
import { missingFileText, openFailureText } from "./openFailure";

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
