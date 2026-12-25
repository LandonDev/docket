// @vitest-environment jsdom
/**
 * The row under the composer's box: the model button, the context meter (an
 * existing thread with a reading) and the permission mode (none for fx; no
 * account or goal control for anyone); the box's `+` menu with its three
 * rows; the send button speaking the intent Enter would carry out.
 */
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";

// These keys are a Mac's (⌘): the suite runs on any machine, so it says which platform it means (lib/keys.ts).
vi.mock("../lib/platform", () => ({ IS_MAC: true }));
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";

const store = vi.hoisted(() => ({ blocks: new Map<string, unknown[]>(), parents: new Map<string, string>(), listeners: new Set<() => void>() }));
vi.mock("../lib/tcserver/store", () => ({
  sessionStore: {
    subscribe: (l: () => void) => {
      store.listeners.add(l);
      return () => store.listeners.delete(l);
    },
    get: (id: string) => (store.blocks.has(id) ? { blocks: store.blocks.get(id) } : undefined),
    metaOf: (id: string) => (store.parents.has(id) ? { parentId: store.parents.get(id) } : null),
  },
}));

vi.mock("../lib/contextCache", () => ({ useContextReading: () => null, useContextRead: () => ({ read: null, retry: async () => {} }) }));

import { AddMenu, ComposerBar, SendButton, useDraftRow } from "./ComposerBar";
import { ContextMeter } from "./ContextMeter";
import type { HarnessId } from "../lib/session";
import { rememberAny } from "../lib/serverNames";
import { servers } from "../lib/servers";
import { menuChunk } from "../surfaces/chunks";
import { warmMenus } from "./menuRows";

// The menus here are drawn by their parts (components/ui/lazy-menus.tsx): warm their body first.
beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});

function bar(harness: HarnessId, context?: ReactNode) {
  return render(
    <ComposerBar
      harness={harness}
      model={<button type="button">Opus 5.5</button>}
      runtimeMode="supervised"
      onRuntimeModeChange={() => {}}
      onClose={() => {}}
      context={context}
    />,
  );
}

function rowNames(container: HTMLElement): string[] {
  const row = container.querySelector<HTMLElement>("[data-composer-bar]")!;
  return [...row.querySelectorAll("button, [role=combobox]")].map(
    (el) => el.getAttribute("aria-label") ?? el.textContent ?? "",
  );
}

function add(handlers: { onAttach?: () => void; onInsert?: (mark: "@" | "/") => void; attachable?: boolean } = {}) {
  return render(
    <AddMenu
      attachable={handlers.attachable ?? true}
      onAttach={handlers.onAttach ?? (() => {})}
      onInsert={handlers.onInsert ?? (() => {})}
      fieldOf={() => null}
    />,
  );
}

async function openAdd() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
  });
  return screen.getByRole("menu", { name: "Add" });
}

describe("ComposerBar, the row under the box", () => {
  it("the context meter stands between the model and the mode, quiet, and its percent gives way first", () => {
    const meter = <ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} />;
    const { container, unmount } = bar("claude", meter);
    expect(rowNames(container)).toEqual(["Opus 5.5", "Context 42% full", "Permission mode: Supervised"]);
    const button = screen.getByRole("button", { name: "Context 42% full" });
    expect(button.className.split(" ")).toEqual(expect.arrayContaining(["h-6", "text-xs", "hover:bg-foreground/5"]));
    // Under 25rem the percent goes, before the model's effort word (23rem).
    expect(within(button).getByText("42%").className).toContain("@max-[25rem]/composer-bar:hidden");
    unmount();
    const fx = bar("fx", meter);
    expect(rowNames(fx.container)).toEqual(["Opus 5.5", "Context 42% full"]);
  });

  it("an amber meter stays amber on hover", () => {
    bar("claude", <ContextMeter sessionId="s" usage={{ used: 176_000, window: 200_000 }} />);
    const button = screen.getByRole("button", { name: "Context 88% full" });
    expect(button.className).toContain("hover:text-warning");
    expect(button.className).not.toContain("hover:text-foreground");
  });
});

