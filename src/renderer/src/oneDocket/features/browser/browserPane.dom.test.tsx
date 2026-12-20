// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserPage } from "@server/shared/browserPane";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { browserPanePort } from "../../../lib/browserPanePort";
import type { Session } from "../../../lib/session";
import { useState } from "react";
import { Bar } from "./Bar";
import { parseAddress } from "./address";
import { REFUSED_ADDRESS } from "./AddressField";
import { BrowserSeat } from "./BrowserSeat";
import { bindBrowserPane } from "./index";
import { browserStore } from "./store";

const page = (more: Partial<BrowserPage> = {}): BrowserPage => ({ id: "p1", threadId: "t1", url: "http://localhost:5173/checkout", title: "Checkout", port: 5173, state: "live", driver: "agent", ...more });

const bridge = () => ({
  bind: vi.fn(async () => {}),
  state: vi.fn(async () => ({ refusal: null, pages: [page()], servers: [5173, 6006] })),
  open: vi.fn(async () => ({ ok: true as const, pageId: "p2" })),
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
});

const noop = (): void => {};
const bar = (more: Partial<Parameters<typeof Bar>[0]> = {}) =>
  render(
    <TooltipProvider>
      <Bar page={page()} pages={[page()]} servers={[5173]} editing={false} onEdit={noop} onNavigate={noop} onOpen={noop} onPick={noop} onFold={noop} onClose={noop} onDriver={noop} {...more} />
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
    const onOpen = vi.fn();
    bar({ editing: true, servers: [5173, 6006], onOpen });
    const field = (await screen.findByRole("combobox", { name: "Address" })) as HTMLInputElement;
    expect(field.value).toBe("localhost:5173/checkout");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    expect(await screen.findByRole("listbox", { name: "This thread's servers" })).toBeTruthy();
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field.getAttribute("aria-activedescendant")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledWith(6006, "/", false);
  });

  it("says an address on no server of the thread opens nothing here", async () => {
    const onOpen = vi.fn();
    bar({ editing: true, servers: [5173], onOpen });
    const field = await screen.findByRole("combobox", { name: "Address" });
    fireEvent.change(field, { target: { value: "example.com" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText(REFUSED_ADDRESS)).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "localhost:5173/cart" } });
    expect(screen.queryByText(REFUSED_ADDRESS)).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledWith(5173, "/cart", false);
  });

  it("gives the keyboard back to the address on Escape", async () => {
    function Editing() {
      const [editing, setEditing] = useState(true);
      return <Bar page={page()} pages={[page()]} servers={[5173]} editing={editing} onEdit={setEditing} onNavigate={noop} onOpen={noop} onPick={noop} onFold={noop} onClose={noop} onDriver={noop} />;
    }
    render(
      <TooltipProvider>
        <Editing />
      </TooltipProvider>,
    );
    fireEvent.keyDown(await screen.findByRole("combobox", { name: "Address" }), { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "localhost:5173/checkout" }));
  });

  it("takes only an address on one of the thread's own servers", () => {
    expect(parseAddress("localhost:5173/checkout", [5173])).toEqual({ port: 5173, path: "/checkout" });
    expect(parseAddress("http://127.0.0.1:5173", [5173])).toEqual({ port: 5173, path: "/" });
    expect(parseAddress("/cart", [5173])).toEqual({ port: 5173, path: "/cart" });
    expect(parseAddress("/cart", [5173, 6006])).toBeNull();
    expect(parseAddress("localhost:9999", [5173])).toBeNull();
    expect(parseAddress("example.com", [5173])).toBeNull();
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
    const crashed = [page({ threadId: "t6", state: "failed", failure: "The page stopped. Open it again.", failedBy: "page" })];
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
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open again" })));
    expect(b.navigate).toHaveBeenCalledWith("p1", "reload");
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
  it("is empty until One Docket binds it, and empty again after", () => {
    expect(browserPanePort.Seat).toBeNull();
    expect(bindBrowserPane()).toBeTypeOf("function");
    expect(browserPanePort.Seat).toBeNull();
    window.tcBrowser = bridge() as never;
    const b = window.tcBrowser as unknown as ReturnType<typeof bridge>;
    const release = bindBrowserPane();
    // main offers no page and no tool until a One Docket window says its pane is here
    expect(b.bind).toHaveBeenCalledTimes(1);
    expect(browserPanePort.Seat).toBe(BrowserSeat);
    expect(browserPanePort.openPort?.("t1", 5173)).toBe(true);
    release();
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
});
