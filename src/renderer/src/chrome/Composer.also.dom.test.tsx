// @vitest-environment jsdom
/**
 * Also send to: a master's `+` menu offers the other masters, the picks show as one line in the box, the send carries
 * them and clears them, and a message with files does not go while any are picked. A thread that is no master has no row.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ThreadTypeChip", () => ({ ThreadTypeChip: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
const { uploads } = vi.hoisted(() => ({ uploads: vi.fn(async () => []) }));
vi.mock("../lib/attachmentUpload", async (original) => ({ ...(await original<typeof import("../lib/attachmentUpload")>()), uploadAttachments: uploads }));
vi.mock("../lib/harness/registry", async (original) => ({ ...(await original<typeof import("../lib/harness/registry")>()), isLiveHarness: () => true }));
// The submenu's own rows are its file's; here a probe that picks two, as two presses in it would.
vi.mock("./AlsoSend", async (original) => ({
  ...(await original<typeof import("./AlsoSend")>()),
  AlsoSendMenu: ({ sessionId, picked, onToggle }: { sessionId: string; picked: string[]; onToggle: (id: string, on: boolean) => void }) => (
    <button
      data-also-probe={sessionId}
      data-picked={picked.join(",")}
      onClick={() => {
        // Two presses in one breath: both land.
        onToggle("m2", true);
        onToggle("m3", true);
      }}
    >
      pick two
    </button>
  ),
}));

import type { ComponentProps } from "react";
import { registry } from "../lib/connection";
import { saveComposerDraft } from "../lib/composerDrafts";
import { sessionStore } from "../lib/tcserver/store";
import type { SessionMeta } from "../lib/tcserver/types";
import { menuChunk, talkChunk } from "../surfaces/chunks";
import { warmMenus } from "./menuRows";
import { alsoNames } from "../lib/alsoSend";
import { ALSO_NO_FILES, Composer } from "./Composer";

const meta = (id: string, title: string, isMaster = true) =>
  ({ id, title, status: "idle", environmentId: "local", parentId: null, projectId: null, workspaceId: null, archived: false, updatedAt: 1, isMaster }) as unknown as SessionMeta;

beforeEach(async () => {
  vi.spyOn(registry, "environment").mockImplementation((id) => ({ id, name: "This computer", routes: [], credentialRef: null }));
  vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { environmentId: "local", contract: 3, caps: ["read", "operate", "approve", "admin"], features: ["ask"] } } as never);
  sessionStore.adopt(meta("master-1", "Docket Philosophy"));
  sessionStore.adopt(meta("m2", "Unification Master"));
  sessionStore.adopt(meta("m3", "LifeOS Master"));
  sessionStore.adopt(meta("plain-1", "A chat", false));
  await Promise.all([menuChunk.load(), talkChunk.load()]);
  warmMenus();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(props: Partial<ComponentProps<typeof Composer>> = {}) {
  const view = render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode={"supervised" as never}
      executionCwd="/jobs/site"
      cwd="/jobs/site"
      sessionId="master-1"
      onFocus={() => {}}
      onCwdChange={() => {}}
      onModelChange={() => {}}
      onRuntimeModeChange={() => {}}
      onSubmit={() => {}}
      {...props}
    />,
  );
  const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
  const type = (text: string) =>
    act(() => {
      field.append(document.createTextNode(text));
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { ...view, field, type };
}

async function openAdd() {
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await act(() => new Promise((r) => setTimeout(r, 0)));
}
const also = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-composer-also]");

describe("Also send to", () => {
  it("a master's picks show as one line, ride its send, and are cleared by it", async () => {
    const onSubmit = vi.fn();
    const view = mount({ onSubmit });
    expect(also(view.container)).toBeNull();
    await openAdd();
    fireEvent.click(document.querySelector<HTMLElement>("[data-also-probe=master-1]")!);
    expect(also(view.container)!.textContent).toBe("Also toUnification Master, LifeOS Master");
    view.type("Status?");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("Status?", [], "send", { alsoTo: ["m2", "m3"] });
    expect(also(view.container)).toBeNull();
  });

  it("the line's close sends to this thread only", async () => {
    const onSubmit = vi.fn();
    const view = mount({ onSubmit, sessionId: "master-1" });
    await openAdd();
    fireEvent.click(document.querySelector<HTMLElement>("[data-also-probe=master-1]")!);
    fireEvent.click(screen.getByRole("button", { name: "Send to this thread only" }));
    expect(also(view.container)).toBeNull();
    view.type("Just you");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("Just you", [], "send", undefined);
  });

  it("with files in the box nothing goes and nothing uploads: a copy carries words alone, and the line says what to do", async () => {
    sessionStore.adopt(meta("master-files", "Files master"));
    // A pasted file has no path on the thread's host: a send would upload it first.
    saveComposerDraft("master-files", { segments: [{ text: "See this" }], attachments: [{ id: "f1", name: "shot.png", kind: "image", mimeType: "image/png", size: 10, blob: new Blob(["x"]) }] });
    const onSubmit = vi.fn();
    const view = mount({ onSubmit, sessionId: "master-files" });
    await openAdd();
    fireEvent.click(document.querySelector<HTMLElement>("[data-also-probe=master-files]")!);
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(uploads).not.toHaveBeenCalled();
    expect(view.container.querySelector("[data-attach-note]")!.textContent).toContain(ALSO_NO_FILES);
    expect(also(view.container)).not.toBeNull();
  });

  it("a thread that is no master has no row for it", async () => {
    mount({ sessionId: "plain-1" });
    await openAdd();
    expect(screen.getByRole("menuitem", { name: /Mention a file or thread/ })).toBeTruthy();
    expect(document.querySelector("[data-also-probe]")).toBeNull();
  });
});

describe("the context meter", () => {
  it("nears its amber by the thread's own compaction point: a master at 400K, a chat he opened at 850K", () => {
    const claude = { provider: "claude", threadType: "chat" as const };
    sessionStore.adopt({ ...meta("long-master", "Long master"), ...claude } as SessionMeta);
    sessionStore.adopt({ ...meta("long-chat", "Long chat", false), ...claude } as SessionMeta);
    const tone = (sessionId: string) => {
      const view = mount({ sessionId, context: { used: 370_000, window: 1_000_000 } });
      const at = view.container.querySelector("[data-context-meter]")!.getAttribute("data-tone");
      view.unmount();
      return at;
    };
    expect(tone("long-master")).toBe("warning");
    expect(tone("long-chat")).toBe("muted");
  });
});

describe("alsoNames", () => {
  it("names the picked masters in one comma run, and counts them when the window knows none by name", () => {
    expect(alsoNames("Unification Master\u0000LifeOS Master", 2)).toBe("Unification Master, LifeOS Master");
    expect(alsoNames("\u0000", 2)).toBe("2 masters");
    expect(alsoNames("", 1)).toBe("1 master");
  });
});
