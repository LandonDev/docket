// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserNotice, BrowserPage } from "@server/shared/browserPane";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { browserPanePort } from "../../../lib/browserPanePort";
import type { Session } from "../../../lib/session";
import { useState } from "react";
import { Bar } from "./Bar";
import { BrowserSeat, noticeToast } from "./BrowserSeat";
import { bindBrowserPane } from "./index";
import { browserStore } from "./store";

// the toasts his pages raise, caught where sonner would draw them
const toasts = vi.hoisted(() => ({ said: [] as { text: string; options?: { action?: { label: string; onClick: () => void }; description?: string } }[] }));
vi.mock("sonner", () => ({ toast: (text: string, options?: never) => void toasts.said.push({ text, options }), Toaster: () => null }));

const page = (more: Partial<BrowserPage> = {}): BrowserPage => ({ id: "p1", threadId: "t1", url: "http://localhost:5173/checkout", title: "Checkout", port: 5173, state: "live", driver: "agent", ...more });

const bridge = () => ({
  bind: vi.fn(async () => {}),
  state: vi.fn(async () => ({ refusal: null, pages: [page()], servers: [5173, 6006] })),
  open: vi.fn(async () => ({ ok: true as const, pageId: "p2" })),
  go: vi.fn(async () => ({ ok: true as const, pageId: "p1" })),
  reveal: vi.fn(async () => {}),
  external: vi.fn(async () => {}),
  onNotice: vi.fn((_cb: (pageId: string, notice: BrowserNotice) => void) => () => {}),
  show: vi.fn(async () => {}),
  hide: vi.fn(async () => {}),
  freeze: vi.fn(async () => null),
  navigate: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  take: vi.fn(async () => {}),
  handBack: vi.fn(async () => {}),
  scheme: vi.fn(async () => {}),
  onPages: vi.fn(() => () => {}),
  onOpened: vi.fn(() => () => {}),
  onFocus: vi.fn(() => () => {}),
  onKey: vi.fn(() => () => {}),
  signInAsks: vi.fn(async () => []),
  answerSignIn: vi.fn(async () => null),
  onSignInAsks: vi.fn(() => () => {}),
});

const noop = (): void => {};
const bar = (more: Partial<Parameters<typeof Bar>[0]> = {}) =>
  render(
    <TooltipProvider>
      <Bar page={page()} pages={[page()]} servers={[5173]} editing={false} onEdit={noop} onNavigate={noop} onGo={async () => null} onReveal={noop} onPick={noop} onFold={noop} onClose={noop} onDriver={noop} {...more} />
    </TooltipProvider>,
  );

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  } as never;
});
afterEach(() => {
  cleanup();
  delete (window as { tcBrowser?: unknown }).tcBrowser;
});

