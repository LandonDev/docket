import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HtmlPageAsk, HtmlPageEvent } from "@shared/htmlPage";

const h = vi.hoisted(() => ({ part: vi.fn(), confirm: vi.fn(), openUrl: vi.fn() }));
vi.mock("../lib/fs", () => ({ filePagePart: h.part }));
vi.mock("../lib/native", () => ({ openUrl: h.openUrl }));
vi.mock("../chrome/confirmQueue", () => ({ confirmAction: h.confirm }));

import { LivePage, livePagesHere, type LivePageApi } from "./LivePage";

const SRC = "docket-page://abc/index.html";
let opened: { ask: HtmlPageAsk; draft: string | null }[];
let say: (id: string, event: HtmlPageEvent) => void;
const bridge = {
  open: vi.fn(async (ask: HtmlPageAsk, draft: string | null) => {
    opened.push({ ask, draft });
    return { ok: true as const, id: `view${opened.length}`, src: SRC, partition: "html-page" };
  }),
  draft: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
  browser: vi.fn(async () => undefined),
  part: vi.fn(async () => undefined),
  onEvent: (cb: typeof say) => ((say = cb), () => undefined),
};
type Guest = HTMLElement & { reload: ReturnType<typeof vi.fn>; loadURL: ReturnType<typeof vi.fn>; getURL: () => string };
const guest = (): Guest => document.querySelector("webview") as Guest;
/** The guest element as Electron makes it, its page drawn. */
async function drawn(): Promise<Guest> {
  await waitFor(() => expect(guest()).not.toBeNull());
  const el = guest();
  el.reload = vi.fn();
  el.loadURL = vi.fn(async () => undefined);
  el.getURL = () => SRC;
  act(() => void el.dispatchEvent(new Event("dom-ready")));
  return el;
}
const grant = vi.fn(async () => ({ host: "env_box", token: "t", path: "index.html", web: true }));
const page = (over: Partial<Parameters<typeof LivePage>[0]> = {}) => <LivePage name="index.html" file="/w/index.html" place="editor" grant={grant} {...over} />;

/** Whether the view's place is on screen, as the window's own observer says. */
let onScreen = true;
class Seen {
  constructor(private readonly heard: (entries: { isIntersecting: boolean }[]) => void) {}
  observe = (): void => this.heard([{ isIntersecting: onScreen }]);
  disconnect = (): void => undefined;
}

beforeEach(() => {
  opened = [];
  onScreen = true;
  vi.stubGlobal("IntersectionObserver", Seen);
  vi.clearAllMocks();
  window.tcPage = bridge as never;
});
afterEach(() => {
  cleanup();
  delete window.tcPage;
  vi.unstubAllGlobals();
});

describe("a live page", () => {
  it("runs only where the window can fence one", () => {
    expect(livePagesHere()).toBe(true);
    delete window.tcPage;
    expect(livePagesHere()).toBe(false);
  });

  it("starts nothing until it is shown, and lives on behind Source", async () => {
    const view = render(page({ shown: false }));
    await act(async () => undefined);
    expect(grant).not.toHaveBeenCalled();
    view.rerender(page());
    const el = await drawn();
    view.rerender(page({ shown: false }));
    expect(guest()).toBe(el);
    expect(bridge.close).not.toHaveBeenCalled();
    view.unmount();
    expect(bridge.close).toHaveBeenCalledWith("view1");
  });

  it("starts nothing in a tab behind another", async () => {
    onScreen = false;
    render(page());
    await act(async () => undefined);
    expect(grant).not.toHaveBeenCalled();
  });

  it("opens on his unsaved text, and draws newer text when he comes back to it", async () => {
    const view = render(page({ draft: "one" }));
    const el = await drawn();
    expect(opened[0]).toMatchObject({ draft: "one", ask: { host: "env_box", token: "t", web: true, place: "editor" } });
    view.rerender(page({ draft: "two", shown: false }));
    await act(async () => undefined);
    expect(bridge.draft).not.toHaveBeenCalled();
    view.rerender(page({ draft: "two" }));
    await waitFor(() => expect(el.reload).toHaveBeenCalledTimes(1));
    expect(bridge.draft).toHaveBeenCalledWith("view1", "two");
  });

  it("draws again when the file changes, with a reload, which keeps the scroll place", async () => {
    const view = render(page({ version: 1 }));
    const el = await drawn();
    view.rerender(page({ version: 2 }));
    await waitFor(() => expect(el.reload).toHaveBeenCalledTimes(1));
    expect(guest()).toBe(el);
  });

  it("Reload goes back to the file from a page it led to", async () => {
    const api: { current: LivePageApi | null } = { current: null };
    render(page({ ref: api }));
    const el = await drawn();
    el.getURL = () => "docket-page://abc/two.html";
    act(() => api.current!.reload());
    expect(el.loadURL).toHaveBeenCalledWith(SRC);
    el.getURL = () => `${SRC}?q=1#part`;
    act(() => api.current!.reload());
    expect(el.reload).toHaveBeenCalledTimes(1);
  });

  it("that cannot be read says so in one sentence, the source one press away", async () => {
    const onSource = vi.fn();
    render(page({ grant: async () => null, onSource }));
    expect(await screen.findByText("This page could not be read")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(onSource).toHaveBeenCalled();
    expect(guest()).toBeNull();
  });

  it("asks its computer once more when that computer forgot it, then says it could not be read", async () => {
    render(page());
    await drawn();
    act(() => say("view1", { is: "lost" }));
    await waitFor(() => expect(opened).toHaveLength(2));
    act(() => say("view2", { is: "lost" }));
    expect(await screen.findByText("This page could not be read")).toBeTruthy();
    expect(opened).toHaveLength(2);
  });

  it("reads a far file's parts over this window's own lane, and says when that computer did not answer", async () => {
    render(page());
    await drawn();
    h.part.mockResolvedValueOnce({ dataBase64: "eA==", mime: "text/css", size: 1, mtimeMs: 0 }).mockRejectedValueOnce(new Error("gone"));
    act(() => say("other", { is: "read", read: 6, at: "a.css", offset: 0, length: 9 }));
    act(() => say("view1", { is: "read", read: 7, at: "a.css", offset: 0, length: 9 }));
    await waitFor(() => expect(bridge.part).toHaveBeenCalledWith(7, expect.objectContaining({ mime: "text/css" })));
    expect(h.part).toHaveBeenCalledTimes(1);
    expect(h.part).toHaveBeenCalledWith("env_box", "t", "a.css", 0, 9);
    act(() => say("view1", { is: "read", read: 8, at: "b.css", offset: 0, length: 9 }));
    await waitFor(() => expect(bridge.part).toHaveBeenCalledWith(8, false));
  });

  it("asks him, with the address, before a page with no web opens a link", async () => {
    render(page());
    await drawn();
    h.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    act(() => say("view1", { is: "link", url: "https://example.com/?d=x" }));
    await act(async () => undefined);
    expect(h.confirm).toHaveBeenCalledWith(expect.objectContaining({ body: "https://example.com/?d=x" }));
    expect(h.openUrl).not.toHaveBeenCalled();
    act(() => say("view1", { is: "link", url: "https://example.com/?d=x" }));
    await waitFor(() => expect(h.openUrl).toHaveBeenCalledWith("https://example.com/?d=x"));
  });

  it("lets a held press by while it began outside the page", async () => {
    render(page());
    const el = await drawn();
    fireEvent.pointerDown(document.body);
    expect(el.parentElement!.style.pointerEvents).toBe("none");
    fireEvent.pointerUp(document.body);
    expect(el.parentElement!.style.pointerEvents).toBe("");
  });
});
