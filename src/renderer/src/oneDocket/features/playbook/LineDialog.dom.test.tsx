// @vitest-environment jsdom
/** A line's dialog: a new line saved with where and by whom it is read, an edit that keeps the line, a refusal said in place. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaybookLine } from "@shared/playbook/page";

const h = vi.hoisted(() => ({ titles: {} as Record<string, string>, wanted: [] as unknown[] }));
vi.mock("../../../components/choice-select", async () => await import("../../../components/choice-select-body"));
vi.mock("../../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../../lib/tcserver/store", () => ({ useWanted: (ids: unknown[]) => void h.wanted.push(...ids), useSessionMetaValue: (id: string | undefined) => (id ? h.titles[id] : undefined) }));

import { LineDialog, type Editing } from "./LineDialog";
import { EVERYWHERE, type Level, type LineEdit, type Pages } from "./ways";

const ALL: Level = { id: EVERYWHERE, title: "Everywhere", environmentId: "box", workspaceId: null, work: false };
const TRAIL: Level = { id: "code:wl_1", title: "Trail guide", environmentId: "box", workspaceId: "w1", work: false };
const kept: PlaybookLine = { id: "a", text: "Ship at the end.", reach: "master", from: { sessionId: "s1", seq: 3, at: 5 }, addedAt: 1 };
const pages: Pages = { [EVERYWHERE]: { lines: [kept] }, [TRAIL.id]: { lines: [{ id: "c", text: "Maps on real data.", reach: "batch", addedAt: 1 }] } };

let saves: { edit: LineEdit; was?: { line: PlaybookLine; level: string } }[];
let refuse: string | null;
let closed: number;
let opened: unknown[];
const show = (editing: Editing, levels: Level[] = [ALL, TRAIL]) =>
  render(
    <LineDialog
      levels={levels}
      pages={pages}
      editing={editing}
      save={async (edit, was) => {
        if (refuse) throw new Error(refuse);
        saves.push({ edit, was });
      }}
      onClose={() => closed++}
      onOpenMessage={(from) => void opened.push(from)}
    />,
  );
const field = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const press = async (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  saves = [];
  refuse = null;
  closed = 0;
  opened = [];
  h.titles = {};
});
afterEach(cleanup);

describe("a line's dialog", () => {
  it("adds a new line to the part it was opened for, read by masters and threads unless he says masters", async () => {
    show({ level: TRAIL.id });
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field(), { target: { value: "Name the model on every row." } });
    expect(screen.getByText("28/500")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Masters" }));
    await press("Add");
    expect(saves).toEqual([{ edit: { text: "Name the model on every row.", reach: "master", level: TRAIL.id }, was: undefined }]);
  });

  it("opens an edit with the line's words, part and readers, and saves it as that line", async () => {
    show({ level: EVERYWHERE, line: kept });
    expect(field().value).toBe("Ship at the end.");
    expect(screen.getByRole("button", { name: "Everywhere" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Masters" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Trail guide" }));
    await press("Save");
    expect(saves).toEqual([{ edit: { text: "Ship at the end.", reach: "master", level: TRAIL.id }, was: { line: kept, level: EVERYWHERE } }]);
  });

  it("says a second copy in the chosen part is already there, and saves nothing", async () => {
    show({ level: TRAIL.id });
    fireEvent.change(field(), { target: { value: "Maps on real data." } });
    await press("Add");
    expect(screen.getByText("This line is already here.")).toBeTruthy();
    expect(saves).toEqual([]);
    expect(field().getAttribute("aria-invalid")).toBe("true");
  });

  it("stays open and says why when the computer refuses", async () => {
    refuse = "refused: his playbook lives on box; it is offline";
    show({ level: TRAIL.id });
    fireEvent.change(field(), { target: { value: "A new way." } });
    await press("Add");
    expect(screen.getByText("His playbook lives on box; it is offline")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "New line" })).toBeTruthy();
    expect(closed).toBe(0);
  });

  it("asks where it is read only when there is a workspace part, and says when a typed line was kept", () => {
    show({ level: EVERYWHERE, line: { ...kept, from: undefined } }, [ALL]);
    expect(screen.queryByText("Read in")).toBeNull();
    expect(screen.getByText(/^Kept /)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open its message" })).toBeNull();
  });

  it("opens the message a line was kept from when its thread is known here", () => {
    h.titles = { s1: "Publish the guide" };
    show({ level: EVERYWHERE, line: kept });
    expect(screen.getByRole("button", { name: "Open its message" })).toBeTruthy();
    expect(screen.queryByText(/^Kept /)).toBeNull();
    // Archived since, no list holds it: it is asked for.
    expect(h.wanted).toContain("s1");
  });
});
