// @vitest-environment jsdom
/**
 * The composer of a Work draft and a Work thread (docs/DESIGN.md "A Work draft"): no type picker, Master thread or name
 * field, and a draft no context meter; the draft's filing control at the left moves the unsent draft between projects and jobs
 * keeping its words, files and chips; at the right a thread's context meter and the model among Work's providers,
 * then one settings glyph holding Chat or Research and access in Work's words. A thread whose job approves everything automatically says so at the left,
 * a press from the setting. A code composer keeps its own row.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextChip } from "@shared/work";

const picker = vi.hoisted(() => ({ props: null as null | { providers?: readonly string[] } }));
vi.mock("../../chrome/ModelPicker", () => ({
  ModelPicker: (props: { providers?: readonly string[] }) => {
    picker.props = props;
    return <button type="button" data-testid="model-picker" data-providers={props.providers?.join(",") ?? "all"} />;
  },
}));
vi.mock("../../chrome/ContextMeter", () => ({
  ContextMeter: (props: { tokens?: boolean }) => <span data-testid="context-meter" data-tokens={props.tokens ? "" : undefined} />,
  CompactNow: () => null,
}));
vi.mock("../../chrome/ThreadTypeChip", () => ({ ThreadTypeChip: () => <span data-testid="type-chip" /> }));
vi.mock("../../chrome/DraftTitleField", () => ({ DraftTitleField: () => <span data-testid="name-field" /> }));
vi.mock("../../chrome/DraftHostPicker", () => ({ DraftHostPicker: () => <span data-testid="host-picker" /> }));
vi.mock("../../chrome/CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("../../chrome/BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("../../chrome/AccessPicker", async (original) => ({
  ...(await original<typeof import("../../chrome/AccessPicker")>()),
  AccessPicker: () => <span data-testid="code-access" />,
}));
const opened = vi.hoisted(() => ({ calls: [] as string[], gate: null as Promise<void> | null, fail: null as Error | null }));
vi.mock("../shell/actions", () => ({
  openLifeosProject: async (workspace: { id: string; environmentId: string }, lifeosProjectId: string) => {
    opened.calls.push(lifeosProjectId);
    if (opened.gate) await opened.gate;
    if (opened.fail) throw opened.fail;
    return { id: `mirror-${lifeosProjectId}`, workspaceId: workspace.id, environmentId: workspace.environmentId };
  },
}));
const auto = vi.hoisted(() => ({ on: [] as string[], settings: [] as [string, string?][] }));
vi.mock("../../lib/connection", async (original) => {
  const real = await original<typeof import("../../lib/connection")>();
  const link = { request: async (method: string) => (method === "work.outbox.auto" ? { workspaces: auto.on.map((workspaceId) => ({ workspaceId, since: 1 })) } : {}), onPush: () => () => undefined };
  return { ...real, registry: new Proxy(real.registry, { get: (target, key) => (key === "linkOf" ? () => link : Reflect.get(target, key)) }) };
});
vi.mock("../../lib/settings", async (original) => ({
  ...(await original<typeof import("../../lib/settings")>()),
  openWorkspaceSettings: (workspaceId: string, row?: string) => void auto.settings.push([workspaceId, row]),
}));
const toasts = vi.hoisted(() => ({ errors: [] as { title: string; description?: string }[] }));
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<typeof import("../../components/ui/toaster")>()),
  loadToast: async () => Object.assign(() => undefined, { error: (title: string, options?: { description?: string }) => void toasts.errors.push({ title, description: options?.description }) }),
}));

import { Composer } from "../../chrome/Composer";
import { draftKeyOf, filedDraft, movedDraftKey, projectDrafts, type DraftPlace } from "../../lib/projectDrafts";
import { newSession, type Session } from "../../lib/session";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { setLifeosProjects } from "../../lib/workSwitch";
import { workComposerChunk } from "../../surfaces/chunks";
import { addContextChip, contextChipsOf, resetContextChips } from "../canvas/chips";
import { setColumnProjects } from "../shell/columnProjects";
import { resetOutboxStore } from "../outbox/store";

const purdue = { id: "w-purdue", name: "Purdue Esports", path: "/jobs/purdue", kind: "work", sector: "purdue" };
const cosmic = { id: "w-cosmic", name: "Cosmic", path: "/jobs/cosmic", kind: "work", sector: "cosmic" };
const code = { id: "w-code", name: "temp-code", path: "/src/temp-code", kind: "code" };
const lan = { id: "p-lan", workspaceId: "w-purdue", name: "Spring LAN", mode: "local", branch: null, cwd: "/jobs/purdue", archived: false, createdAt: 1, lifeosProjectId: "lp-lan" };
const task: ContextChip = { kind: "task", label: "Count the patch cables", ref: { at: "lifeos", table: "tasks", id: "t1" } };

const noop = () => {};
function seedDraft(id: string, over: Partial<Session> = {}): Session {
  const session: Session = { ...newSession("local", "claude", "/jobs/purdue", "claude-opus-5-5"), id, workspaceId: "w-purdue", projectId: "p-lan", threadType: "chat", ...over };
  sessionStore.mutate((prev) => [...prev.filter((s) => s.id !== id), session]);
  return session;
}

function mount(id: string, over: Partial<ComponentProps<typeof Composer>> = {}) {
  const session = sessionStore.get(id)!;
  return render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode="supervised"
      cwd="/jobs/purdue"
      executionCwd="/jobs/purdue"
      sessionId={id}
      work
      threadType={session.threadType ?? "chat"}
      onThreadTypeChange={noop}
      master={false}
      onMasterChange={noop}
      draftTitle=""
      onDraftTitleChange={noop}
      onFocus={noop}
      onCwdChange={noop}
      onModelChange={noop}
      onRuntimeModeChange={noop}
      onSubmit={noop}
      onDraftFile={noop}
      {...over}
    />,
  );
}

/** App's `onDraftFile`, the part a test can run: the record takes the new key, the session its new place. */
function fileAsApp(id: string) {
  return (to: DraftPlace) => {
    const from = projectDrafts.keyOfDraft(id)!;
    projectDrafts.move(from, movedDraftKey({ fromKey: from, toScope: draftKeyOf(to, workspaceStore.getSnapshot()), id, record: (k) => projectDrafts.get(k), sent: () => false }));
    sessionStore.mutate((prev) => prev.map((s) => (s.id === id ? filedDraft(s, to) : s)));
  };
}

