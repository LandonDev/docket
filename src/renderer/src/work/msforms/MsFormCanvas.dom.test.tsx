// @vitest-environment jsdom
/**
 * The Microsoft form kind's bar and Responses half on a stand-in host: each
 * face of the bar (Collect responses, the link with Copy and Close form, the
 * closed line with Reopen), the presses it makes, and the answers drawn from
 * `work.msforms.responses` as our forms' Responses are.
 */
import { beginRevealNavigation } from "../../lib/revealRead";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MsFormResponses, MsFormView } from "@shared/contract-work-msforms";
import type { CanvasItem } from "@shared/work";
import type { CanvasBodyProps, CanvasShell } from "../canvas/kind";
import type { MsFormHost } from "./host";
import { answerBarsOf, chartOf, timeColumnOf } from "./model";
import { Bar, Body, type MsFormState } from "./MsFormCanvas";

// No workspace with a sector stands in: Who hasn't answered offers pasting alone, and never opens a LifeOS session.
vi.mock("../../lib/tcserver/workspaces", async (original) => ({ ...(await original<object>()), useWorkspaces: () => [] }));
const said = vi.hoisted(() => ({ errors: [] as string[], done: [] as string[] }));
vi.mock("../canvas/frame", async (original) => ({ ...(await original<object>()), sayError: (_e: unknown, title: string) => void said.errors.push(title) }));
vi.mock("../../components/ui/toaster", async (original) => ({ ...(await original<object>()), loadToast: async () => ({ success: (t: string) => void said.done.push(t), error: (t: string) => void said.errors.push(t), message: () => undefined }) }));

const FORM = "Ob0wQVN8nEGx5YdY1tY_IQaWFXVrVqJAiq2zrvrFVrNURDVET1gyWlpLNkJXOUsyWEJXNFlKMzMxVC4u";
const BASE: MsFormView = {
  workspaceId: "w1",
  formId: FORM,
  tenant: "purdue0",
  title: "Spring intramural sign-up",
  folder: { libraryId: "lib", path: "Esports", siteUrl: "https://purdue0.sharepoint.com/sites/RecWell" },
  workbook: null,
  state: "draft",
  mode: "suggests",
  settings: { accepting: false, orgOnly: true, recordName: true, onePerPerson: true },
  questions: [{ title: "Which night works?", type: "choice", options: ["Monday", "Tuesday"], required: true }],
  rev: 1,
  readAt: null,
  answersReadAt: null,
  count: 0,
  lastAnswerAt: null,
  check: "hour",
  suggestions: [],
  held: null,
  link: null,
  madeBy: "owner",
  signedInAs: null,
  updatedAt: 0,
  unseen: 0,
  stopped: null,
  closedAt: null,
};
const LINK = `https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=${FORM}`;
const RESPONSES: MsFormResponses = {
  rev: 1,
  columns: [
    { id: "name", label: "Name" },
    { id: "q1", label: "Which night works?" },
    { id: "done", label: "Completion time" },
  ],
  rows: [
    ["Ava Thompson", "Tuesday", "2026-11-24 14:02"],
    ["Marcus Lee", "Monday", "2026-11-24 13:40"],
    ["Jordan Kim", "Tuesday", "2026-11-24 12:18"],
  ],
  count: 3,
  cut: false,
  at: Date.now(),
  stale: false,
  none: false,
};

function hostOf(view: MsFormView, over: Partial<MsFormHost> = {}): MsFormHost {
  const same = () => vi.fn(async () => view);
  return { get: same(), collect: same(), close: same(), mode: same(), check: same(), review: same(), responses: vi.fn(async () => RESPONSES), refresh: same(), seen: same(), watch: () => () => undefined, applying: () => () => undefined, ...over };
}
const shell = (): CanvasShell => ({ review: vi.fn(), selection: vi.fn(), presence: vi.fn(), mode: vi.fn(), statusLine: vi.fn(), written: vi.fn(), detail: vi.fn(), openHistory: vi.fn(), held: vi.fn(), more: vi.fn(), ready: vi.fn() });
let n = 0;
function props(host: MsFormHost, half: MsFormState["half"] = "form"): CanvasBodyProps<MsFormState> & { host: MsFormHost } {
  const item = { id: `msform-${++n}`, sessionId: "t1", workspaceId: "w1", kind: "msform", title: "Spring intramural sign-up", source: { at: "msform", host: "env", workspaceId: "w1", formId: FORM, tenant: "purdue0" }, state: "open", position: 0, rev: 0, createdAt: 0, updatedAt: 0 } as CanvasItem;
  return { item, source: item.source, env: "local", state: { half }, setState: () => undefined, shell: shell(), host };
}