describe("the browser pane's bar", () => {
  it("names the page by its host and path, and its one verb by who drives", () => {
    bar();
    // the address is the button's name: a reader hears the page, not the word "Address"
    expect(screen.getByRole("button", { name: "localhost:5173/checkout" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
    cleanup();
    bar({ page: page({ driver: "owner" }) });
    expect(screen.getByRole("button", { name: "Hand back" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
  });

  it("offers Stop and draws the load line while the page loads", () => {
    const { container } = bar({ page: page({ state: "loading" }) });
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(container.querySelector(".t-load-line")).toBeTruthy();
  });

  it("shows the page count only with several pages", () => {
    bar();
    expect(screen.queryByRole("button", { name: "Pages" })).toBeNull();
    cleanup();
    bar({ pages: [page(), page({ id: "p2", title: "Coupons" })] });
    expect(screen.getByRole("button", { name: "Pages" }).textContent).toBe("2");
  });

  it("names a loopback server localhost wherever it is drawn", () => {
    bar({ page: page({ url: "http://127.0.0.1:9391/slow" }) });
    expect(screen.getByRole("button", { name: "localhost:9391/slow" })).toBeTruthy();
  });

  it("lights Back only when the page has somewhere to go back to", () => {
    bar();
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    bar({ page: page({ canGoBack: true }) });
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens the field holding the page's address, all selected, over the thread's servers, and Return opens the one picked", async () => {
    const onGo = vi.fn(async () => null);
    bar({ editing: true, servers: [5173, 6006], onGo });
    const field = (await screen.findByRole("combobox", { name: "Address" })) as HTMLInputElement;
    expect(field.value).toBe("localhost:5173/checkout");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    expect(await screen.findByRole("listbox", { name: "This thread's servers" })).toBeTruthy();
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field.getAttribute("aria-activedescendant")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onGo).toHaveBeenCalledWith("localhost:6006", false);
  });

  it("keeps his text when an address does not open, and says why in the list's one row", async () => {
    const WHY = "Pages can't reach this computer or your network";
    const onGo = vi.fn(async (text: string) => (text === "localhost:9999" ? WHY : null));
    bar({ editing: true, servers: [5173], onGo });
    const field = (await screen.findByRole("combobox", { name: "Address" })) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "localhost:9999" } });
    await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
    expect(await screen.findByText(WHY)).toBeTruthy();
    expect(field.value).toBe("localhost:9999");
    fireEvent.change(field, { target: { value: "vite proxy config" } });
    expect(screen.queryByText(WHY)).toBeNull();
    await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
    expect(onGo).toHaveBeenLastCalledWith("vite proxy config", false);
  });

  it("gives the keyboard back to the address on Escape", async () => {
    function Editing() {
      const [editing, setEditing] = useState(true);
      return <Bar page={page()} pages={[page()]} servers={[5173]} editing={editing} onEdit={setEditing} onNavigate={noop} onGo={async () => null} onReveal={noop} onPick={noop} onFold={noop} onClose={noop} onDriver={noop} />;
    }
    render(
      <TooltipProvider>
        <Editing />
      </TooltipProvider>,
    );
    fireEvent.keyDown(await screen.findByRole("combobox", { name: "Address" }), { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "localhost:5173/checkout" }));
  });

  it("shows a search as his words, the search glyph before them, and opens the field on the words, all selected", async () => {
    const searched = page({ url: "https://duckduckgo.com/?q=vite%20proxy%20config&ia=web", port: null, title: "vite proxy config at DuckDuckGo" });
    const { container } = bar({ page: searched });
    expect(screen.getByRole("button", { name: "vite proxy config" })).toBeTruthy();
    // the search glyph in the globe's place
    expect(container.querySelector("[data-browser-search]")).toBeTruthy();
    cleanup();
    bar({ page: searched, editing: true });
    const field = (await screen.findByRole("combobox", { name: "Address" })) as HTMLInputElement;
    expect(field.value).toBe("vite proxy config");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
  });

  it("draws a path decoded, as a person reads it", () => {
    bar({ page: page({ url: "https://example.com/caf%C3%A9/men%C3%BC?q=%C3%BC", port: null }) });
    expect(screen.getByRole("button", { name: "example.com/café/menü?q=ü" })).toBeTruthy();
  });

  it("marks a web page over plain http with the open lock, Not secure, and nothing for https or a dev server", () => {
    const { container } = bar({ page: page({ url: "http://example.com/form", port: null }) });
    const lock = container.querySelector("[data-browser-insecure]");
    expect(lock?.getAttribute("aria-label")).toBe("Not secure");
    expect(lock?.getAttribute("class")).toMatch(/text-warning/);
    cleanup();
    const safe = bar({ page: page({ url: "https://example.com/form", port: null }) });
    expect(safe.container.querySelector("[data-browser-insecure]")).toBeNull();
    cleanup();
    const dev = bar();
    expect(dev.container.querySelector("[data-browser-insecure]")).toBeNull();
  });

  it("says what the thread asked of him under the bar, and makes Take over the press it waits on", () => {
    const { container } = bar({ page: page({ needs: "Sign in to continue" }) });
    expect(container.querySelector("[data-slot=browser-needs]")).toBeNull();
    cleanup();
    window.tcBrowser = bridge() as never;
    const asked = [page({ threadId: "t7", needs: "Sign in to continue" })];
    browserStore.setPages("t7", asked);
    browserStore.seat("t7", { open: true, float: false, page: "p1" });
    render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t7" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    expect(document.querySelector("[data-slot=browser-needs]")?.textContent).toBe("The thread asks:Sign in to continue");
  });
});

describe("the seat beside a thread", () => {
  const session = { id: "t1" } as Session;

  it("draws only the thread until it has a page open here", async () => {
    window.tcBrowser = bridge() as never;
    render(<BrowserSeat session={session}>thread</BrowserSeat>);
    expect(screen.getByText("thread")).toBeTruthy();
    expect(document.querySelector("[data-slot=browser-bar]")).toBeNull();
  });

  it("seats the page beside the thread, and a failed page is the kit's empty state with Try again", async () => {
    const b = bridge();
    window.tcBrowser = b as never;
    browserStore.setPages("t2", [page({ threadId: "t2", state: "failed" })]);
    browserStore.seat("t2", { open: true, float: false, page: "p1" });
    b.state.mockResolvedValueOnce({ refusal: null, pages: [page({ threadId: "t2", state: "failed" })], servers: [5173] });
    render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t2" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    expect(document.querySelector("[data-slot=browser-bar]")).toBeTruthy();
    expect(screen.getByText("Can't reach localhost:5173")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    expect(b.navigate).toHaveBeenCalledWith("p1", "reload");
  });

  describe("a pane that is parked, not unmounted", () => {
    // Main's view is drawn above the whole window: it must be out of sight whenever its pane is.
    const box = { left: 10, top: 20, width: 300, height: 200, right: 310, bottom: 220, x: 10, y: 20, toJSON: () => ({}) } as DOMRect;
    const seat = (threadId: string, parked: boolean) => {
      const b = bridge();
      window.tcBrowser = b as never;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box);
      browserStore.setPages(threadId, [page({ threadId })]);
      browserStore.seat(threadId, { open: true, float: false, page: "p1" });
      b.state.mockResolvedValueOnce({ refusal: null, pages: [page({ threadId })], servers: [5173] });
      render(
        <div data-testid="tab" data-parked={parked || undefined}>
          <TooltipProvider>
            <BrowserSeat session={{ id: threadId } as Session}>thread</BrowserSeat>
          </TooltipProvider>
        </div>,
      );
      return b;
    };
    const park = (on: boolean) =>
      act(async () => {
        if (on) screen.getByTestId("tab").setAttribute("data-parked", "true");
        else screen.getByTestId("tab").removeAttribute("data-parked");
        await Promise.resolve();
      });
    afterEach(() => vi.restoreAllMocks());

    it("takes the page's view out of sight when another tab comes in front, and brings it back with its own", async () => {
      const b = seat("t5", false);
      expect(b.show).toHaveBeenCalledWith("p1", { x: 10, y: 20, width: 300, height: 200 });
      expect(b.hide).not.toHaveBeenCalled();
      b.show.mockClear();
      await park(true);
      expect(b.hide).toHaveBeenCalledWith("p1");
      // nothing places it again while it is parked: not a resize of the window, not a render
      act(() => void window.dispatchEvent(new Event("resize")));
      expect(b.show).not.toHaveBeenCalled();
      await park(false);
      expect(b.show).toHaveBeenCalledWith("p1", { x: 10, y: 20, width: 300, height: 200 });
    });

    it("shows nothing for a pane that mounts parked: its thread opened a page while another tab was in front", async () => {
      const b = seat("t6", true);
      expect(b.show).not.toHaveBeenCalled();
      expect(b.hide).toHaveBeenCalledWith("p1");
      await park(false);
      expect(b.show).toHaveBeenCalledWith("p1", { x: 10, y: 20, width: 300, height: 200 });
    });
  });

  it("keeps the thread's own box mounted when a page opens beside it, and clips nothing while none is open", async () => {
    window.tcBrowser = bridge() as never;
    browserStore.setPages("t4", []);
    browserStore.seat("t4", { open: false, float: false, page: null });
    const { container } = render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t4" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    const box = container.querySelector("[data-browser-thread]")!;
    expect(box.className).not.toMatch(/overflow|relative|absolute/);
    await act(async () => {
      browserStore.setPages("t4", [page({ threadId: "t4" })]);
      browserStore.seat("t4", { open: true, page: "p1" });
    });
    expect(container.querySelector("[data-slot=browser-bar]")).toBeTruthy();
    expect(container.querySelector("[data-browser-thread]")).toBe(box);
    expect(screen.getByRole("separator", { name: "Resize" })).toBeTruthy();
  });

  it("offers Thread in the bar only where the row holds the page alone", () => {
    bar();
    expect(screen.queryByRole("button", { name: "Thread" })).toBeNull();
    cleanup();
    const onFold = vi.fn();
    bar({ narrow: true, onFold });
    fireEvent.click(screen.getByRole("button", { name: "Thread" }));
    expect(onFold).toHaveBeenCalled();
  });

  it("wears the focus ring only while he drives the page and it holds the keyboard", async () => {
    const b = bridge();
    const mine = [page({ threadId: "t5", id: "p9", driver: "owner" })];
    b.state.mockResolvedValue({ refusal: null, pages: mine, servers: [5173] });
    window.tcBrowser = b as never;
    browserStore.setPages("t5", mine);
    browserStore.seat("t5", { open: true, float: false, page: "p9" });
    const { container } = render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t5" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    expect(container.querySelector("[data-browser-held]")).toBeNull();
    await act(async () => browserStore.focus("p9", true));
    expect(container.querySelector("[data-browser-held]")).toBeTruthy();
    await act(async () => browserStore.focus("p9", false));
    expect(container.querySelector("[data-browser-held]")).toBeNull();
  });

  it("says a page that stopped stopped, not that its server did, and Open again brings it back", async () => {
    const b = bridge();
    const crashed = [page({ threadId: "t6", state: "failed", failure: "The page stopped. Open it again.", failureKind: "crashed" })];
    b.state.mockResolvedValue({ refusal: null, pages: crashed, servers: [5173] });
    window.tcBrowser = b as never;
    browserStore.setPages("t6", crashed);
    browserStore.seat("t6", { open: true, float: false, page: "p1" });
    render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t6" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    expect(screen.getByText("This page stopped")).toBeTruthy();
    expect(screen.queryByText(/Can't reach/)).toBeNull();
    // one line is enough: no second line under it
    expect(screen.queryByText(/Open it again/)).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open again" })));
    expect(b.navigate).toHaveBeenCalledWith("p1", "reload");
  });

  it("names a missing site as that, and offers his own browser for a page that does not open here", async () => {
    const b = bridge();
    window.tcBrowser = b as never;
    const missing = [page({ threadId: "t8", url: "https://no-such-site.example/", port: null, state: "failed", failureKind: "name" })];
    // main's answer is what the store holds
    b.state.mockImplementation(async () => ({ refusal: null, pages: browserStore.get().pages["t8"] ?? [], servers: [] }));
    browserStore.setPages("t8", missing);
    browserStore.seat("t8", { open: true, float: false, page: "p1" });
    render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t8" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    expect(screen.getByText("No site at no-such-site.example")).toBeTruthy();
    expect(screen.getByText("Check the address.")).toBeTruthy();
    // main's first read lands before the page changes
    await act(async () => {});
    await act(async () => browserStore.setPages("t8", [page({ threadId: "t8", url: "http://10.0.0.5/", port: null, state: "failed", failureKind: "refused" })]));
    expect(screen.getByText("10.0.0.5 doesn't open here")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open in your browser" })));
    expect(b.external).toHaveBeenCalledWith("p1");
  });

  it("tells him, one toast each, what a page he holds did: its dialog and answer, a file landed or refused; never while the thread drives", async () => {
    const b = bridge();
    window.tcBrowser = b as never;
    toasts.said.length = 0;
    browserStore.setPages("t9", [page({ threadId: "t9", id: "p9", driver: "owner" }), page({ threadId: "t9", id: "p10", driver: "agent" })]);
    await act(async () => {
      noticeToast("p9", { kind: "dialog", message: "Leave without saving?", answer: "Cancel" });
      noticeToast("p9", { kind: "download", name: "report.csv", state: "saved", path: "/tmp/t9/downloads/report.csv" });
      noticeToast("p9", { kind: "download", name: "big.iso", state: "refused", why: "larger than 200.0 MB" });
      // the agent's page: the thread hears it, not him
      noticeToast("p10", { kind: "dialog", message: "Sure?", answer: "Cancel" });
      noticeToast("p10", { kind: "download", name: "x.csv", state: "saved", path: "/tmp/x.csv" });
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(toasts.said.map((t) => t.text)).toEqual(["The page asked: “Leave without saving?”, answered Cancel", "Saved report.csv", "big.iso wasn't saved"]);
    expect(toasts.said[2]!.options?.description).toBe("larger than 200.0 MB");
    expect(toasts.said[1]!.options?.action?.label).toBe("Show in folder");
    toasts.said[1]!.options!.action!.onClick();
    expect(b.reveal).toHaveBeenCalledWith("p9", "/tmp/t9/downloads/report.csv");
  });

  it("folds to the float with its verb and grows back", async () => {
    window.tcBrowser = bridge() as never;
    browserStore.setPages("t3", [page({ threadId: "t3" })]);
    browserStore.seat("t3", { open: true, float: true, page: "p1" });
    render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t3" } as Session}>thread</BrowserSeat>
      </TooltipProvider>,
    );
    expect(document.querySelector("[data-slot=browser-float]")).toBeTruthy();
    expect(document.querySelector("[data-slot=browser-bar]")).toBeNull();
    // no still yet: a bone where the picture comes
    expect(document.querySelector("[data-slot=browser-float] [data-bone]")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Beside the thread" })));
    expect(browserStore.seatOf("t3").float).toBe(false);
  });
});

describe("the port", () => {
  it("binds IPC before the seat loads, handles Open and notices, and clears the port on release", async () => {
    expect(browserPanePort.Seat).toBeNull();
    expect(bindBrowserPane()).toBeTypeOf("function");
    expect(browserPanePort.Seat).toBeNull();
    window.tcBrowser = bridge() as never;
    const b = window.tcBrowser as unknown as ReturnType<typeof bridge>;
    const release = bindBrowserPane();
    // main offers no page and no tool until a One Docket window says its pane is here
    expect(b.bind).toHaveBeenCalledTimes(1);
    try {
      expect(b.onPages).toHaveBeenCalledOnce();
      expect(b.onNotice).toHaveBeenCalledOnce();
      browserStore.setPages("owner", [page({ id: "owned", threadId: "owner", driver: "owner" })]);
      b.onNotice.mock.calls[0]![0]("owned", { kind: "dialog", message: "Close?", answer: "Cancel" });
      expect(browserPanePort.openPort?.("t1", 5173)).toBe(true);
      await vi.waitFor(() => expect(b.open).toHaveBeenCalledWith("t1", 5173, "/"));
      await vi.waitFor(() => expect(toasts.said.some(t => t.text.includes("Close?"))).toBe(true));
      const Seat = browserPanePort.Seat!;
      // SeatShell renders the thread synchronously without waiting on the lazy browserPane chunk,
      // and keeps the thread subtree mounted (zero remount) when a browser page later opens beside it.
      let mounts = 0;
      function ThreadProbe() {
        useState(() => ++mounts);
        return <div>thread</div>;
      }
      render(<Seat session={{ id: "cold" } as Session}><ThreadProbe /></Seat>);
      expect(screen.getByText("thread").closest("[data-browser-thread]")).toBeTruthy();
      expect(mounts).toBe(1);
      act(() => {
        browserStore.setPages("cold", [page({ id: "p-cold", threadId: "cold" })]);
        browserStore.seat("cold", { open: true, float: false, page: "p-cold" });
      });
      await vi.waitFor(() => expect(document.querySelector("[data-board]")).toBeTruthy());
      expect(mounts).toBe(1);

      // SeatShell skips synchronous layout measurement when no browser page is open on the thread.
      const idleRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
      try {
        render(<Seat session={{ id: "no-page-layout" } as Session}><div>plain-thread</div></Seat>);
        expect(idleRectSpy).not.toHaveBeenCalled();
      } finally {
        idleRectSpy.mockRestore();
      }

      // Opening a page in a narrow row measures width synchronously before first paint (no wrong-width frame).
      const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 400));
      try {
        browserStore.setPages("narrow-cold", [page({ id: "p-narrow", threadId: "narrow-cold" })]);
        browserStore.seat("narrow-cold", { open: true, float: false, page: "p-narrow" });
        const { container } = render(
          <TooltipProvider>
            <Seat session={{ id: "narrow-cold" } as Session}><div>narrow-thread</div></Seat>
          </TooltipProvider>,
        );
        expect(container.querySelector("[data-browser-thread]")?.hasAttribute("inert")).toBe(true);
      } finally {
        rectSpy.mockRestore();
      }
    } finally { release(); }
    expect(browserPanePort.Seat).toBeNull();
    expect(browserPanePort.openPort).toBeNull();
  });

  it("leaves a port's Open to the system browser where pages cannot open", async () => {
    const b = bridge();
    b.state.mockResolvedValue({ refusal: "refused: this instance has a DevTools port open", pages: [], servers: [] });
    window.tcBrowser = b as never;
    const release = bindBrowserPane();
    await act(async () => {});
    expect(browserPanePort.openPort?.("t1", 5173)).toBe(false);
    expect(b.open).not.toHaveBeenCalled();
    release();
    browserStore.setServers("none", [], null);
  });

  it("retries Take over once on a transient error and shows one plain reason inline on refusal", async () => {
    const b = bridge();
    let calls = 0;
    b.take.mockImplementation(async () => {
      calls++;
      if (calls === 1) throw new Error("IPC channel busy");
    });
    window.tcBrowser = b as never;
    const p = page({ id: "p1", threadId: "t1", driver: "agent" });
    browserStore.setPages("t1", [p]);
    browserStore.seat("t1", { open: true, float: false, page: "p1" });
    render(
      <BrowserSeat session={{ id: "t1" } as never}>
        <div>thread</div>
      </BrowserSeat>,
    );
    const btn = screen.getByRole("button", { name: "Take over" }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.disabled).toBe(true);
    await vi.waitFor(() => expect(calls).toBe(2));
    await vi.waitFor(() => expect(btn.disabled).toBe(false));
    expect(document.querySelector("[data-slot=browser-driver-error]")).toBeNull();

    // Policy refusal does not retry and surfaces plainly inline under the bar
    calls = 0;
    b.take.mockImplementation(async () => {
      calls++;
      throw new Error("Another window holds this page.");
    });
    fireEvent.click(btn);
    await vi.waitFor(() => expect(document.querySelector("[data-slot=browser-driver-error]")?.textContent).toBe("Couldn't take over:Another window holds this page"));
    expect(document.querySelector("[data-slot=browser-driver-error] [title]")).toBeNull();
    expect(calls).toBe(1);
    expect(btn.disabled).toBe(false);

    // A local page timeout uses plain wording without retrying past the deadline.
    calls = 0;
    b.take.mockImplementation(async () => {
      calls++;
      throw new Error("timed out");
    });
    fireEvent.click(btn);
    await vi.waitFor(() => expect(document.querySelector("[data-slot=browser-driver-error]")?.textContent).toBe("Couldn't take over:The page did not answer. Try again"));
    expect(calls).toBe(1);

    // An arriving SignInAsk is never hidden by a lingering Take over failure strip, and Dismiss clears the strip.
    act(() => {
      browserStore.setAsks([{ id: "ask-1", pageId: "p1", site: "https://example.com", item: "Work", username: "user@example.com" } as never]);
    });
    expect(document.querySelector("[data-slot=browser-driver-error]")).not.toBeNull();
    expect(document.querySelector("[data-slot=browser-sign-in]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(document.querySelector("[data-slot=browser-driver-error]")).toBeNull();
    act(() => {
      browserStore.setAsks([]);
    });
  });
});