const field = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>("[data-composer-input]")!;
const filing = () => screen.findByRole("button", { name: /^Files in/ });

// A lazy chunk's first import is cold in vitest: 3 to 5 s alone on the box, past waitFor's 1 s.
const COLD_CHUNK = { timeout: 15_000 };

beforeEach(async () => {
  localStorage.clear();
  projectDrafts.reload();
  resetContextChips();
  opened.calls = [];
  opened.gate = null;
  opened.fail = null;
  toasts.errors = [];
  setColumnProjects("w-purdue", []);
  workspaceStore.hydrate([{ environmentId: "local", workspaces: [purdue, cosmic, code], projects: [lan] }]);
  setLifeosProjects("w-purdue", [
    { id: "lp-lan", name: "Spring LAN" },
    { id: "lp-budget", name: "FY27 budget" },
  ]);
  await workComposerChunk.load();
});
afterEach(cleanup);

describe("a Work draft's composer", () => {
  it("asks what it should do, and holds no type picker, Master thread, name field, host picker or context meter", async () => {
    seedDraft("d1");
    const view = mount("d1", { context: { used: 84_000, window: 200_000 } });
    expect(field(view).outerHTML).toContain("What should it do?");
    expect(view.container.outerHTML).not.toContain("How can I help you today?");
    await filing();
    for (const id of ["type-chip", "name-field", "host-picker", "context-meter", "code-access"]) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.getByRole("button", { name: "Thread settings" })).toBeTruthy();
  });

  it("names where it files: the job, then the project", async () => {
    seedDraft("d1");
    mount("d1");
    const trigger = await filing();
    expect(trigger.textContent).toBe("Purdue EsportsSpring LAN");
    expect(trigger.getAttribute("aria-label")).toBe("Files in Purdue Esports, Spring LAN");
  });

  it("lists the job's projects in the column's order (by name with no target), No project and Another job", async () => {
    seedDraft("d1");
    mount("d1");
    await act(async () => fireEvent.click(await filing()));
    const menu = await screen.findByRole("menu", { name: "Where it files" });
    const rows = within(menu).getAllByRole("menuitem").map((row) => row.textContent);
    expect(rows).toEqual(["FY27 budget", "Spring LAN", "No project", "Another job"]);
    expect(within(menu).getByRole("menuitem", { name: "Spring LAN" }).dataset.checked).toBe("true");
  });

  it("gives the filing button its focus back on Escape (council R4-A2)", async () => {
    seedDraft("d1");
    mount("d1");
    const trigger = await filing();
    await act(async () => {
      trigger.focus();
      fireEvent.click(trigger);
    });
    await screen.findByRole("menu", { name: "Where it files" });
    await act(async () => void fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Where it files" })).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Files in/));
  });

  it("lists by target date first, as the column does", async () => {
    setColumnProjects("w-purdue", [
      { id: "lp-lan", name: "Spring LAN", status: "active", targetDate: new Date(2027, 1, 14).getTime() },
      { id: "lp-budget", name: "FY27 budget", status: "active", targetDate: null },
    ]);
    seedDraft("d1");
    mount("d1");
    await act(async () => fireEvent.click(await filing()));
    const menu = await screen.findByRole("menu", { name: "Where it files" });
    expect(within(menu).getAllByRole("menuitem").map((row) => row.textContent).slice(0, 2)).toEqual(["Spring LAN", "FY27 budget"]);
  });

  it("holds Send (Return too) while a pick waits on its project's mirror, typing on, and lets it go once the move lands", async () => {
    let open!: () => void;
    opened.gate = new Promise<void>((resolve) => (open = resolve));
    seedDraft("d1");
    const onSubmit = vi.fn();
    const onDraftFile = vi.fn();
    const view = mount("d1", { onSubmit, onDraftFile, initialDraft: "Ask Sam for two switches" });
    const send = () => screen.getByRole("button", { name: /^Send/ });
    await waitFor(() => expect(send().hasAttribute("disabled")).toBe(false));
    await act(async () => fireEvent.click(await filing()));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "FY27 budget" })));
    expect(send().hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(field(view), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field(view).getAttribute("contenteditable")).toBe("true");
    await act(async () => open());
    await waitFor(() => expect(onDraftFile).toHaveBeenCalled());
    await waitFor(() => expect(send().hasAttribute("disabled")).toBe(false));
  });

  it("a mirror that fails to open says so in plain words, lets Send go, and keeps the old filing shown", async () => {
    opened.fail = new Error("[CONVEX M(projects:mirror)] Server Error: no handler for work.project.open");
    seedDraft("d1");
    const onDraftFile = vi.fn();
    mount("d1", { onDraftFile, initialDraft: "Ask Sam" });
    await act(async () => fireEvent.click(await filing()));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "FY27 budget" })));
    await waitFor(() => expect(toasts.errors).toHaveLength(1));
    expect(toasts.errors[0]!.title).toBe("Couldn't file it under FY27 budget");
    expect(toasts.errors[0]!.description ?? "").not.toMatch(/CONVEX|projects:mirror|work\.project\.open/);
    expect(onDraftFile).not.toHaveBeenCalled();
    await waitFor(async () => expect((await filing()).textContent).toBe("Purdue EsportsSpring LAN"));
    expect(screen.getByRole("button", { name: /^Send/ }).hasAttribute("disabled")).toBe(false);
  });

  it("moves the unsent draft to No project keeping its words, its files and its chips", async () => {
    seedDraft("d1");
    projectDrafts.put("p-lan", {
      id: "d1",
      environmentId: "local",
      projectId: "p-lan",
      workspaceId: "w-purdue",
      cwd: "/jobs/purdue",
      harness: "claude",
      model: "claude-opus-5-5",
      modelSettings: {},
      runtimeMode: "supervised",
      threadType: "chat",
      threadRules: null,
      segments: [{ text: "Ask Sam for two switches" }],
      attachments: [{ id: "a1", name: "seat-map.xlsx", mimeType: "application/vnd.ms-excel", kind: "file", size: 9_000, path: "/jobs/purdue/seat-map.xlsx" }],
    });
    addContextChip("d1", task);
    const view = mount("d1", { onDraftFile: fileAsApp("d1") });
    expect(field(view).textContent).toBe("Ask Sam for two switches");
    await act(async () => fireEvent.click(await filing()));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "No project" })));

    expect(sessionStore.get("d1")).toMatchObject({ projectId: null, workspaceId: "w-purdue" });
    expect(projectDrafts.keyOfDraft("d1")).toBe("loose:w-purdue");
    expect(projectDrafts.get("loose:w-purdue")?.segments).toEqual([{ text: "Ask Sam for two switches" }]);
    expect(contextChipsOf("d1")).toEqual([task]);
    await waitFor(async () => expect((await filing()).textContent).toBe("Purdue Esports"));

    // The composer that mounts next (a switch, a relaunch's rebuild) finds all of it.
    cleanup();
    const again = mount("d1");
    expect(field(again).textContent).toBe("Ask Sam for two switches");
    expect(again.getByText("seat-map.xlsx")).toBeTruthy();
    await waitFor(() => expect(again.container.querySelector("[data-composer-chips]")).not.toBeNull(), COLD_CHUNK);
  });

  it("opens a LifeOS project's mirror first when it has none, as the column does, then files there", async () => {
    seedDraft("d1");
    const onDraftFile = vi.fn();
    mount("d1", { onDraftFile });
    await act(async () => fireEvent.click(await filing()));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "FY27 budget" })));
    await waitFor(() => expect(onDraftFile).toHaveBeenCalledWith({ environmentId: "local", projectId: "mirror-lp-budget", workspaceId: "w-purdue", cwd: "/jobs/purdue" }));
    expect(opened.calls).toEqual(["lp-budget"]);
  });

  it("files in another job, loose there", async () => {
    seedDraft("d1");
    const onDraftFile = vi.fn();
    mount("d1", { onDraftFile });
    await act(async () => fireEvent.click(await filing()));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Another job" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Cosmic" })));
    expect(onDraftFile).toHaveBeenCalledWith({ environmentId: "local", projectId: null, workspaceId: "w-cosmic", cwd: "/jobs/cosmic" });
  });

  it("shows the model among Work's providers in the row, and holds Chat or Research and access in Work's words behind one glyph", async () => {
    seedDraft("d1");
    const onThreadTypeChange = vi.fn();
    const onRuntimeModeChange = vi.fn();
    mount("d1", { onThreadTypeChange, onRuntimeModeChange });
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Thread settings" })));
    const pop = await screen.findByRole("dialog", { name: "Thread settings" });
    const types = within(pop).getByRole("group", { name: "Thread type" });
    expect(within(types).getAllByRole("button").map((b) => b.textContent)).toEqual(["Chat", "Research"]);
    await act(async () => fireEvent.click(within(types).getByRole("button", { name: "Research" })));
    expect(onThreadTypeChange).toHaveBeenCalledWith("research");
    // The model is the row's, shown once: never again inside the popover.
    expect(within(pop).queryByTestId("model-picker")).toBeNull();
    expect(screen.getByTestId("model-picker").dataset.providers).toBe("claude,codex,muse,antigravity");
    const access = within(pop).getByRole("combobox", { name: "Access: Asks first" });
    await act(async () => fireEvent.click(access));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Asks firstAsks before it changes a file or runs a program.",
      "Edits on its ownChanges files on its own, asks before it runs a program.",
      "Works on its ownChanges files and runs programs without asking.",
    ]);
    expect(screen.getByText("Sending, posting and sharing always wait for your press.")).toBeTruthy();
    const full = options[2]!;
    await act(async () => {
      fireEvent.pointerDown(full, { pointerType: "mouse" });
      fireEvent.mouseDown(full);
      fireEvent.pointerUp(full, { pointerType: "mouse" });
      fireEvent.mouseUp(full);
      fireEvent.click(full);
    });
    expect(onRuntimeModeChange).toHaveBeenCalledWith("full-access");
  });

  // One set of thread controls in every workspace (lib/workspacePolicy.ts `everyType`): the type and its options are
  // the draft row's, so this row ends in Access itself, as a repo draft's does, and hides nothing behind a glyph.
  it("where the draft row holds the type, ends in Access in Work's words with no settings glyph and no popover", async () => {
    seedDraft("d1");
    const onRuntimeModeChange = vi.fn();
    const { container } = mount("d1", { everyType: true, onRuntimeModeChange });
    const access = await screen.findByRole("combobox", { name: "Access: Asks first" });
    expect(access.closest("[data-work-row]")).not.toBeNull();
    expect(access.hasAttribute("data-work-access")).toBe(true);
    // In a narrow row the mode's words give way before the filing control's name does; its glyph and name stay.
    expect(access.querySelector("span[class*='/composer-bar:hidden']")?.className).toContain("@max-[26rem]/composer-bar:hidden");
    expect(access.querySelector("svg")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Thread settings" })).toBeNull();
    // Last in the row, after the model.
    const row = container.querySelector("[data-work-row]")!;
    expect(row.lastElementChild!.contains(access)).toBe(true);
    expect(screen.getByTestId("model-picker").compareDocumentPosition(access) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => fireEvent.click(access));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Asks firstAsks before it changes a file or runs a program.",
      "Edits on its ownChanges files on its own, asks before it runs a program.",
      "Works on its ownChanges files and runs programs without asking.",
    ]);
    // The hold is still said once, under the modes.
    expect(screen.getByText("Sending, posting and sharing always wait for your press.")).toBeTruthy();
    const full = options[2]!;
    await act(async () => {
      fireEvent.pointerDown(full, { pointerType: "mouse" });
      fireEvent.mouseDown(full);
      fireEvent.pointerUp(full, { pointerType: "mouse" });
      fireEvent.mouseUp(full);
      fireEvent.click(full);
    });
    expect(onRuntimeModeChange).toHaveBeenCalledWith("full-access");
    // The draft row under it holds the type choice (its switch is a chunk of its own: wait for it to mount).
    await vi.waitFor(() =>
      expect([...container.querySelectorAll("[data-composer-draft-row] [data-draft-type] [role=tab]")].map((t) => t.textContent)).toEqual(["Chat", "Master", "Prototype"]),
    );
  });

  it("a research draft's settings hold its per-run options, as a code draft's do; a chat draft's hold none", async () => {
    seedDraft("d-chat");
    const chat = mount("d-chat");
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Thread settings" })));
    expect(within(await screen.findByRole("dialog", { name: "Thread settings" })).queryByText("Options")).toBeNull();
    chat.unmount();
    seedDraft("d-research", { threadType: "research", threadRules: { conduct: { maxParallel: 3 } } });
    mount("d-research");
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Thread settings" })));
    const pop = await screen.findByRole("dialog", { name: "Thread settings" });
    expect(within(pop).getByText("Options")).toBeTruthy();
    await act(async () => fireEvent.click(within(pop).getByRole("button", { name: "Custom" })));
    expect(await screen.findByRole("dialog", { name: "Research options" }, COLD_CHUNK)).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Thread settings" })).toBeNull();
  });

  it("the + menu offers to mention a task, mail, file or thread", async () => {
    seedDraft("d1");
    mount("d1");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(await screen.findByRole("menuitem", { name: "Mention a task, mail, file or thread" })).toBeTruthy();
  });
});