afterEach(cleanup);

/** The bar, once the body has read the form (the two share the item's store). */
async function bar(view: MsFormView, host = hostOf(view), half: MsFormState["half"] = "form") {
  const p = props(host, half);
  render(
    <>
      <Bar {...p} />
      <Body {...p} />
    </>,
  );
  await waitFor(() => expect(host.get).toHaveBeenCalled());
  return { host, p };
}

/** Council round 12 (the walk): the failed open's Retry handed back no promise, so it never spun. */
describe("a form that did not open", () => {
  it("keeps the failure with Retry spinning until the form answers", async () => {
    let answer!: () => void;
    const get = vi.fn().mockRejectedValueOnce(new Error("Forms did not answer")).mockImplementationOnce(() => new Promise((yes) => (answer = () => yes(BASE))));
    const host = hostOf(BASE, { get });
    render(<Body {...props(host)} />);
    const retry = (await screen.findByRole("button", { name: "Retry" })) as HTMLButtonElement;
    fireEvent.click(retry);
    // Still out after every waiting microtask has run.
    await act(async () => new Promise((settle) => setTimeout(settle, 10)));
    expect(retry.disabled).toBe(true);
    expect(retry.querySelector("[data-busy]")).not.toBeNull();
    expect(screen.getByText("Couldn't open this form")).toBeTruthy();
    await act(async () => answer());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  });
});

describe("the bar", () => {
  it("a draft offers Collect responses, his press", async () => {
    const { host } = await bar(BASE);
    const button = await screen.findByRole("button", { name: "Collect responses" });
    await act(async () => void fireEvent.click(button));
    expect(host.collect).toHaveBeenCalledOnce();
  });

  it("while collecting: the link, Copy link and Close form", async () => {
    const view = { ...BASE, state: "collecting" as const, link: LINK, unseen: 2 };
    const { host } = await bar(view);
    expect(await screen.findByRole("link", { name: LINK.replace("https://", "") })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Copy link" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Collect responses" })).toBeNull();
    // Council round 4, sitting E (Opus): where Copy link is worded, the QR press beside it takes the bar's ink too.
    expect(screen.getByRole("button", { name: "QR code" }).className).toContain("@max-[600px]/bar:text-foreground");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Close form" })));
    expect(host.close).toHaveBeenCalledWith(false);
  });

  it("closed: when, and Reopen", async () => {
    const view = { ...BASE, state: "closed" as const, link: LINK, closedAt: new Date(2026, 10, 24, 12, 0).getTime() };
    const { host } = await bar(view);
    expect((await screen.findByText(/^Closed /)).textContent).toContain("12:00");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Reopen" })));
    expect(host.close).toHaveBeenCalledWith(true);
  });
});