describe("AddMenu", () => {
  it("has his servers by name once he has any, and asks home for none of them otherwise", async () => {
    const start = vi.spyOn(servers, "start").mockImplementation(() => {});
    const picked = vi.fn();
    const menu = () => render(<AddMenu attachable onAttach={() => {}} onInsert={() => {}} fieldOf={() => null} onServer={picked} />);
    const none = menu();
    expect(within(await openAdd()).queryByText("Open a server")).toBeNull();
    expect(start).not.toHaveBeenCalled();
    none.unmount();
    rememberAny(true);
    servers.store.setState({ state: { servers: [{ id: "s1", name: "web-1", user: "deploy", host: "10.0.0.4" }] } as never, refused: null });
    menu();
    const row = within(await openAdd()).getByText("Open a server");
    await act(async () => void fireEvent.click(row));
    await act(async () => void fireEvent.click(await screen.findByText("web-1")));
    expect(picked).toHaveBeenCalledWith({ id: "s1", name: "web-1", login: "deploy@10.0.0.4" });
    rememberAny(false);
    servers.store.setState({ state: null, refused: null });
  });

  // J31 step 4 (M9-journey-r3.md): the picker Open beside chat… opens must keep the keys once the menu has closed,
  // even when its chunk is already in hand and it mounts in the same pass as the press.
  it("leaves the keys with a picker that opens at once from Open beside chat…, not with the composer the menu returns to", async () => {
    const { PickerDialog } = await import("./PickerDialog");
    const { useRef, useState } = await import("react");
    const seat = document.createElement("div");
    seat.setAttribute("data-beside-seat", "t1");
    const field = document.createElement("div");
    field.tabIndex = 0;
    field.setAttribute("data-composer-input", "");
    seat.append(field);
    document.body.append(seat);
    function Composer() {
      const [open, setOpen] = useState(false);
      const search = useRef<HTMLInputElement>(null);
      return (
        <>
          <AddMenu attachable onAttach={() => {}} onInsert={() => {}} fieldOf={() => field} work onOpenBeside={() => setOpen(true)} />
          {open ? (
            <PickerDialog label="Open beside chat" search={search} query="" onQuery={() => {}} onSearchKey={() => {}} onClose={() => setOpen(false)}>
              <div />
            </PickerDialog>
          ) : null}
        </>
      );
    }
    try {
      render(<Composer />);
      field.focus();
      const menu = await openAdd();
      await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: /Open beside chat/ })));
      // The menu's close and its focus return run their course.
      await act(async () => new Promise((done) => setTimeout(done, 50)));
      await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
      expect(document.activeElement).toBe(screen.getByRole("dialog").querySelector("input"));
    } finally {
      seat.remove();
    }
  });

  it("leads with Open beside chat… for a Work thread's own seat alone, and asks it on a press", async () => {
    const seat = document.createElement("div");
    seat.setAttribute("data-beside-seat", "t1");
    const field = document.createElement("div");
    seat.append(field);
    document.body.append(seat);
    const opened = vi.fn();
    try {
      const { unmount } = render(<AddMenu attachable onAttach={() => {}} onInsert={() => {}} fieldOf={() => field} work onOpenBeside={opened} />);
      const menu = await openAdd();
      const rows = within(menu).getAllByRole("menuitem");
      expect(rows[0]!.textContent).toMatch(/^Open beside chat…/);
      fireEvent.click(rows[0]!);
      expect(opened).toHaveBeenCalledTimes(1);
      unmount();
      // Docked beside a file or a mail, the pane is that thing's: no row.
      render(<AddMenu attachable onAttach={() => {}} onInsert={() => {}} fieldOf={() => null} work onOpenBeside={opened} />);
      expect(within(await openAdd()).queryByRole("menuitem", { name: /Open beside chat/ })).toBeNull();
    } finally {
      seat.remove();
    }
  });

  it("attach, mention and skills", async () => {
    const onAttach = vi.fn();
    const onInsert = vi.fn();
    add({ onAttach, onInsert });
    let menu = await openAdd();
    expect(within(menu).getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Attach files",
      "Mention a file or thread@",
      "Skills and commands/",
    ]);
    // The rows show the key that opens the same list from the field, so the placeholder need not say it.
    const keys = within(menu).getAllByRole("menuitem").map((el) => el.querySelector("kbd")?.textContent ?? null);
    expect(keys).toEqual([null, "@", "/"]);
    await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: "Mention a file or thread" })));
    expect(onInsert).toHaveBeenLastCalledWith("@");
    menu = await openAdd();
    await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: "Skills and commands" })));
    expect(onInsert).toHaveBeenLastCalledWith("/");
    menu = await openAdd();
    await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: "Attach files" })));
    expect(onAttach).toHaveBeenCalledOnce();
  });

});

afterEach(cleanup);

describe("SendButton", () => {
  it("names the intent and sends, queues or steers through onSubmit", () => {
    const onSubmit = vi.fn();
    const onPause = vi.fn();
    const { rerender } = render(<SendButton intent="send" disabled={false} onSubmit={onSubmit} onPause={onPause} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSubmit).toHaveBeenCalledWith(false);
    rerender(<SendButton intent="steer" disabled={false} onSubmit={onSubmit} onPause={onPause} />);
    fireEvent.click(screen.getByRole("button", { name: "Steer" }), { metaKey: true });
    expect(onSubmit).toHaveBeenLastCalledWith(true);
    expect(onPause).not.toHaveBeenCalled();
  });

  it("an empty box mid-turn is Pause", () => {
    const onSubmit = vi.fn();
    const onPause = vi.fn();
    render(<SendButton intent="pause" disabled={false} onSubmit={onSubmit} onPause={onPause} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(onPause).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("swaps its glyph through SwapIcon on every change of intent, with no blur", () => {
    const props = { disabled: false, onSubmit: () => {}, onPause: () => {} };
    const { rerender } = render(<SendButton intent="send" {...props} />);
    const button = () => screen.getByRole("button");
    expect(button().querySelectorAll("span.grid")).toHaveLength(1);
    for (const intent of ["queue", "steer", "pause"] as const) {
      rerender(<SendButton intent={intent} {...props} />);
      // The old glyph leaves while the new one comes: two sides at once.
      expect(button().querySelectorAll("span.grid").length).toBeGreaterThanOrEqual(2);
    }
    expect(button().innerHTML).not.toContain("blur");
  });
});

describe("useDraftRow", () => {
  it("never reads a subagent as a draft, rows or none", () => {
    store.blocks.set("kid", []);
    store.parents.set("kid", "t");
    const { result } = renderHook(() => useDraftRow("kid"));
    expect(result.current).toBe(false);
  });

  it("shows the row on a new thread and the shell screen, and drops it after the first message", () => {
    store.blocks.set("t", []);
    const { result, rerender } = renderHook(({ id, shell }) => useDraftRow(id, shell), {
      initialProps: { id: "t" as string | undefined, shell: false },
    });
    expect(result.current).toBe(true);
    act(() => {
      store.blocks.set("t", [{ kind: "user" }]);
      for (const l of store.listeners) l();
    });
    expect(result.current).toBe(false);
    rerender({ id: "t", shell: true });
    expect(result.current).toBe(true);
    rerender({ id: undefined, shell: false });
    expect(result.current).toBe(true);
  });
});
