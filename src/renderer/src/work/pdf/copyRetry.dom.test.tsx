// @vitest-environment jsdom
/**
 * A PDF of another computer, open as a copy in a subagent's view (docs/agents/work-subagent-file.md "Elsewhere"): his
 * Retry reads the file again, and the open reader shows the new pages under the new date, not the old pages under it.
 */
import { act, cleanup, configure, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSyncExternalStore } from "react";
import type { CanvasItem } from "@shared/work";
import type { WorkingThing } from "@shared/work/working";
import { openMenus } from "../../chrome/menuRows";
import { dayTime } from "../../lib/duration";
import { defineChunk } from "../../lib/lazyChunk";
import { subagentPort } from "../../lib/subagentPort";
import { sessionStore } from "../../lib/tcserver/store";
import { CANVAS } from "../canvas/registry";
import { canvasItem, fakeHost } from "../canvas/testkit";
import type { CanvasBodyProps, CanvasKindDef } from "../canvas/kind";
import { resetElsewhere } from "../watch/elsewhere";
import { resetTouches } from "../watch/touches";
import { resetKeptPdfs } from "./item";
import { fakeDoc, fakeEngine, fakePdfHost, pdfView } from "./testkit";

const host = vi.hoisted(() => ({
  current: null as ReturnType<typeof import("../canvas/testkit").fakeHost> | null,
  pushes: new Set<(push: never) => void>(),
  opens: new Set<() => void>(),
  /** What the seat answers next: the copy's facts. */
  seat: null as null | ((params: Record<string, unknown>) => unknown),
}));
vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "local",
    connected: true,
    request: (method: string, params?: Record<string, unknown>) =>
      method === "work.watch" ? Promise.resolve({ pane: "t1", names: [] }) : method === "work.watch.seat" ? Promise.resolve(host.seat!(params!)) : host.current!.link.request(method, params),
    onPush: (listener: (push: never) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
    onClose: () => () => undefined,
  };
  // The copy's holder, his Mac, answers: its line is the quiet one.
  const holder = { subscribe: () => () => undefined, statusOf: () => ({ transport: "open", attempts: 1, lastHello: null }), environment: () => ({ name: "Landon's Mac" }) };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { ...holder, linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

import { CanvasSeat } from "../canvas/CanvasSeat";
import { resetCanvasStore } from "../canvas/store";

configure({ asyncUtilTimeout: 5000 });

const ITEM: CanvasItem = canvasItem("pdf1", { kind: "pdf", title: "Ballroom contract.pdf", source: { at: "file", host: "local", path: "/copies/contract.pdf" } });
const page = (text: string) => ({ runs: [{ str: text, box: [0.1, 0.1, 0.8, 0.12] as [number, number, number, number] }] });
const FIRST_AT = new Date(2026, 10, 30, 14, 4).getTime();
const SECOND_AT = new Date(2026, 10, 30, 16, 30).getTime();

/** The file on its computer: what the engine opens now. */
let file = [page("Deposit due March 1")];
const pdfHost = fakePdfHost(pdfView({ itemId: ITEM.id }));
const engine = fakeEngine(() => fakeDoc(file));

function kinds(): Record<string, CanvasKindDef> {
  const module = import("./PdfCanvas").then((m) => ({
    Body: (props: CanvasBodyProps) => <m.Body {...(props as CanvasBodyProps<undefined>)} host={pdfHost} engine={engine} width={600} height={800} />,
    Bar: (props: CanvasBodyProps) => <m.Bar {...(props as CanvasBodyProps<undefined>)} host={pdfHost} />,
  }));
  return { ...CANVAS, pdf: { ...CANVAS.pdf, chunk: defineChunk("test-pdf-copy", () => module) } };
}

function Seat({ kinds }: { kinds: Record<string, CanvasKindDef> }) {
  const child = useSyncExternalStore(subagentPort.subscribe, () => subagentPort.shownOf("t1"));
  return (
    <CanvasSeat session={{ id: "t1", environmentId: "local" }} kinds={kinds as never} watch={child ? { child, column: () => <div data-watch-column={child.id} /> } : undefined}>
      <div data-testid="thread" />
    </CanvasSeat>
  );
}

beforeEach(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  localStorage.clear();
  resetCanvasStore();
  resetTouches();
  resetElsewhere();
  await new Promise<void>((done) => openMenus(done));
});
afterEach(() => {
  act(() => subagentPort.closeSubagent("t1"));
  cleanup();
  resetKeptPdfs();
});

const firstPage = () => document.querySelector('[data-pdf-page="1"]')?.textContent ?? "";
const quietLine = () => document.querySelector<HTMLElement>("[data-quiet-line]");

describe("a PDF copy his Retry reads again", () => {
  it("shows the new pages under the new date in the reader that was open", async () => {
    let at = FIRST_AT;
    host.seat = () => ({ item: ITEM, copy: { host: "env_mac", at } });
    host.current = fakeHost([ITEM], host as never);
    const thing: WorkingThing = { ref: "r1", kind: "pdf", item: ITEM.id, effect: "read" };
    sessionStore.adopt({ id: "kid", parentId: "t1", environmentId: "local", status: "running", archived: false, workspaceId: "w1", projectId: null, scope: "work", title: "Read the contract", working: { things: [thing] }, createdAt: 0, updatedAt: 0 } as never);
    render(<Seat kinds={kinds()} />);
    act(() => subagentPort.openSubagent("t1", { id: "kid", environmentId: "local" }, {}));
    await waitFor(() => expect(firstPage()).toContain("Deposit due March 1"));
    await waitFor(() => expect(quietLine()?.textContent).toContain(`as of ${dayTime(FIRST_AT)}`));

    // On his Mac the file changed; his Retry reads it again into the copy, under the same item with new bytes.
    file = [page("Deposit due April 15")];
    pdfHost.view = { ...pdfHost.view, rev: "r2", size: 2000 };
    at = SECOND_AT;
    await act(async () => fireEvent.click(within(quietLine()!).getByRole("button", { name: "Retry" })));

    await waitFor(() => expect(firstPage()).toContain("Deposit due April 15"));
    expect(quietLine()?.textContent).toContain(`as of ${dayTime(SECOND_AT)}`);
    expect(engine.opened).toBe(2);
  });
});
