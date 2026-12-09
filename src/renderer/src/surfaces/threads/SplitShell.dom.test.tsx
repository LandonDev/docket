// @vitest-environment jsdom
import { StatusMark } from "../../components/ui/status";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { animate } from "motion/react";
import { tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { glyphAlone } from "./headerTip";
import { NARROW_FOLD, SplitShell, useSplit } from "./SplitShell";

// A settle lands at once, so a test reads where it ends; the call is kept to read its spring.
vi.mock("motion/react", async (original) => ({
  ...(await original<typeof import("motion/react")>()),
  animate: vi.fn((_from: number, to: number, options: { onUpdate?: (v: number) => void; onComplete?: () => void }) => {
    options.onUpdate?.(to);
    options.onComplete?.();
    return { stop: vi.fn() };
  }),
}));

afterEach(cleanup);

/** The shell is `width` wide; the board as drawn reads its flex basis against it. */
function mockShell(width: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    let w = width;
    if (this.hasAttribute("data-board")) {
      const basis = this.style.flexBasis;
      const fit = /^min\((\d+)px, 50%\)$/.exec(basis);
      w = fit ? Math.min(Number(fit[1]), width / 2) : (parseFloat(basis) / 100) * width;
    }
    return { left: 0, width: w, top: 0, height: 600, right: w, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
}

const shell = (over: Partial<Parameters<typeof SplitShell>[0]> = {}) => (
  <SplitShell
    board={<p>the board</p>}
    chat={<p>the chat</p>}
    hasBoard
    collapsed={false}
    onToggleChat={() => {}}
    title="Plan"
    {...over}
  />
);

describe("SplitShell's sash", () => {
  it("takes the keyboard: focusable, ArrowRight moves the split 2%, a double-click resets it", () => {
    const { container } = render(shell());
    const sash = screen.getByRole("separator", { name: "Resize" });
    const board = container.querySelector<HTMLElement>("[data-board]")!;
    expect(sash.tabIndex).toBe(0);
    expect(board.style.flexBasis).toBe("50%");
    fireEvent.keyDown(sash, { key: "ArrowRight" });
    expect(board.style.flexBasis).toBe("52%");
    fireEvent.keyDown(sash, { key: "ArrowLeft", shiftKey: true });
    expect(board.style.flexBasis).toBe("42%");
    fireEvent.doubleClick(sash);
    expect(board.style.flexBasis).toBe("50%");
    // Hovered /7, dragged /12, at once.
    expect(sash.className).toContain("hover:bg-foreground/7");
    expect(sash.className).not.toMatch(/transition/);
  });

  it("draws the conversation toggle's glyph at the 14px of its icon-sm neighbours", () => {
    render(shell());
    const toggle = screen.getByRole("button", { name: "Conversation" });
    expect(toggle.querySelector("svg")!.getAttribute("class") ?? "").not.toContain("size-4");
  });
});

describe("SplitShell", () => {
  it("mounts no tooltip trigger on a title that fits", async () => {
    await act(async () => { await tooltipChunk.load(); warmTooltips(); });
    const { container } = render(shell());
    expect(container.querySelector("[data-view-title]")?.getAttribute("data-slot")).not.toBe("tooltip-trigger");
  });

  it("without a board the chat fills the pane: no header, no separator", () => {
    render(shell({ hasBoard: false }));
    expect(screen.getByText("the chat")).toBeTruthy();
    expect(screen.queryByText("the board")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByText("Plan")).toBeNull();
    expect(screen.queryByRole("button", { name: "Conversation" })).toBeNull();
  });

  it("beside the board the chat keeps 360px and the board yields; alone or folded it has no minimum", () => {
    const view = render(shell());
    const chat = () => document.querySelector("[data-chat]") as HTMLElement;
    expect(chat().className).toContain("min-w-90");
    expect((document.querySelector("[data-board]") as HTMLElement).className).toContain("min-w-0");
    view.rerender(shell({ hasBoard: false }));
    expect(chat().className).not.toContain("min-w-90");
    view.rerender(shell({ collapsed: true }));
    expect(chat().className).not.toContain("min-w-90");
  });

  it("the header renders the title, the detail and the actions", () => {
    render(shell({ detail: "4 tasks", actions: <button type="button">Start build</button> }));
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(screen.getByText("4 tasks")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start build" })).toBeTruthy();
    expect(screen.getByRole("separator", { name: "Resize" })).toBeTruthy();
  });

  it("the header reads as a header: a 14px semibold title, under it its fact 12px muted and tabular, then equal 28px controls 2px apart", () => {
    render(shell({ detail: "3/7", actions: <button type="button">More</button> }));
    const title = document.querySelector("[data-view-title]") as HTMLElement;
    expect(title.className).toContain("text-sm");
    expect(title.className).toContain("font-semibold");
    const detail = document.querySelector("[data-view-detail]") as HTMLElement;
    expect(detail.className).toContain("text-xs");
    expect(detail.className).toContain("text-muted-foreground");
    expect(detail.className).toContain("tabular-nums");
    // Each is one line that cuts at the header's width.
    expect(detail.className.split(/\s+/)).toContain("truncate");
    expect(title.className.split(/\s+/)).toContain("truncate");
    // Grounded: the fact stands under the title on the title's edge, 2px below it, never beside it.
    const column = title.parentElement!;
    expect(column).toBe(detail.parentElement);
    expect(column.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex-col", "justify-center", "gap-0.5"]));
    expect(title.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const actions = document.querySelector("[data-view-actions]") as HTMLElement;
    expect(actions.className).toContain("gap-0.5");
    // The view's buttons, then the conversation toggle last, with no extra margin.
    const kids = [...actions.children] as HTMLElement[];
    expect(kids.map((k) => k.getAttribute("aria-label") ?? k.textContent)).toEqual(["More", "Conversation"]);
    expect(kids.some((k) => /\bml-/.test(k.className))).toBe(false);
    expect(kids[1].className).toContain("h-7");
  });

  it("no title, no header", () => {
    render(shell({ title: undefined }));
    expect(screen.getByText("the board")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Conversation" })).toBeNull();
  });

  it("the toggle's pressed state follows the fold and flips it", () => {
    const onToggleChat = vi.fn();
    const view = render(shell({ onToggleChat }));
    const toggle = screen.getByRole("button", { name: "Conversation" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(onToggleChat).toHaveBeenCalledWith(false);
    view.rerender(shell({ onToggleChat, collapsed: true }));
    const folded = screen.getByRole("button", { name: "Conversation" });
    expect(folded.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(folded);
    expect(onToggleChat).toHaveBeenLastCalledWith(true);
  });

  it("the folded chat stays mounted and inert, and there is no edge tab", () => {
    render(shell({ collapsed: true }));
    const chat = document.querySelector("[data-chat]") as HTMLElement;
    expect(chat.textContent).toContain("the chat");
    expect(chat.hasAttribute("inert")).toBe(true);
    expect(chat.className).toContain("invisible");
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByRole("button", { name: /show conversation/i })).toBeNull();
  });

  describe("a fitted board", () => {
    const basis = () => (document.querySelector("[data-board]") as HTMLElement).style.flexBasis;
    const sash = () => screen.getByRole("separator", { name: "Resize" });
    const drag = (toX: number) => {
      mockShell(1000);
      fireEvent.pointerDown(sash(), { button: 0, clientX: 500 });
      fireEvent.pointerMove(window, { clientX: toX });
      fireEvent.pointerUp(window);
    };
    afterEach(() => vi.restoreAllMocks());

    it("takes its fit, capped at half the pane", () => {
      render(shell({ fit: 420 }));
      expect(basis()).toBe("min(420px, 50%)");
    });

    it("a drag replaces the fit with the dragged share, from the board as drawn, and a double-click goes back to the fit", () => {
      render(shell({ fit: 420 }));
      // The fitted board stands at 420px; 120px to the right is 540px, 54%.
      drag(620);
      expect(basis()).toBe("54%");
      fireEvent.doubleClick(sash());
      expect(basis()).toBe("min(420px, 50%)");
    });

    it("folded, the board takes the whole pane", () => {
      render(shell({ fit: 420, collapsed: true }));
      expect(basis()).toBe("100%");
    });

    it("without a fit the board keeps half, and a double-click resets a drag to half", () => {
      render(shell());
      expect(basis()).toBe("50%");
      drag(300);
      expect(basis()).toBe("30%");
      fireEvent.doubleClick(sash());
      expect(basis()).toBe("50%");
    });
  });

  it("the board never tweens its width", () => {
    render(shell());
    const board = document.querySelector("[data-board]") as HTMLElement;
    expect(board.style.transition).toBe("");
    expect(board.className).not.toMatch(/flex-basis|transition-all/);
  });

  it("a board there at mount paints without the fade; one arriving live fades in, and again after it left", async () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const board = () => document.querySelector("[data-board]") as HTMLElement | null;
      const restored = render(shell());
      await waitFor(() => expect(board()?.className).toContain("opacity-100"));
      restored.unmount();

      const view = render(shell({ hasBoard: false }));
      expect(board()).toBeNull();
      now = 2_000;
      view.rerender(shell());
      expect(board()?.className).toContain("opacity-0");
      expect(board()?.className).toContain("transition-opacity");
      expect(board()?.className).toContain("motion-reduce:transition-none");
      await waitFor(() => expect(board()?.className).toContain("opacity-100"));
      view.rerender(shell({ hasBoard: false }));
      expect(board()).toBeNull();
      view.rerender(shell());
      expect(board()?.className).toContain("opacity-0");
      await waitFor(() => expect(board()?.className).toContain("opacity-100"));
    } finally {
      clock.mockRestore();
    }
  });
});

describe("SplitShell's drag", () => {
  const board = () => document.querySelector("[data-board]") as HTMLElement;
  const sash = () => screen.getByRole("separator", { name: "Resize" });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(animate).mockClear();
  });

  it("holds the pointer, marks the page resizing, and starts from the board as drawn", () => {
    mockShell(1600);
    render(shell({ fit: 300 }));
    const capture = vi.fn();
    sash().setPointerCapture = capture;
    fireEvent.pointerDown(sash(), { button: 0, pointerId: 7, clientX: 800 });
    expect(capture).toHaveBeenCalledWith(7);
    expect(document.documentElement.classList.contains("is-resizing")).toBe(true);
    // One pixel moves the 300px board by one pixel of 1600: no jump to 30%.
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 801 });
    expect(parseFloat(board().style.flexBasis)).toBeCloseTo((301 / 1600) * 100, 4);
    fireEvent.pointerUp(window, { pointerId: 7 });
    expect(document.documentElement.classList.contains("is-resizing")).toBe(false);
  });

  it("keys move 2% from the drawn fit, not from 50", () => {
    mockShell(1600);
    render(shell({ fit: 600 }));
    fireEvent.keyDown(sash(), { key: "ArrowRight" });
    expect(parseFloat(board().style.flexBasis)).toBeCloseTo(37.5 + 2, 4);
  });

  it("Escape puts the board back where the drag began", () => {
    mockShell(1000);
    render(shell());
    fireEvent.pointerDown(sash(), { button: 0, pointerId: 1, clientX: 500 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 620 });
    expect(board().style.flexBasis).toBe("62%");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(board().style.flexBasis).toBe("50%");
    // The drag is over: a later move does nothing.
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 700 });
    expect(board().style.flexBasis).toBe("50%");
  });

  it("dragged past 70% it stretches, and settles back at 70 on SPRING_GLIDE", () => {
    mockShell(1000);
    render(shell());
    fireEvent.pointerDown(sash(), { button: 0, pointerId: 1, clientX: 500 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 800 });
    const stretched = parseFloat(board().style.flexBasis);
    expect(stretched).toBeGreaterThan(70);
    expect(stretched).toBeLessThan(80);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(board().style.flexBasis).toBe("70%");
    const [from, to, options] = vi.mocked(animate).mock.calls.at(-1)! as unknown as [number, number, { stiffness: number; damping: number }];
    expect(from).toBeCloseTo(stretched);
    expect(to).toBe(70);
    expect(options.stiffness).toBe(700);
    expect(options.damping).toBe(50);
  });
});

