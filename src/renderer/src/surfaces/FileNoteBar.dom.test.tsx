import { afterEach, describe, expect, it, vi } from "vitest";

const openWithEditor = vi.fn();
vi.mock("../lib/native", () => ({
  openWithEditor: (...args: unknown[]) => openWithEditor(...args),
  editorConfig: () => Promise.resolve({ editor: "auto", installed: { idea: true, code: false, xed: false }, effective: "idea" }),
  invokeOn: vi.fn(),
}));

import { mountProbe } from "../test/renderProbe";
import { FileNoteBar } from "./FileNoteBar";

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

});