describe("Responses", () => {
  it("keeps a revealed form's answers unseen until local input", async () => {
    const target = new EventTarget();
    const listen = vi.spyOn(target, "addEventListener");
    beginRevealNavigation(target, "form")();
    const host = hostOf({ ...BASE, count: 2, unseen: 2 });
    try {
      await bar(BASE, host, "responses");
      await waitFor(() => expect(host.responses).toHaveBeenCalled());
      expect(host.seen).not.toHaveBeenCalled();
    } finally {
      const keydown = listen.mock.calls.find(([kind]) => kind === "keydown")?.[1] as EventListener;
      act(() => keydown({ isTrusted: true } as Event));
    }
    expect(host.seen).toHaveBeenCalledOnce();
  });

  it("draws the answers from work.msforms.responses, with the choice question's bars, and marks them seen", async () => {
    const view = { ...BASE, state: "collecting" as const, link: LINK, count: 3 };
    const { host } = await bar(view, hostOf(view), "responses");
    expect(await screen.findByText("Marcus Lee")).toBeTruthy();
    expect(host.responses).toHaveBeenCalled();
    expect(host.seen).toHaveBeenCalled();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Which night works?: Monday 1, Tuesday 2");
    expect(screen.getByText(/^3 responses/)).toBeTruthy();
  });

  it("is quiet about who hasn't answered where the answers carry no address", async () => {
    const view = { ...BASE, state: "collecting" as const, link: LINK, count: 3 };
    await bar(view, hostOf(view), "responses");
    await screen.findByText("Marcus Lee");
    expect(screen.queryByRole("button", { name: "Who hasn't answered" })).toBeNull();
  });

  it("says who on a pasted list hasn't answered, matched by address whatever its case, and copies their addresses", async () => {
    const withEmail: MsFormResponses = {
      ...RESPONSES,
      columns: [{ id: "email", label: "Email" }, ...RESPONSES.columns],
      rows: RESPONSES.rows.map((r, i) => [["ava@purdue.example", "marcus@purdue.example", "jordan@purdue.example"][i]!, ...r]),
    };
    const view = { ...BASE, state: "collecting" as const, link: LINK, count: 3 };
    await bar(view, hostOf(view, { responses: vi.fn(async () => withEmail) }), "responses");
    fireEvent.click(await screen.findByRole("button", { name: "Who hasn't answered" }));
    const check = await screen.findByRole("button", { name: "Check" });
    expect((check as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Paste addresses"), { target: { value: "Ava <AVA@purdue.example>, sam@purdue.example\nriley@purdue.example" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Check" })));
    expect(screen.getByText("2 of 3 haven't answered")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((r) => r.textContent).slice(-2)).toEqual(["sam@purdue.example", "riley@purdue.example"]);
    const wrote: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void wrote.push(t) } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy addresses" })));
    expect(wrote).toEqual(["sam@purdue.example, riley@purdue.example"]);
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("says as of when the read is old", async () => {
    const view = { ...BASE, state: "collecting" as const, link: LINK, count: 3 };
    await bar(view, hostOf(view, { responses: vi.fn(async () => ({ ...RESPONSES, stale: true, at: Date.now() - 3_600_000 })) }), "responses");
    expect((await screen.findByText(/^3 responses/)).textContent).toMatch(/as of /);
  });
});

describe("the sums", () => {
  it("finds the time column and the choice question by title, and counts its options", () => {
    expect(timeColumnOf(RESPONSES)).toBe(2);
    const chart = chartOf(BASE.questions, RESPONSES)!;
    expect(chart.column).toBe(1);
    expect(answerBarsOf(RESPONSES, chart)).toEqual([
      { label: "Monday", count: 1 },
      { label: "Tuesday", count: 2 },
    ]);
  });
});

/** The line that says where a write in Forms stands. */
const line = () => document.querySelector("[data-msform-applying]");