describe("SplitShell with a lead in the title's place", () => {
  it("draws the lead in the header on the strip's fill, with the view's actions and the toggle after it", () => {
    const { container } = render(shell({ title: undefined, lead: <div role="tablist" aria-label="Open items" />, actions: <button type="button">More</button> }));
    const header = container.querySelector<HTMLElement>("[data-view-header]")!;
    expect(header.className).toContain("bg-sidebar");
    expect(header.querySelector("[data-view-lead] [role='tablist']")).not.toBeNull();
    expect(header.querySelector("[data-view-title]")).toBeNull();
    expect([...header.querySelector("[data-view-actions]")!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More", "Conversation"]);
  });

  it("keeps a board's own header as it was: the title on the content's fill", () => {
    const { container } = render(shell());
    const header = container.querySelector<HTMLElement>("[data-view-header]")!;
    expect(header.className).toContain("bg-background");
    expect(header.querySelector("[data-view-title]")?.textContent).toBe("Plan");
    expect(header.querySelector("[data-view-lead]")).toBeNull();
  });

  it("resets the sash to where the view started it, not to the middle", () => {
    function Seated() {
      const split = useSplit(70);
      return shell({ splitState: split });
    }
    const { container } = render(<Seated />);
    const board = container.querySelector<HTMLElement>("[data-board]")!;
    const sash = screen.getByRole("separator", { name: "Resize" });
    expect(board.style.flexBasis).toBe("70%");
    fireEvent.keyDown(sash, { key: "ArrowLeft" });
    expect(board.style.flexBasis).toBe("68%");
    fireEvent.doubleClick(sash);
    expect(board.style.flexBasis).toBe("70%");
  });
});

describe("SplitShell's narrow fold", () => {
  afterEach(() => vi.restoreAllMocks());
  const board = () => document.querySelector("[data-board]") as HTMLElement;
  const chat = () => document.querySelector("[data-chat]") as HTMLElement;
  const sash = () => screen.getByRole("separator", { name: "Resize" });
  const q = `@max-[${NARROW_FOLD}px]/split:`;

  it("lays itself out by a container query on the shell, the same at run time and in a static render: under it the board is whole and the open chat lies over its body, under the header", () => {
    render(shell({ narrowFold: true }));
    const root = board().parentElement!;
    expect(root.className).toContain("@container/split");
    expect(board().className).toContain(`${q}basis-full!`);
    expect(sash().className).toContain(`${q}hidden`);
    for (const c of ["absolute", "inset-x-0", "bottom-0", "top-9", "min-w-0", "bg-background"]) expect(chat().className).toContain(`${q}${c}`);
    // Above it, the usual split: the chat keeps its 360px beside the board.
    expect(chat().className).toContain("min-w-90");
  });

  it("at a 600px pane with the chat open, the board keeps its header, its title, its actions and the conversation toggle", () => {
    mockShell(600);
    render(shell({ narrowFold: true, actions: <button type="button">Start build</button> }));
    expect(chat().hasAttribute("data-chat-over")).toBe(true);
    const header = document.querySelector("[data-view-header]")!;
    expect(board().contains(header)).toBe(true);
    expect(header.closest("[inert]")).toBeNull();
    expect(screen.getByRole("button", { name: "Start build" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Conversation" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a header control is named on hover only where it stands as its glyph: its words would say it twice at a wider header", () => {
    // Start build and Send notes lose their words under 22rem (352px), Compare under 30rem (480px).
    expect(glyphAlone(351, 352)).toBe(true);
    expect(glyphAlone(352, 352)).toBe(false);
    expect(glyphAlone(400, 480)).toBe(true);
    expect(glyphAlone(864, 480)).toBe(false);
    // Not measured yet: no tooltip rather than a guess.
    expect(glyphAlone(0, 352)).toBe(false);
  });

  it("a view with a state line stands two lines tall, 52px; one with none keeps the 36px line", () => {
    const { unmount } = render(shell({ detail: "3 tasks" }));
    const stacked = document.querySelector<HTMLElement>("[data-view-header]")!;
    expect(stacked.className.split(/\s+/)).toContain("h-13");
    expect(stacked.hasAttribute("data-stacked")).toBe(true);
    // The views' own container queries (a build's noun, Compare's word) still read the header's width.
    expect(stacked.className).toContain("@container/header");
    expect(document.querySelector("[data-view-actions]")!.className).toContain("shrink-0");
    unmount();
    render(shell({}));
    const plain = document.querySelector<HTMLElement>("[data-view-header]")!;
    expect(plain.className.split(/\s+/)).toContain("h-9");
    expect(plain.hasAttribute("data-stacked")).toBe(false);
    expect(document.querySelector("[data-view-detail]")).toBeNull();
  });

  it("a narrow header keeps the state line on its own line: nothing leaves, a state's word holds its column and its detail cuts at the header's width", () => {
    render(shell({ detail: <StatusMark state="plan-ready" detail="3 tasks" /> }));
    const detail = document.querySelector("[data-view-detail]")!;
    expect(detail.className).not.toContain("hidden");
    expect(detail.querySelector("[data-slot=status-word]")!.textContent).toBe("Plan ready");
    expect(detail.querySelector("[data-slot=status-detail]")!.textContent).toBe("3 tasks");
    // The mark is a row inside the line: the word keeps its column, the detail is what cuts.
    expect(detail.className.split(/\s+/)).toEqual(expect.arrayContaining(["truncate", "[&>[data-slot=status-mark]]:flex"]));
    expect(detail.querySelector("[data-slot=status-word]")!.className.split(/\s+/)).toContain("shrink-0");
    expect(detail.querySelector("[data-slot=status-detail]")!.className.split(/\s+/)).toContain("truncate");
  });

  it("under the narrow fold the open chat lies under the header it has: 52px down beside a state line", () => {
    render(shell({ narrowFold: true, detail: "3 tasks" }));
    expect(chat().className).toContain(`${q}top-13`);
    expect(chat().className).not.toContain(`${q}top-9`);
  });

  it("with no header, the chat lies from the top", () => {
    render(shell({ narrowFold: true, title: undefined }));
    expect(chat().className).toContain(`${q}top-0`);
  });

  it("measured under the fold, the board's body under the chat takes no focus, while its header and the toggle stay live", () => {
    mockShell(500);
    render(shell({ narrowFold: true }));
    expect(chat().hasAttribute("data-chat-over")).toBe(true);
    expect(chat().hasAttribute("inert")).toBe(false);
    expect(document.querySelector("[data-board-body]")!.hasAttribute("inert")).toBe(true);
    expect(screen.getByRole("button", { name: "Conversation" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("folded there, the board is whole and live, as any fold", () => {
    mockShell(500);
    render(shell({ narrowFold: true, collapsed: true }));
    expect(chat().hasAttribute("data-chat-over")).toBe(false);
    expect(chat().hasAttribute("inert")).toBe(true);
    expect(document.querySelector("[data-board-body]")!.hasAttribute("inert")).toBe(false);
  });

  it("is the usual split with room, and for a view that does not ask for it: no query, nothing inert", () => {
    mockShell(900);
    const view = render(shell({ narrowFold: true }));
    expect(chat().hasAttribute("data-chat-over")).toBe(false);
    expect(document.querySelector("[data-board-body]")!.hasAttribute("inert")).toBe(false);
    view.unmount();
    mockShell(500);
    render(shell());
    expect(board().parentElement!.className).not.toContain("@container/split");
    expect(chat().className).not.toContain("/split:");
    expect(chat().hasAttribute("data-chat-over")).toBe(false);
    expect(board().style.flexBasis).toBe("50%");
  });
});
