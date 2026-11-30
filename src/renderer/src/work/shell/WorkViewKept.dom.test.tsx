// @vitest-environment jsdom
/**
 * Kept frames (lib/keptPlaces.ts, `WorkViewDef.kept`): a view that opts in stays mounted, hidden inside React's
 * `<Activity>`, when he leaves it. Its DOM and state are as he left them, its effects stop while hidden and start
 * again on show, the region reads busy from its first revealed paint, no focus is taken, and the frame goes by the
 * list's bound and section 5's rules. A view that does not opt in is built again on every visit.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  workspaces: [
    { id: "ws", name: "Purdue Esports", environmentId: "env_box", sector: "purdue", kind: "work", path: "/w" },
    { id: "ws2", name: "Cosmic", environmentId: "env_box", sector: "cosmic", kind: "work", path: "/c" },
  ] as { id: string; name: string; environmentId: string; sector: string; kind: string; path: string }[],
}));
vi.mock("../../lib/tcserver/workspaces", async (original) => ({
  ...(await original<object>()),
  useWorkspaces: () => world.workspaces,
  useWorkspaceCatalog: () => ({ loaded: true }),
}));
vi.mock("../../stores/project", async (original) => ({ ...(await original<object>()), useSelectedWorkspaceIds: () => ["ws", "ws2"] }));

const { WorkViewSurface } = await import("./WorkViewPage");
const { openWorkView, setWorkOn, useKeptFrames } = await import("../../lib/workSwitch");
const { WORK_VIEWS } = await import("../views/registry");
const { defineChunk } = await import("../../lib/lazyChunk");
const { KEPT_HIDDEN_MS } = await import("../../lib/keptPlaces");
const { resetLifeos } = await import("./lifeos");
const { registry } = await import("../../lib/connection");

/** Every effect a fake view has running, by view. */
const running = new Map<string, number>();
const mounts = new Map<string, number>();

function fakeView(id: string) {
  return function View() {
    const [typed, setTyped] = useState("");
    useState(() => mounts.set(id, (mounts.get(id) ?? 0) + 1));
    useEffect(() => {
      running.set(id, (running.get(id) ?? 0) + 1);
      return () => void running.set(id, (running.get(id) ?? 1) - 1);
    }, []);
    return <input aria-label={`${id} field`} data-view-body={id} value={typed} onChange={(e) => setTyped(e.target.value)} />;
  };
}

// Five views that read the host alone (no LifeOS gate), each drawn by a fake chunk already in hand.
const VIEWS = ["routines", "forms", "templates", "plays", "money"] as const;
const saved = new Map<string, { chunk: unknown; kept: unknown }>();

/** App's own rule: the surface stays mounted while a view shows or a frame is kept. */
function Host({ shown }: { shown: boolean }) {
  const kept = useKeptFrames();
  return kept || shown ? <WorkViewSurface /> : null;
}

async function show(workspaceId: string, view: string | null): Promise<void> {
  await act(async () => openWorkView(view ? { workspaceId, view } : null));
  await act(async () => {});
}
const body = (id: string) => document.querySelector<HTMLInputElement>(`[data-view-body=${id}]`);
const frameOf = (id: string) => body(id)?.closest<HTMLElement>("[role=region]") ?? null;

beforeEach(async () => {
  running.clear();
  mounts.clear();
  // A host that never answers: these views read the host alone, and nothing here waits on it.
  vi.spyOn(registry, "linkOf").mockReturnValue({ environmentId: "env_box", connected: true, onPush: () => () => {}, onOpen: () => () => {}, request: () => new Promise(() => {}) } as never);
  setWorkOn("env_box", true);
  for (const id of VIEWS) {
    const def = WORK_VIEWS[id];
    saved.set(id, { chunk: def.chunk, kept: def.kept });
    const chunk = defineChunk(`test-kept-${id}`, async () => ({ View: fakeView(id) }));
    await chunk.load();
    def.chunk = chunk as never;
    if (id !== "money") def.kept = true;
  }
});
afterEach(async () => {
  await act(async () => openWorkView(null));
  cleanup();
  resetLifeos();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const id of VIEWS) Object.assign(WORK_VIEWS[id], saved.get(id));
  world.workspaces = world.workspaces.filter((w) => w.id === "ws" || w.id === "ws2");
  setWorkOn("env_box", false);
});