describe("an agent's waiting changes", () => {
  it("are stepped from the bar's stepper, said in words above the page, and Accept runs exactly that change", async () => {
    const view: MsFormView = {
      ...BASE,
      suggestions: [
        { id: "s1", change: { op: "add", question: { title: "When?", type: "date", required: true } }, words: 'Add a Date “When?”, required', reason: "Dana asked for a date", by: "agent:env:t1", at: 0 },
        { id: "s2", change: { op: "remove", at: 0 }, words: 'Remove “Which night works?”', by: "agent:env:t1", at: 0 },
      ],
    };
    const host = hostOf(view);
    const p = props(host);
    render(<Body {...p} />);
    expect(await screen.findByText('Add a Date “When?”, required')).toBeTruthy();
    expect(screen.getByText("Dana asked for a date")).toBeTruthy();
    const review = (p.shell.review as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).filter(Boolean).at(-1);
    expect(review).toMatchObject({ count: 2, index: 0 });
    await act(async () => void (await review.accept(0)));
    expect(host.review).toHaveBeenCalledWith(["s1"], []);
    await act(async () => void (await review.reject("all")));
    expect(host.review).toHaveBeenLastCalledWith([], ["s1", "s2"]);
  });

  it("Accept all takes every change in order, in the bar, and says one result: all of them, or how many before the stop", async () => {
    said.errors.length = 0;
    said.done.length = 0;
    const three = ["s1", "s2", "s3"].map((id, i) => ({ id, change: { op: "remove" as const, at: i }, words: `Change ${i + 1}`, by: "agent:env:t1" as const, at: 0 }));
    const view: MsFormView = { ...BASE, suggestions: three };
    const host = hostOf(view, { review: vi.fn(async () => ({ ...view, suggestions: [] })) });
    const p = props(host);
    render(<Body {...p} />);
    await screen.findByText("Change 1");
    const stepper = () => (p.shell.review as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).filter(Boolean).at(-1);
    expect(stepper()).toMatchObject({ allShown: true, count: 3 });
    await act(async () => void (await stepper().accept("all")));
    expect(host.review).toHaveBeenCalledWith(["s1", "s2", "s3"], []);
    expect(said.done).toEqual(["Accepted 3 changes"]);
    // a stop part way: the host kept the one it did not reach waiting, and the line says how many went in
    const left = { ...view, suggestions: [three[2]!] };
    const stopping = hostOf(view, { review: vi.fn(async () => Promise.reject(new Error("Did 2 of 3 changes; the next did not take."))), get: vi.fn<MsFormHost["get"]>().mockResolvedValueOnce(view).mockResolvedValue(left) });
    cleanup();
    const q = props(stopping);
    render(<Body {...q} />);
    await screen.findByText("Change 1");
    const again = (q.shell.review as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).filter(Boolean).at(-1);
    await act(async () => void (await again.accept("all")));
    expect(said.errors).toEqual(["Accepted 2 of 3 changes"]);
  });

  it("his mode is his switch on a form taking answers too", async () => {
    const view: MsFormView = { ...BASE, state: "collecting", mode: "suggests" };
    const host = hostOf(view);
    const p = props(host);
    render(<Body {...p} />);
    await waitFor(() => expect((p.shell.mode as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).filter(Boolean).at(-1)?.set).toBeTypeOf("function"));
    const mode = (p.shell.mode as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).filter(Boolean).at(-1);
    act(() => mode.set("writes"));
    expect(host.mode).toHaveBeenCalledWith("writes");
  });

  it("while they are written in Forms, the line above the page says where it stands, then gives way", async () => {
    let tell!: (s: Parameters<Parameters<MsFormHost["applying"]>[0]>[0]) => void;
    const view: MsFormView = { ...BASE, suggestions: [{ id: "s1", change: { op: "remove", at: 0 }, words: 'Remove “Which night works?”', by: "agent:env:t1", at: 0 }] };
    const host = hostOf(view, { applying: (on) => ((tell = on), () => undefined) });
    const p = props(host);
    render(<Body {...p} />);
    const stepper = () => (p.shell.review as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).filter(Boolean).at(-1);
    expect(await screen.findByText('Remove “Which night works?”')).toBeTruthy();
    expect(stepper().verdictsHeld).toBe(false);
    act(() => tell({ stage: "opening" }));
    expect(line()?.textContent).toBe("Opening the form in Forms…");
    // Council round 3, sitting E: Reject and Accept rest while the write runs, so no verdict goes on a list it changes.
    expect(stepper().verdictsHeld).toBe(true);
    act(() => tell({ stage: "changing", at: 2, of: 3 }));
    expect(line()?.textContent).toBe("Making change 2 of 3…");
    // the change's own words give way while it runs: one line, never two
    expect(screen.queryByText('Remove “Which night works?”')).toBeNull();
    act(() => tell(null));
    expect(line()).toBeNull();
    expect(screen.getByText('Remove “Which night works?”')).toBeTruthy();
    expect(stepper().verdictsHeld).toBe(false);
  });

  it("a thread's write under Agent writes says its stage too, with nothing waiting", async () => {
    let tell!: (s: Parameters<Parameters<MsFormHost["applying"]>[0]>[0]) => void;
    const host = hostOf(BASE, { applying: (on) => ((tell = on), () => undefined) });
    render(<Body {...props(host)} />);
    await waitFor(() => expect(host.get).toHaveBeenCalled());
    act(() => tell({ stage: "checking" }));
    await waitFor(() => expect(line()?.textContent).toBe("Checking Accept responses…"));
  });
});
