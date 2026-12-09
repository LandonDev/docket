// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectFile } from "../lib/fs";
import type { SessionMeta } from "../lib/tcserver/types";
import { MENU_ROW } from "../components/ui/menu-row";
import { CommandPopover, type PopoverMatches } from "./CommandPopover";
import { ChatFooter } from "../surfaces/threads/chatSlots";
import { toastAnchor, toastSeatOver } from "../lib/toastAnchor";

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

const file = (path: string): ProjectFile => ({ path, relative: path, name: path.split("/").pop()! });
const props = { active: 0, projectId: null, projects: [], onActive: vi.fn(), onAccept: vi.fn() };

describe("CommandPopover", () => {
  it("enters on @starting-style and leaves on data-ending-style, inert, until its fade ends", () => {
    const at: PopoverMatches = { mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }] };
    const { container, rerender } = render(<CommandPopover matches={at} {...props} />);
    const frame = container.querySelector<HTMLElement>("[data-command-popover]")!;
    const classes = frame.className.split(/\s+/);
    for (const c of ["starting:opacity-0", "starting:translate-y-1", "data-ending-style:opacity-0", "data-ending-style:translate-y-px", "data-ending-style:duration-(--dur-fast)", "data-ending-style:ease-(--ease-exit)", "motion-reduce:transition-opacity"])
      expect(classes).toContain(c);
    expect(classes.some((c) => /animate-|fade-in|slide-in/.test(c))).toBe(false);
    expect(frame.hasAttribute("data-ending-style")).toBe(false);
    // Closing keeps the last rows on screen while they fade, inert.
    rerender(<CommandPopover matches={null} {...props} />);
    const leaving = container.querySelector<HTMLElement>("[data-command-popover]")!;
    expect(leaving).toBe(frame);
    expect(leaving.hasAttribute("data-ending-style")).toBe(true);
    expect(leaving.hasAttribute("inert")).toBe(true);
    expect(leaving.textContent).toContain("a.ts");
    fireEvent.transitionEnd(leaving, { propertyName: "opacity" });
    expect(container.querySelector("[data-command-popover]")).toBeNull();
  });

  // An approval from another thread covered the `@` rows he was picking from (council F9.1, F9.2).
  it("open, the menu seats the toast stack above itself; leaving, it gives the seat back to the footer", () => {
    const at: PopoverMatches = { mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }] };
    const composer = (matches: PopoverMatches | null) => <ChatFooter slots={{ transcript: null, strip: null, anchor: "s1", composer: <CommandPopover matches={matches} {...props} /> }} />;
    const { container, rerender } = render(<div>{composer(at)}</div>);
    const frame = container.querySelector<HTMLElement>("[data-command-popover]")!;
    expect(toastSeatOver(toastAnchor()!)).toBe(frame);
    expect(frame.hasAttribute("data-toast-seat")).toBe(true);
    rerender(<div>{composer(null)}</div>);
    expect(frame.hasAttribute("data-ending-style")).toBe(true);
    expect(toastSeatOver(toastAnchor()!)).toBeNull();
    expect(frame.hasAttribute("data-toast-seat")).toBe(false);
    rerender(<div>{composer(at)}</div>);
    expect(toastSeatOver(toastAnchor()!)).toBe(frame);
  });

  it("no match is one muted row, a menu row's box, and it stays open rather than vanishing", () => {
    const at: PopoverMatches = { mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }] };
    const { container, rerender } = render(<CommandPopover matches={at} {...props} />);
    const frame = container.querySelector<HTMLElement>("[data-command-popover]")!;
    rerender(<CommandPopover matches={{ mode: "command", rows: [] }} {...props} />);
    expect(container.querySelector("[data-command-popover]")).toBe(frame);
    expect(frame.hasAttribute("data-ending-style")).toBe(false);
    const rows = container.querySelectorAll("[role=option]");
    expect(rows).toHaveLength(1);
    const empty = rows[0] as HTMLElement;
    expect(empty.textContent).toBe("No matches");
    expect(empty.getAttribute("aria-disabled")).toBe("true");
    for (const c of [...MENU_ROW.split(" "), "text-muted-foreground"]) expect(empty.className.split(" ")).toContain(c);
  });

  it("the `/` menu reads Loading… until the host's commands land, and says a failed list rather than No matches", () => {
    const { container, rerender } = render(<CommandPopover matches={{ mode: "command", rows: [], loading: true }} {...props} />);
    const empty = () => container.querySelector<HTMLElement>("[data-command-empty]")!;
    expect(empty().textContent).toBe("Loading…");
    expect(empty().className).toContain("text-muted-foreground");
    rerender(<CommandPopover matches={{ mode: "command", rows: [], loading: false }} {...props} />);
    expect(empty().textContent).toBe("No matches");
    rerender(<CommandPopover matches={{ mode: "command", rows: [], loading: false, query: "zzz" }} {...props} />);
    expect(empty().textContent).toBe("No matches");
    // A bare "/" typed nothing to match: the list itself is empty.
    rerender(<CommandPopover matches={{ mode: "command", rows: [], loading: false, query: "" }} {...props} />);
    expect(empty().textContent).toBe("No commands");
    expect(empty().className).toContain("text-muted-foreground");
    rerender(<CommandPopover matches={{ mode: "command", rows: [], loading: false, failed: true, query: "" }} {...props} />);
    expect(empty().textContent).toBe("Couldn't load commands");
    expect(empty().className).toContain("text-destructive");
  });

  it("reads Loading… while the project's files are on their way and nothing else matches", () => {
    const { container, rerender } = render(<CommandPopover matches={{ mode: "file", rows: [], loading: true }} {...props} />);
    expect(container.querySelector("[data-command-empty]")!.textContent).toBe("Loading…");
    rerender(<CommandPopover matches={{ mode: "file", rows: [], loading: false }} {...props} />);
    expect(container.querySelector("[data-command-empty]")!.textContent).toBe("No matches");
    // A thread that matches while the files load is a row, not the loading line.
    const thread = { kind: "thread", session: { id: "t", title: "t", status: "idle", projectId: null, updatedAt: 1 } as SessionMeta } as const;
    rerender(<CommandPopover matches={{ mode: "file", rows: [thread], loading: true }} {...props} />);
    expect(container.querySelector("[data-command-empty]")).toBeNull();
  });

  it("turns around when it reopens mid-exit, and is gone after twice its exit when no fade ends", () => {
    vi.useFakeTimers();
    try {
      const at: PopoverMatches = { mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }] };
      const { container, rerender } = render(<CommandPopover matches={at} {...props} />);
      const frame = container.querySelector<HTMLElement>("[data-command-popover]")!;
      rerender(<CommandPopover matches={null} {...props} />);
      rerender(<CommandPopover matches={at} {...props} />);
      expect(container.querySelector("[data-command-popover]")).toBe(frame);
      expect(frame.hasAttribute("data-ending-style")).toBe(false);
      expect(frame.hasAttribute("inert")).toBe(false);
      rerender(<CommandPopover matches={null} {...props} />);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(container.querySelector("[data-command-popover]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a row's element as the filter narrows, and its frame's height follows the list", () => {
    const cmd = (name: string): PopoverMatches["rows"][number] => ({ name, scope: "user", source: "skill", description: "" }) as never;
    const wide: PopoverMatches = { mode: "command", rows: [cmd("alpha"), cmd("beta"), cmd("gamma")] };
    const { container, rerender } = render(<CommandPopover matches={wide} {...props} />);
    const gamma = [...container.querySelectorAll("[role=option]")].find((r) => r.textContent?.includes("gamma"));
    rerender(<CommandPopover matches={{ mode: "command", rows: [cmd("gamma")] }} {...props} />);
    const after = container.querySelector("[role=option]");
    expect(after).toBe(gamma);
    const frame = container.querySelector<HTMLElement>("[data-command-popover]")!;
    // jsdom lays nothing out: an unmeasured list leaves the frame its natural height.
    expect(frame.style.height).toBe("");
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(64);
    rerender(<CommandPopover matches={{ mode: "command", rows: [cmd("alpha"), cmd("gamma")] }} {...props} />);
    expect(frame.style.height).toBe("64px");
    vi.restoreAllMocks();
    expect(frame.className).toContain("transition-[opacity,translate,height]");
  });

  it("marks a thread row with its live status, and gives a settled one the thread glyph", () => {
    const thread = (id: string, status: SessionMeta["status"]) =>
      ({ kind: "thread", session: { id, title: id, status, projectId: null, updatedAt: 1 } as SessionMeta }) as const;
    const at: PopoverMatches = { mode: "file", rows: [thread("a", "paused"), thread("b", "running"), thread("c", "idle")] };
    const { container } = render(<CommandPopover matches={at} {...props} />);
    const marks = [...container.querySelectorAll('[data-slot="status-mark"]')].map((m) => m.getAttribute("data-state"));
    expect(marks).toEqual(["paused", "working"]);
  });

  it("leaves a plain command's mark slot empty (its name already starts with /), keeps a connector's mark, and heads groups at 12px", () => {
    const cmd = (name: string, source: string): PopoverMatches["rows"][number] => ({ name, scope: "user", source, description: "" }) as never;
    const slash: PopoverMatches = { mode: "command", rows: [cmd("review", "command"), cmd("deploy", "skill"), cmd("linear", "plugin")] };
    const { container } = render(<CommandPopover matches={slash} {...props} />);
    const [review, deploy, linear] = [...container.querySelectorAll<HTMLElement>("[role=option]")];
    for (const row of [review, deploy]) {
      expect(row.querySelector("svg, img")).toBeNull();
      expect(row.querySelector("[data-mark-slot]")!.className.split(" ")).toEqual(expect.arrayContaining(["size-3.5", "shrink-0"]));
    }
    expect(linear.querySelector("svg, img")).not.toBeNull();
    // Grounded: every name stands in one column (38% of the list, 9rem to 14rem), so each description starts on one
    // edge under the last; a name too long for its column cuts there.
    for (const row of [review, deploy, linear]) {
      expect(row.querySelector("[data-command-name]")!.className.split(" ")).toEqual(expect.arrayContaining(["w-[38%]", "min-w-36", "max-w-56", "shrink-0", "truncate", "font-medium"]));
    }
    expect(review.querySelector("[data-command-name]")!.textContent).toBe("/review");
    const headings = [...container.querySelectorAll<HTMLElement>("[data-command-popover] p")];
    expect(headings.length).toBeGreaterThan(0);
    for (const h of headings) {
      expect(h.className.split(" ")).toContain("text-xs");
      expect(h.className).not.toContain("11px");
    }
  });

  it("draws its rows as a menu's, 8px radius inside the 12px popover, on the hairline ring", () => {
    const at: PopoverMatches = { mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }] };
    const { container } = render(<CommandPopover matches={at} {...props} />);
    const root = container.querySelector<HTMLElement>("[data-command-popover]")!;
    expect(root.className).toContain("ring-1");
    expect(root.className.split(/\s+/)).not.toContain("border");
    const row = container.querySelector<HTMLElement>("[role=option]")!;
    for (const c of MENU_ROW.split(" ")) expect(row.className).toContain(c);
    expect(row.className).toContain("rounded-lg");
  });

  // Council round 4 (O F4.2): the `@` menu's failed read was muted where the `/` menu's was red.
  it("says a failed `@` read in the red the `/` menu's failed list takes, in the empty row and under the rows in hand", () => {
    const { container, rerender } = render(<CommandPopover matches={{ mode: "file", rows: [], note: "Couldn't search files", failed: true }} {...props} />);
    const empty = container.querySelector<HTMLElement>("[data-command-empty]")!;
    expect(empty.textContent).toBe("Couldn't search files");
    expect(empty.className).toContain("text-destructive");
    rerender(<CommandPopover matches={{ mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }], note: "Couldn't search files", failed: true }} {...props} />);
    expect(container.querySelector<HTMLElement>("[data-command-note]")!.className).toContain("text-destructive");
    // Work's answer still on its way is no failure: muted.
    rerender(<CommandPopover matches={{ mode: "file", rows: [{ kind: "file", file: file("src/a.ts") }], note: "Loading…" }} {...props} />);
    const note = container.querySelector<HTMLElement>("[data-command-note]")!;
    expect(note.className).toContain("text-muted-foreground");
    expect(note.className).not.toContain("text-destructive");
  });

  // Council round 4 (S F4.1): a long file or note name ran off the edge with no ellipsis; a long project name crowded the title.
  it("cuts a long file or note name with an ellipsis, the folder giving way first, and caps another project's name under the title", () => {
    const thread = { kind: "thread", session: { id: "t", title: "A long thread title", status: "idle", projectId: "p2", updatedAt: 1 } as SessionMeta } as const;
    const note = { kind: "note", file: { name: "A very long note name", path: "n", relative: "n" } } as const;
    const projects = [{ id: "p2", name: "Another project" }] as never;
    const { container } = render(<CommandPopover matches={{ mode: "file", rows: [{ kind: "file", file: file("src/deep/folder/a-long-name.ts") }, note, thread] }} {...props} projects={projects} />);
    const [fileRow, noteRow, threadRow] = [...container.querySelectorAll<HTMLElement>("[role=option]")];
    const [name, folder] = [...fileRow.querySelectorAll("span")];
    expect(name.textContent).toBe("a-long-name.ts");
    expect(name.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    expect(folder.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "truncate", "shrink-[99]"]));
    const noteName = [...noteRow.querySelectorAll("span")].find((s) => s.textContent === "A very long note name")!;
    expect(noteName.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    const project = [...threadRow.querySelectorAll("span")].find((s) => s.textContent === "Another project")!;
    expect(project.className.split(" ")).toEqual(expect.arrayContaining(["min-w-0", "truncate", "max-w-[40%]"]));
    expect(project.className.split(" ")).not.toContain("shrink-0");
  });
});