describe("a kept Work view frame", () => {
  it("is hidden with its DOM and state when he leaves it, its effects stopped, and shown again as he left it", async () => {
    render(<WorkViewSurface />);
    await show("ws", "routines");
    const field = body("routines")!;
    fireEvent.change(field, { target: { value: "half typed" } });
    expect(running.get("routines")).toBe(1);
    await show("ws", "forms");
    // Hidden, not gone: the same node, `display: none`, nothing of it running.
    expect(body("routines")).toBe(field);
    expect(frameOf("routines")!.style.display).toBe("none");
    expect(running.get("routines")).toBe(0);
    expect(running.get("forms")).toBe(1);
    await show("ws", "routines");
    expect(body("routines")).toBe(field);
    expect(field.value).toBe("half typed");
    expect(frameOf("routines")!.style.display).toBe("");
    expect(running.get("routines")).toBe(1);
    expect(mounts.get("routines")).toBe(1);
  });

  it("a view that does not opt in is built again on every visit", async () => {
    render(<WorkViewSurface />);
    await show("ws", "money");
    fireEvent.change(body("money")!, { target: { value: "x" } });
    await show("ws", "routines");
    expect(body("money")).toBeNull();
    await show("ws", "money");
    expect(body("money")!.value).toBe("");
    expect(mounts.get("money")).toBe(2);
  });

  it("keeps the shown frame and two more, the least recently shown out first", async () => {
    render(<WorkViewSurface />);
    for (const id of ["routines", "forms", "templates", "plays"]) await show("ws", id);
    expect(body("routines")).toBeNull();
    expect(["forms", "templates", "plays"].every((id) => body(id))).toBe(true);
    await show("ws", "routines");
    expect(mounts.get("routines")).toBe(2);
    expect(body("forms")).toBeNull();
  });

  it("stays mounted with no view shown, and the surface with it (App's rule)", async () => {
    const { rerender } = render(<Host shown />);
    await show("ws", "routines");
    fireEvent.change(body("routines")!, { target: { value: "kept" } });
    await show("ws", null);
    rerender(<Host shown={false} />);
    await act(async () => {});
    expect(body("routines")!.value).toBe("kept");
    expect(frameOf("routines")!.style.display).toBe("none");
    rerender(<Host shown />);
    await show("ws", "routines");
    expect(body("routines")!.value).toBe("kept");
    expect(mounts.get("routines")).toBe(1);
  });

  it("marks its region busy from its first revealed paint, until its readers have read again", async () => {
    render(<WorkViewSurface />);
    await show("ws", "routines");
    expect(frameOf("routines")!.getAttribute("aria-busy")).toBeNull();
    await show("ws", "forms");
    await act(async () => openWorkView({ workspaceId: "ws", view: "routines" }));
    expect(frameOf("routines")!.getAttribute("aria-busy")).toBe("true");
    await act(async () => void (await new Promise((r) => requestAnimationFrame(() => r(null)))));
    expect(frameOf("routines")!.getAttribute("aria-busy")).toBeNull();
  });

  it("takes no focus on show from a control outside it", async () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      render(<WorkViewSurface />);
      await show("ws", "routines");
      await show("ws", "forms");
      outside.focus();
      await show("ws", "routines");
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });
});

describe("a kept frame goes", () => {
  it("after 15 minutes hidden", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    render(<WorkViewSurface />);
    await show("ws", "routines");
    await show("ws", "forms");
    await act(async () => void vi.advanceTimersByTime(KEPT_HIDDEN_MS - 1_000));
    expect(body("routines")).not.toBeNull();
    await act(async () => void vi.advanceTimersByTime(2_000));
    expect(body("routines")).toBeNull();
    // The shown one stays however long it shows.
    expect(body("forms")).not.toBeNull();
  });

  it("when its workspace is removed or linked again", async () => {
    const { rerender } = render(<WorkViewSurface />);
    await show("ws2", "routines");
    await show("ws", "routines");
    expect(body("routines") && document.querySelectorAll("[data-view-body=routines]").length).toBe(2);
    world.workspaces = world.workspaces.map((w) => (w.id === "ws2" ? { ...w, sector: "hypixel" } : w));
    rerender(<WorkViewSurface />);
    await act(async () => {});
    expect(document.querySelectorAll("[data-view-body=routines]").length).toBe(1);
  });

  it("when Work is turned off on its host", async () => {
    render(<WorkViewSurface />);
    await show("ws", "routines");
    await show("ws", "forms");
    await act(async () => setWorkOn("env_box", false));
    expect(body("routines")).toBeNull();
  });
});
