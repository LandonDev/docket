import { afterEach, describe, expect, it, vi } from "vitest";

const openWithEditor = vi.fn();
vi.mock("../lib/native", () => ({
  openWithEditor: (...args: unknown[]) => openWithEditor(...args),
  editorConfig: () => Promise.resolve({ editor: "auto", installed: { idea: true, code: false, xed: false }, effective: "idea" }),
  invokeOn: vi.fn(),
}));

import { mountProbe } from "../test/renderProbe";
import { FileNoteBar, ReadCopyBar, noteTone } from "./FileNoteBar";

describe("noteTone", () => {
  it("is info for a read-only preview and error for a launcher that fell back or an action that failed", () => {
    const note = { text: "No Mac copy" };
    expect(noteTone(note, true, false)).toBe("info");
    expect(noteTone(note, false, false)).toBe("error");
    expect(noteTone(note, true, true)).toBe("error");
    expect(noteTone(note, false, true)).toBe("error");
  });
});

describe("FileNoteBar", () => {
  let probe: ReturnType<typeof mountProbe> | null = null;
  afterEach(() => {
    probe?.unmount();
    probe = null;
    openWithEditor.mockReset();
  });

  const alert = () => probe!.container.querySelector<HTMLElement>('[data-slot="alert"]')!;

  it("says why the file is shown here and that it is read-only, with no action when there is none", () => {
    probe = mountProbe(<FileNoteBar note={{ text: "Only on box" }} readOnly />);
    expect(probe.container.textContent).toContain("Only on box");
    expect(probe.container.textContent).toContain("Read-only");
    expect(probe.container.textContent).not.toContain("·");
    expect(probe.container.querySelector("button")).toBeNull();
    expect(alert().getAttribute("role")).toBe("status");
    expect(alert().className).toContain("bg-info/10");
    expect(probe.container.querySelector("[title]")).toBeNull();
  });

  it("says once that a copy opened to read is read-only", () => {
    probe = mountProbe(<ReadCopyBar />);
    expect(alert().textContent).toBe("This copy is read-only");
    expect(alert().className).toContain("bg-info/10");
  });

  it("is an error on a writable file: the launcher failed and the app opened it instead", () => {
    probe = mountProbe(<FileNoteBar note={{ text: "IntelliJ IDEA is not installed" }} />);
    expect(alert().className).toContain("bg-destructive/10");
    expect(probe.container.textContent).not.toContain("Read-only");
  });

  it("hands the action's target to the editor and says a failure in one sentence, as an error, the thrown text off screen", async () => {
    openWithEditor.mockRejectedValueOnce(new Error("Error invoking remote method 'editor-open': Error: idea: not found"));
    const editor = { path: "/Users/me/IdeaProjects/x/a.ts", line: 4 };
    probe = mountProbe(
      <FileNoteBar note={{ text: "This Mac's copy is different, on branch main", action: { label: "Open the Mac copy anyway", editor } }} readOnly />,
    );
    expect(alert().className).toContain("bg-info/10");
    const button = probe.container.querySelector("button")!;
    expect(button.textContent).toBe("Open the Mac copy anyway");
    await probe.act(async () => {
      button.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(openWithEditor).toHaveBeenCalledWith(editor);
    const line = probe.container.querySelector('[data-slot="alert-description"] > span')!.textContent;
    expect(line).toBe("Couldn't open it in IntelliJ IDEA");
    expect(probe.container.textContent).not.toMatch(/not found|invoking|Error:/);
    expect(alert().className).toContain("bg-destructive/10");
  });

  it("sets the mark on the first line, 8px from the text, for a one-line note and one with actions", () => {
    probe = mountProbe(<FileNoteBar note={{ text: "IntelliJ IDEA is not installed" }} />);
    const mark = () => probe!.container.querySelector<HTMLElement>('[data-slot="alert-mark"]')!;
    expect(mark().getAttribute("class")).toContain("self-start");
    expect(mark().getAttribute("class")).not.toContain("self-center");
    expect(alert().className).toContain("gap-x-2 ");
    expect(alert().className).toContain("[&>[data-slot=alert-mark]]:mt-0");
    probe.unmount();
    probe = mountProbe(<FileNoteBar note={{ text: "No Mac copy" }} readOnly />);
    // The aside makes the first line the 24px button's: the text pads to it and the mark sits 4px down.
    expect(alert().className).toContain("[&>[data-slot=alert-mark]]:mt-1");
    expect(probe.container.querySelector('[data-slot="alert-description"] > span')!.className).toContain("py-1");
  });
});