describe("a Work thread's composer", () => {
  it("asks for a reply or a steer, files nowhere, and shows its context and model without a press", async () => {
    seedDraft("t1", { blocks: [{ id: "u1", role: "user", text: "Ask ITaP for two switches" } as Session["blocks"][number]] });
    const view = mount("t1", { context: { used: 84_000, window: 200_000 } });
    expect(field(view).outerHTML).toContain("Reply, or steer the work");
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Thread settings" })));
    const pop = await screen.findByRole("dialog", { name: "Thread settings" });
    expect(within(pop).queryByRole("group", { name: "Thread type" })).toBeNull();
    expect(within(pop).queryByTestId("model-picker")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Files in/ })).toBeNull();
    // The meter in the row, in tokens of the window, before the model and the glyph.
    const meter = screen.getByTestId("context-meter");
    expect(meter.dataset.tokens).toBe("");
    const order = [meter, screen.getByTestId("model-picker"), screen.getByRole("button", { name: "Thread settings" })];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approving automatically" })).toBeNull();
  });

  it("says its job approves everything automatically, a press from the setting, and the hold line says so too", async () => {
    auto.on = ["w-purdue"];
    auto.settings = [];
    resetOutboxStore();
    seedDraft("t2", { blocks: [{ id: "u1", role: "user", text: "Post the bracket" } as Session["blocks"][number]] });
    mount("t2");
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Approving automatically" })));
    expect(auto.settings).toEqual([["w-purdue", "job.auto"]]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Thread settings" })));
    await act(async () => fireEvent.click(await screen.findByRole("combobox", { name: /^Access/ })));
    expect(await screen.findByText("This job approves everything automatically: sending, posting and sharing go without your press.")).toBeTruthy();
    auto.on = [];
  });
});

describe("a code composer", () => {
  it("keeps its model, context meter, access and draft row, its own words and every provider", async () => {
    seedDraft("c1", { workspaceId: "w-code", projectId: null, blocks: [{ id: "u1", role: "user", text: "Rework the login flow" } as Session["blocks"][number]] });
    const view = mount("c1", { work: false, cwd: "/src/temp-code", executionCwd: "/src/temp-code", context: { used: 84_000, window: 200_000 } });
    expect(field(view).outerHTML).toContain("Reply…");
    expect(screen.getByTestId("context-meter")).toBeTruthy();
    expect(screen.getByTestId("code-access")).toBeTruthy();
    expect(screen.getByTestId("model-picker").dataset.providers).toBe("all");
    expect(screen.queryByRole("button", { name: "Thread settings" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(await screen.findByRole("menuitem", { name: "Mention a file or thread" })).toBeTruthy();
  });
});
