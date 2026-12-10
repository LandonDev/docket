// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Button } from "./button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger, Dialog, DialogContent, DialogTitle } from "./dialog";
import { Sheet, SheetContent, SheetTitle } from "./sheet";
import { Switch } from "./switch";
import { computerServiceMarkOf, linkMarkOf, STATUS_TONE, STATUS_WORD, StatusMark, statusNeedsYou, threadStateOf, type ThreadState } from "./status";
import { Kbd } from "./kbd";
import { GroupInput, InputGroup } from "./input";
import { Progress } from "./progress";
import { TOOLTIP_CLOSE_DELAY, TOOLTIP_DELAY, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, liveTrigger, resetTooltips, tooltipChunk, warmTooltips } from "./tooltip";
import { TOOLTIP } from "@renderer/lib/ease";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";
import { Item, ItemButton } from "./item";
import { RadioChoice, RadioGroup } from "./radio-group";
import { Slider } from "./slider";
import { Avatar, initialsOf } from "./avatar";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./breadcrumb";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxSearch, ComboboxTrigger } from "./combobox";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@renderer/hooks/paneVisibility", () => ({ usePaneVisible: () => true, useDocumentVisible: () => true }));

afterEach(cleanup);

describe("Button", () => {
  it("raises the solid variants on a fill layer, never on the element", () => {
    const raised = { default: "t-raise-primary", secondary: "t-raise-secondary", destructive: "t-raise-destructive" } as const;
    for (const [variant, raise] of Object.entries(raised)) {
      render(<Button variant={variant as keyof typeof raised}>{variant}</Button>);
      const button = screen.getByRole("button", { name: variant });
      expect(button.dataset.slot).toBe("button");
      expect(button.dataset.variant).toBe(variant);
      expect(button.classList).toContain("t-raise");
      expect(button.classList).toContain(raise);
      expect(button.className).not.toMatch(/(^|\s)(hover:)?bg-(primary|secondary|destructive)\b/);
      expect(button.className).not.toMatch(/scale-/);
    }
  });

  it("keeps ghost, outline and link flat: a press steps the fill at once, nothing scales", () => {
    for (const variant of ["ghost", "outline", "link"] as const) {
      render(<Button variant={variant}>{variant}</Button>);
      const button = screen.getByRole("button", { name: variant });
      expect(button.className).not.toMatch(/scale-|t-raise/);
      expect(button.className).toContain("duration-(--dur-hover)");
    }
    for (const variant of ["ghost", "outline"] as const) {
      const classes = screen.getByRole("button", { name: variant }).classList;
      expect(classes).toContain("active:bg-foreground/12");
      expect(classes).toContain("active:transition-none");
      expect(classes).toContain("data-pressed:bg-foreground/12");
    }
  });

  it("lets a row's cancel win over the ghost press", () => {
    render(<Button variant="ghost" className="active:bg-transparent">Row</Button>);
    const classes = screen.getByRole("button", { name: "Row" }).classList;
    expect(classes).toContain("active:bg-transparent");
    expect(classes).not.toContain("active:bg-foreground/12");
  });

  it("icon sizes are square", () => {
    render(<Button size="icon-sm" aria-label="Close" />);
    expect(screen.getByRole("button", { name: "Close" }).className).toMatch(/size-7/);
  });
});

describe("AlertDialog", () => {
  it("opens from its trigger as an alertdialog with its title and both actions", () => {
    render(
      <AlertDialog>
        <AlertDialogTrigger render={<Button variant="destructive">Delete</Button>} />
        <AlertDialogContent>
          <AlertDialogTitle>Delete the thread?</AlertDialogTitle>
          <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive">Delete</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete the thread?");
    expect(dialog.querySelector("[data-slot=dialog-close]")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });
});

describe("Dialog", () => {
  it("size full fills the window less 24px a side, with no surface of its own and its close button", () => {
    render(
      <Dialog open>
        <DialogContent size="full">
          <DialogTitle>Image</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("data-size")).toBe("full");
    for (const name of ["inset-6", "w-[calc(100vw-48px)]", "h-[calc(100vh-48px)]", "max-w-none", "bg-transparent", "ring-0", "shadow-none"]) {
      expect(dialog.classList.contains(name)).toBe(true);
    }
    expect(dialog.classList.contains("bg-popover")).toBe(false);
    expect(dialog.querySelector("[data-slot=dialog-close]")).toBeTruthy();
  });
});

describe("Dialog and sheet anatomy", () => {
  it("fades alone over --dur-fast under reduced motion, in and out, the sheet's 300ms leave too (DESIGN \"Panels\")", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const dialog = document.querySelector("[data-slot=dialog-content]")!.className.split(/\s+/);
    expect(dialog).toEqual(expect.arrayContaining(["motion-reduce:transition-opacity", "motion-reduce:duration-(--dur-fast)"]));
    cleanup();
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Project</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const sheet = document.querySelector("[data-slot=sheet-content]")!.className.split(/\s+/);
    expect(sheet).toEqual(expect.arrayContaining(["motion-reduce:duration-(--dur-fast)", "motion-reduce:data-ending-style:duration-(--dur-fast)"]));
  });

  it("one title recipe, a 22px body and one close recipe seated on the title's line", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const title = document.querySelector("[data-slot=dialog-title]")!.className.split(/\s+/);
    expect(title).toEqual(expect.arrayContaining(["text-base", "font-semibold", "leading-6", "tracking-[-0.01em]", "text-balance"]));
    expect(document.querySelector("[data-slot=dialog-content]")!.className).toContain("leading-[22px]");
    const dialogClose = document.querySelector("[data-slot=dialog-close]")!;
    cleanup();
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Project</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const sheetClose = document.querySelector("[data-slot=sheet-close]")!;
    for (const close of [dialogClose, sheetClose]) {
      // The ghost icon button, so it presses like every ghost; 18px down puts its centre on the 24px title line.
      expect(close.getAttribute("data-variant")).toBe("ghost");
      expect(close.className).toContain("top-4.5");
      expect(close.className).toContain("end-4");
      expect(close.className).toContain("size-7");
      expect(close.getAttribute("aria-label")).toBe("Close");
    }
  });
});

describe("Sheet", () => {
  it("enters and leaves by its edge on transitions, fading alone under reduced motion", () => {
    render(
      <Sheet open>
        <SheetContent side="right">
          <SheetTitle>Project</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const classes = screen.getByRole("dialog").className.split(/\s+/);
    for (const c of [
      "transition-[opacity,translate]",
      "duration-(--dur-drawer)",
      "ease-(--ease-drawer)",
      "starting:opacity-0",
      "data-ending-style:opacity-0",
      "data-ending-style:duration-(--dur-slow)",
      "motion-safe:data-[side=right]:starting:translate-x-4",
      "motion-safe:data-[side=right]:data-ending-style:translate-x-4",
    ])
      expect(classes).toContain(c);
    // Every slide is motion-safe, so reduced motion keeps only the fade.
    expect(classes.filter((c) => c.includes("translate-") && !c.startsWith("motion-safe:"))).toEqual([]);
    expect(classes.some((c) => c.includes("animate-"))).toBe(false);
    expect(document.querySelector("[data-slot=sheet-overlay]")!.className).toContain("bg-scrim");
  });

  it("takes a width in px on a side sheet, and keeps the default without one", () => {
    render(
      <Sheet open>
        <SheetContent side="right" width={672}>
          <SheetTitle>Agent</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.getByRole("dialog").style.width).toBe("672px");
    cleanup();
    render(
      <Sheet open>
        <SheetContent side="right">
          <SheetTitle>Project</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.getByRole("dialog").style.width).toBe("");
    expect(screen.getByRole("dialog").className).toContain("w-[440px]");
  });
});

describe("Switch", () => {
  it("is a switch that flips and reports", () => {
    const onChange = vi.fn();
    render(<Switch aria-label="Auto start" onCheckedChange={onChange} />);
    const toggle = screen.getByRole("switch", { name: "Auto start" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("StatusMark", () => {
  const states: ThreadState[] = ["working", "waiting", "paused", "failed", "queued", "stopped", "watching", "plan-ready", "done", "idle"];

  it("gives every state one word and one tone", () => {
    for (const state of states) {
      expect(STATUS_WORD[state]).toMatch(/^[A-Z]/);
      expect(STATUS_TONE[state]).toBeTruthy();
    }
    expect(new Set(Object.values(STATUS_WORD)).size).toBe(states.length);
  });

  it("colours only what needs the person", () => {
    expect(STATUS_TONE.waiting).toBe("attention");
    expect(STATUS_TONE.failed).toBe("danger");
    for (const state of states.filter((s) => !statusNeedsYou(s))) {
      expect(["foreground", "muted"]).toContain(STATUS_TONE[state]);
    }
  });

  it("maps every wire status to one state", () => {
    expect(threadStateOf("starting")).toBe("working");
    expect(threadStateOf("running")).toBe("working");
    expect(threadStateOf("waiting")).toBe("waiting");
    expect(threadStateOf("paused")).toBe("paused");
    expect(threadStateOf("error")).toBe("failed");
    expect(threadStateOf("queued")).toBe("queued");
    expect(threadStateOf("stopped")).toBe("stopped");
    expect(threadStateOf("watching")).toBe("watching");
    expect(threadStateOf("done")).toBe("done");
    expect(threadStateOf("idle")).toBe("idle");
    expect(threadStateOf("idle", { settled: true })).toBe("done");
    expect(threadStateOf(undefined)).toBe("idle");
    expect(threadStateOf("idle", { planReady: true })).toBe("plan-ready");
    expect(threadStateOf("done", { planReady: true })).toBe("plan-ready");
    expect(threadStateOf("running", { planReady: true })).toBe("working");
    expect(threadStateOf("waiting", { planReady: true })).toBe("waiting");
    expect(STATUS_TONE["plan-ready"]).toBe("muted");
  });

  it("gives a host link one word per transport, the unreachable one with its time", () => {
    expect(linkMarkOf("open")).toEqual({ state: "done", word: "Connected" });
    expect(linkMarkOf("connecting")).toEqual({ state: "working", word: "Connecting" });
    expect(linkMarkOf("reconnecting")).toEqual({ state: "working", word: "Reconnecting" });
    expect(linkMarkOf("offline")).toEqual({ state: "stopped", word: "Offline" });
    expect(linkMarkOf("unauthorized")).toEqual({ state: "failed", word: "Sign in needed" });
    const since = new Date(2026, 9, 27, 14, 2).getTime();
    const unreachable = linkMarkOf("offline", { unreachableSince: since });
    expect(unreachable.state).toBe("waiting");
    expect(unreachable.word).toMatch(/^Unreachable since \d{1,2}:\d{2}/);
  });

  it("gives the computer service one word per state, the down and unavailable ones with their detail", () => {
    expect(computerServiceMarkOf({ state: "up" })).toEqual({ state: "done", word: "Running" });
    expect(computerServiceMarkOf({ state: "off" })).toEqual({ state: "idle", word: "Idle" });
    expect(computerServiceMarkOf({ state: "idle", reason: "fake crash" })).toEqual({ state: "idle", word: "Idle" });
    expect(computerServiceMarkOf({ state: "starting" })).toEqual({ state: "working", word: "Starting" });
    expect(computerServiceMarkOf({ state: "down", reason: "tc-computer crashed 5 times in two minutes: x" })).toEqual({ state: "failed", word: "Down", detail: "Crashed 5 times" });
    expect(computerServiceMarkOf({ state: "unavailable", reason: "turned off" })).toEqual({ state: "failed", word: "Unavailable", detail: "turned off" });
    expect(computerServiceMarkOf({ state: "unavailable" })).toEqual({ state: "failed", word: "Unavailable" });
  });

  it("renders the word, the glyph alone with a label, or a given word", () => {
    const { rerender } = render(<StatusMark state="queued" />);
    expect(screen.getByText("Queued").closest("[data-slot=status-mark]")?.getAttribute("data-state")).toBe("queued");
    rerender(<StatusMark state="queued" word={false} />);
    expect(screen.getByLabelText("Queued").textContent).toBe("");
    rerender(<StatusMark state="done" word="Connected" />);
    expect(screen.getByText("Connected").closest("[data-slot=status-mark]")?.getAttribute("data-state")).toBe("done");
  });

  it("draws every glyph in one 14px box, 8px from the word, so a change of state never moves it", () => {
    const { rerender } = render(<StatusMark state="working" />);
    const box = () => document.querySelector("[data-slot=status-glyph]") as HTMLElement;
    for (const state of ["working", "stopped", "done", "waiting"] as const) {
      rerender(<StatusMark state={state} />);
      expect(box().className).toContain("size-3.5");
      expect(box().className).toContain("place-items-center");
    }
    // The spinner and the square stay 12px inside the box.
    rerender(<StatusMark state="stopped" />);
    expect(box().querySelector("svg")?.getAttribute("class")).toContain("size-3");
    expect((document.querySelector("[data-slot=status-mark]") as HTMLElement).className).toContain("gap-2");
  });

  it("carries a detail after the word, muted", () => {
    render(<StatusMark state="working" detail="typecheck" />);
    const detail = document.querySelector("[data-slot=status-detail]") as HTMLElement;
    expect(detail.textContent).toBe("typecheck");
    expect(detail.className).toContain("text-muted-foreground");
    expect(screen.getByText("Working").closest("[data-slot=status-mark]")?.textContent).toBe("Workingtypecheck");
  });

  it("draws the word in medium weight and the detail regular and muted, with the colon form as the label of a glyph alone", () => {
    const { rerender } = render(<StatusMark state="queued" detail="Waiting for memory" />);
    expect(document.querySelector("[data-slot=status-word]")?.className).toContain("font-medium");
    expect(document.querySelector("[data-slot=status-detail]")?.className).toContain("font-normal");
    rerender(<StatusMark state="queued" word={false} detail="Waiting for memory" />);
    expect(screen.getByLabelText("Queued: Waiting for memory")).toBeTruthy();
  });

  it("still draws working as a dot, without a spinner", () => {
    const { container, rerender } = render(<StatusMark state="working" still />);
    expect(container.querySelector("[data-slot=working-dot]")).not.toBeNull();
    expect(container.querySelector("[data-slot=spinner]")).toBeNull();
    rerender(<StatusMark state="working" />);
    expect(container.querySelector("[data-slot=spinner]")?.hasAttribute("data-turning")).toBe(true);
  });

  it("glyph={false} draws the word alone", () => {
    const { container } = render(<StatusMark state="failed" glyph={false} detail="Usage cap" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("FailedUsage cap");
  });

  it("cross-fades a change of state in the box that stays, and moves nothing at mount", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<StatusMark state="working" />);
    const box = container.querySelector("[data-slot=status-glyph]")!;
    expect(container.querySelector(".glyph-in, .glyph-out")).toBeNull();
    rerender(<StatusMark state="done" />);
    expect(container.querySelector("[data-slot=status-glyph]")).toBe(box);
    // The old glyph shrinks out beside the new one growing in, then goes.
    expect(box.querySelector("[data-glyph-out] [data-slot=spinner]")).not.toBeNull();
    expect(box.querySelector(".glyph-in")).not.toBeNull();
    act(() => vi.advanceTimersByTime(500));
    expect(box.querySelector("[data-glyph-out]")).toBeNull();
    expect(box.querySelectorAll("svg")).toHaveLength(1);
    expect(container.querySelector(".status-breathe")).toBeNull();
    vi.useRealTimers();
  });

  it("drops the outgoing glyph on its animation's end", () => {
    const { container, rerender } = render(<StatusMark state="waiting" />);
    rerender(<StatusMark state="paused" />);
    const out = container.querySelector("[data-glyph-out]")!;
    // jsdom has no CSS animations, so React may listen on the prefixed name: fire both.
    act(() => {
      fireEvent.animationEnd(out);
      out.dispatchEvent(new Event("webkitAnimationEnd", { bubbles: true }));
    });
    expect(container.querySelector("[data-glyph-out]")).toBeNull();
  });

  it("fades only, and as fast as an exit, under reduced motion", () => {
    const css = readFileSync(resolve(__dirname, "../../assets/components.css"), "utf8");
    expect(css).toMatch(/\.glyph-in\s*\{\s*animation:\s*glyph-in var\(--dur-layout\) var\(--ease-layout\) both;/);
    expect(css).toMatch(/:where\(\[data-motion="reduced"\]\)\s*\{\s*\.glyph-in\s*\{\s*animation:\s*glyph-fade-in var\(--dur-fast\)/);
  });
});

describe("InputGroup", () => {
  it("places the glyph before the field and the actions after it", () => {
    render(
      <InputGroup leading={<svg data-testid="glyph" />} trailing={<button type="button">Clear</button>}>
        <GroupInput aria-label="Search" placeholder="Search" />
      </InputGroup>,
    );
    const group = document.querySelector("[data-slot=input-group]") as HTMLElement;
    const order = [...group.querySelectorAll("[data-slot]")].map((n) => n.getAttribute("data-slot"));
    expect(order).toEqual(["input-group-leading", "input", "input-group-trailing"]);
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
    expect(group.className).toContain("focus-field");
    expect((screen.getByLabelText("Search") as HTMLInputElement).className).not.toContain("border");
  });
});

describe("Progress", () => {
  it("fills by a transform in the named colour", () => {
    const { rerender } = render(<Progress value={25} aria-label="room" />);
    const bar = () => document.querySelector("[data-slot=progress-indicator]") as HTMLElement;
    expect(bar().style.transform).toBe("translateX(-75%)");
    expect(bar().style.width).toBe("100%");
    expect(bar().className).toContain("bg-primary");
    rerender(<Progress value={10} fill="warning" aria-label="room" />);
    expect(bar().style.transform).toBe("translateX(-90%)");
    expect(bar().className).toContain("bg-warning");
    rerender(<Progress value={50} fill="muted" aria-label="room" />);
    expect(bar().className).toContain("bg-muted-foreground");
    // It slides inside the clipped, rounded track: no scale squashes its end caps.
    expect(bar().className).not.toContain("origin-left");
    expect(bar().className).toContain("rounded-full");
    const track = bar().parentElement!;
    expect(track.className).toContain("overflow-x-hidden");
    expect(track.className).toContain("rounded-full");
  });
});

describe("Tooltip", () => {
  it("does not swap under a focused field, even across a re-render, until focus leaves", async () => {
    resetTooltips();
    function Row({ title }: { title: string }) {
      return (
        <Tooltip>
          <TooltipTrigger render={<span />}>
            <input aria-label="Rename" defaultValue={title} />
          </TooltipTrigger>
          <TooltipContent>Rename the thread</TooltipContent>
        </Tooltip>
      );
    }
    const { rerender } = render(<Row title="a" />);
    const field = screen.getByLabelText("Rename") as HTMLInputElement;
    field.focus();
    fireEvent.change(field, { target: { value: "typed" } });
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    rerender(<Row title="b" />);
    expect(screen.getByLabelText("Rename")).toBe(field);
    expect(field.value).toBe("typed");
    await act(async () => {
      field.blur();
      fireEvent.focusOut(field);
      // A task later, not a microtask: the browser places the next focus first (R3-O1).
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByLabelText("Rename").closest("[data-slot=tooltip-trigger]")).not.toBeNull();
  });

  it("is its trigger alone until the primitive loads, then the real tooltip", async () => {
    resetTooltips();
    render(
      <Tooltip>
        <TooltipTrigger render={<button type="button" />}>Save</TooltipTrigger>
        <TooltipContent>Saves the file</TooltipContent>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Save" });
    expect(trigger.getAttribute("data-slot")).toBeNull();
    await act(async () => {
      fireEvent.pointerEnter(trigger);
      warmTooltips();
      await tooltipChunk.load();
    });
    expect(tooltipChunk.loaded()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("data-slot")).toBe("tooltip-trigger");
  });

  it("wakes the hovered tooltip first and the rest a slice per task, never a whole page in one", async () => {
    await tooltipChunk.load();
    resetTooltips();
    const names = Array.from({ length: 120 }, (_, i) => `Tip ${i}`);
    render(
      <>
        {names.map((name) => (
          <Tooltip key={name}>
            <TooltipTrigger render={<button type="button" aria-label={name} />} />
            <TooltipContent>{name}</TooltipContent>
          </Tooltip>
        ))}
      </>,
    );
    const warm = () => document.querySelectorAll("[data-slot=tooltip-trigger]").length;
    const task = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    fireEvent.pointerEnter(document.querySelector('[aria-label="Tip 60"]')!);
    await task();
    expect(warm()).toBe(1);
    expect(document.querySelector('[aria-label="Tip 60"]')!.getAttribute("data-slot")).toBe("tooltip-trigger");
    const counts: number[] = [];
    for (let i = 0; i < 100 && warm() < names.length; i++) {
      await task();
      counts.push(warm());
    }
    expect(warm()).toBe(names.length);
    // Each task took a slice, never every cold tooltip at once.
    const steps = counts.map((count, i) => count - (i === 0 ? 1 : counts[i - 1]));
    expect(Math.max(...steps)).toBeLessThanOrEqual(64);
    expect(steps.filter((step) => step > 0).length).toBeGreaterThan(1);
  });

  it("swaps nothing while a scroller scrolls under a still pointer, and wakes once it rests", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <div data-testid="scroller" data-scroll-quiet="">
        <Tooltip>
          <TooltipTrigger render={<button type="button" aria-label="Row" />} />
          <TooltipContent>Row</TooltipContent>
        </Tooltip>
      </div>,
    );
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Row" }));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, TOOLTIP.delay))));
    expect(screen.getByRole("button", { name: "Row" }).getAttribute("data-slot")).toBeNull();
    screen.getByTestId("scroller").removeAttribute("data-scroll-quiet");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 200))));
    expect(screen.getByRole("button", { name: "Row" }).getAttribute("data-slot")).toBe("tooltip-trigger");
  });

  it("never swaps a trigger between its press and its click: the first click on a cold one lands", async () => {
    await tooltipChunk.load();
    resetTooltips();
    const onClick = vi.fn();
    render(
      <Tooltip>
        <TooltipTrigger render={<button type="button" onClick={onClick} />}>Settings</TooltipTrigger>
        <TooltipContent>Settings</TooltipContent>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "Settings" });
    await act(async () => {
      fireEvent.pointerEnter(button);
      fireEvent.pointerDown(button);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.getByRole("button", { name: "Settings" })).toBe(button);
      fireEvent.pointerUp(button);
      fireEvent.click(button);
    });
    expect(onClick).toHaveBeenCalledOnce();
    expect(button.isConnected).toBe(true);
    // Released, the tooltip warms.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole("button", { name: "Settings" }).getAttribute("data-slot")).toBe("tooltip-trigger");
  });
});

describe("Tooltip by keyboard", () => {
  it("wakes on a cold trigger's focus with no pointer: the new trigger holds the focus, under the same id, and its label opens", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <Tooltip>
        <TooltipTrigger render={<button type="button" aria-label="Copy" />} />
        <TooltipContent>Copy the turn</TooltipContent>
      </Tooltip>,
    );
    const cold = screen.getByRole("button", { name: "Copy" });
    expect(cold.getAttribute("data-slot")).toBeNull();
    const id = cold.getAttribute("data-tip-id");
    expect(id).toBeTruthy();
    await act(async () => {
      cold.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const warm = screen.getByRole("button", { name: "Copy" });
    expect(warm.getAttribute("data-slot")).toBe("tooltip-trigger");
    expect(warm.getAttribute("data-tip-id")).toBe(id);
    expect(document.activeElement).toBe(warm);
    expect(await screen.findByText("Copy the turn")).toBeTruthy();
  });

  it("still holds the swap while the focus is inside a trigger rather than on it", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <Tooltip>
        <TooltipTrigger render={<span />}>
          <input aria-label="Rename" defaultValue="a" />
        </TooltipTrigger>
        <TooltipContent>Rename the thread</TooltipContent>
      </Tooltip>,
    );
    const field = screen.getByLabelText("Rename");
    await act(async () => {
      field.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByLabelText("Rename")).toBe(field);
    expect(field.closest("[data-slot=tooltip-trigger]")).toBeNull();
    expect(document.activeElement).toBe(field);
  });
});

describe("Tooltip while a field holds the focus", () => {
  it("wakes on the first hover while a field outside every trigger (the composer) holds the focus, and leaves the field focused", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <>
        <textarea aria-label="Message" defaultValue="typed" />
        <Tooltip>
          <TooltipTrigger render={<button type="button" aria-label="Settings" />} />
          <TooltipContent>Open settings</TooltipContent>
        </Tooltip>
      </>,
    );
    const composer = screen.getByLabelText("Message");
    composer.focus();
    await act(async () => {
      fireEvent.pointerEnter(screen.getByRole("button", { name: "Settings" }), { pointerType: "mouse" });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const warm = screen.getByRole("button", { name: "Settings" });
    expect(warm.getAttribute("data-slot")).toBe("tooltip-trigger");
    expect(screen.getByLabelText("Message")).toBe(composer);
    expect(document.activeElement).toBe(composer);
    await act(async () => {
      fireEvent.pointerEnter(warm, { pointerType: "mouse" });
      fireEvent.mouseEnter(warm);
      fireEvent.mouseMove(warm);
    });
    expect(await screen.findByText("Open settings", undefined, { timeout: 2000 })).toBeTruthy();
  });

  it("keeps the focus a Tab carries onto a cold trigger while a wake waits on a field inside another: the warm trigger, same id, label open", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <>
        <Tooltip>
          <TooltipTrigger render={<span />}>
            <input aria-label="Rename" defaultValue="a" />
          </TooltipTrigger>
          <TooltipContent>Rename the thread</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<button type="button" aria-label="Copy" />} />
          <TooltipContent>Copy the turn</TooltipContent>
        </Tooltip>
      </>,
    );
    const field = screen.getByLabelText("Rename");
    // The field takes the focus and asks the tooltips to wake: the swap waits on it.
    await act(async () => {
      field.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const cold = screen.getByRole("button", { name: "Copy" });
    expect(cold.getAttribute("data-slot")).toBeNull();
    const id = cold.getAttribute("data-tip-id");
    // A Tab as the browser runs it: the focus leaves (nothing focused), the microtasks run, then it lands.
    await act(async () => {
      field.blur();
      await Promise.resolve();
      await Promise.resolve();
      cold.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const warm = screen.getByRole("button", { name: "Copy" });
    expect(warm.getAttribute("data-slot")).toBe("tooltip-trigger");
    expect(warm.getAttribute("data-tip-id")).toBe(id);
    expect(document.activeElement).toBe(warm);
    expect(await screen.findByText("Copy the turn")).toBeTruthy();
  });
});

describe("Tooltip while a dialog holds the focus", () => {
  it("waits for an open dialog to give the focus back, so it returns to the trigger that opened it, then swaps it", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <>
        <Tooltip>
          <TooltipTrigger render={<button type="button" aria-label="Archive" />} />
          <TooltipContent>Archive the thread</TooltipContent>
        </Tooltip>
        <div role="dialog" aria-label="Archive?">
          <button type="button">Cancel</button>
        </div>
      </>,
    );
    const opener = screen.getByRole("button", { name: "Archive" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    await act(async () => {
      warmTooltips();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Still cold and still in the document: the dialog can hand the focus back to it.
    expect(opener.isConnected).toBe(true);
    expect(opener.getAttribute("data-slot")).toBeNull();
    await act(async () => {
      opener.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const warm = screen.getByRole("button", { name: "Archive" });
    expect(warm.getAttribute("data-slot")).toBe("tooltip-trigger");
    expect(document.activeElement).toBe(warm);
  });

  it("finds an opener the swap mounted again, so a menu taken at the press gives the focus back to the trigger there now", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <Tooltip>
        <TooltipTrigger render={<button type="button" aria-label="Add" />} />
        <TooltipContent>Add a workspace</TooltipContent>
      </Tooltip>,
    );
    // The press keeps the cold +; its focus wakes the tooltips before the menu opens.
    const opener = screen.getByRole("button", { name: "Add" });
    await act(async () => {
      opener.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const warm = screen.getByRole("button", { name: "Add" });
    expect(opener.isConnected).toBe(false);
    expect(liveTrigger(opener)).toBe(warm);
    expect(liveTrigger(warm)).toBe(warm);
    expect(liveTrigger(null)).toBeNull();
  });
});

describe("TooltipProvider", () => {
  it("keeps what it holds when the tooltips wake: a control inside is not remounted (J43)", async () => {
    await tooltipChunk.load();
    resetTooltips();
    render(
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<button type="button" />}>Copy</TooltipTrigger>
          <TooltipContent>Copy the turn</TooltipContent>
        </Tooltip>
        <input aria-label="Held" defaultValue="" />
      </TooltipProvider>,
    );
    const held = screen.getByLabelText("Held") as HTMLInputElement;
    fireEvent.change(held, { target: { value: "typed" } });
    await act(async () => {
      warmTooltips();
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Copy" }).getAttribute("data-slot")).toBe("tooltip-trigger");
    expect(screen.getByLabelText("Held")).toBe(held);
    expect(held.value).toBe("typed");
  });
});

describe("Tooltip popup", () => {
  it("is 13px regular on 20px lines, 24px tall, and enters from 0.98 on the drawer curve", async () => {
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    render(
      <Tooltip open>
        <TooltipTrigger render={<button type="button" />}>Target</TooltipTrigger>
        <TooltipContent>Label</TooltipContent>
      </Tooltip>,
    );
    const label = await screen.findByText("Label");
    const popup = label.closest("[data-slot]") as HTMLElement;
    for (const name of ["text-[13px]", "leading-5", "font-normal", "min-h-6", "py-0.5", "duration-(--dur-fast)", "ease-(--ease-drawer)", "data-starting-style:scale-[0.98]"]) {
      expect(popup.className).toContain(name);
    }
    expect(popup.className).not.toContain("font-medium");
    // Tailwind's scale-* sets `scale`, so that is the property the popup transitions.
    expect(popup.className).toContain("transition-[scale,opacity]");
    expect(popup.className).toContain("motion-reduce:transition-[opacity]");
    expect(popup.className).not.toMatch(/transition-\[transform|motion-reduce:transition-none/);
  });
});

describe("Tooltip neighbours", () => {
  const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  const hover = (el: Element) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
  };
  const leave = (el: Element) => {
    fireEvent.pointerLeave(el, { pointerType: "mouse" });
    fireEvent.mouseLeave(el);
  };

  it("inside one provider, the second label opens without another wait", async () => {
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    render(
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<button type="button" />}>Copy</TooltipTrigger>
          <TooltipContent>Copy the turn</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<button type="button" />}>Note</TooltipTrigger>
          <TooltipContent>Save as a note</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    hover(screen.getByRole("button", { name: "Copy" }));
    await wait(TOOLTIP.delay + 60);
    expect(screen.queryByText("Copy the turn")).not.toBeNull();
    leave(screen.getByRole("button", { name: "Copy" }));
    hover(screen.getByRole("button", { name: "Note" }));
    await wait(40);
    expect(screen.queryByText("Save as a note")).not.toBeNull();
  });

  it("the delays are TOOLTIP's, re-exported", () => {
    expect(TOOLTIP_DELAY).toBe(TOOLTIP.delay);
    expect(TOOLTIP_CLOSE_DELAY).toBe(TOOLTIP.closeDelay);
  });
});

describe("Tooltip delays", () => {
  it("are one number each, exported for a hover popover to reuse", () => {
    expect(TOOLTIP_DELAY).toBe(300);
    expect(TOOLTIP_CLOSE_DELAY).toBe(120);
  });
});

describe("ItemButton", () => {
  it("is one button that reads as an Item row, and acts on a click", () => {
    const onClick = vi.fn();
    render(
      <>
        <Item size="xs">row</Item>
        <ItemButton size="xs" onClick={onClick}>
          open
        </ItemButton>
      </>,
    );
    const button = screen.getByRole("button", { name: "open" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("data-slot")).toBe("item");
    expect(button.getAttribute("data-size")).toBe("xs");
    const row = screen.getByText("row");
    for (const name of row.className.split(" ")) expect(button.className).toContain(name);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("Kbd", () => {
  it("renders a key cap", () => {
    render(<Kbd>⌘</Kbd>);
    expect(document.querySelector("kbd[data-slot=kbd]")?.textContent).toBe("⌘");
  });
});

describe("Table", () => {
  it("renders table semantics flat, with no box around it", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Model</TableHead>
            <TableHead>Effort</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Opus</TableCell>
            <TableCell>High</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Model", "Effort"]);
    expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Opus", "High"]);
    const container = screen.getByRole("table").parentElement!;
    expect(container.dataset.slot).toBe("table-container");
    expect(container.className).not.toMatch(/border|rounded/);
  });
});

describe("the phrase fade", () => {
  it("fades on the reveal tokens, under reduced motion too", () => {
    const css = readFileSync(resolve(__dirname, "../../assets/components.css"), "utf8");
    expect(css).toMatch(/\.stream-step\s*\{\s*animation:\s*stream-step-in var\(--dur-reveal\) var\(--ease-reveal\) both;/);
    expect(css).not.toMatch(/data-motion="reduced"\]\)\s*\{\s*\.stream-step\s*\{/);
  });
});

describe("RadioGroup", () => {
  function Roles({ onChange = () => {} }: { onChange?: (value: string) => void }) {
    return (
      <RadioGroup aria-label="It may" defaultValue="look" onValueChange={(value) => onChange(value as string)}>
        <RadioChoice value="look" label="Look" description="Read threads and files" />
        <RadioChoice value="run" label="Run threads" description="Start, steer and stop them" />
        <RadioChoice value="admin" label="Also change settings" disabled />
      </RadioGroup>
    );
  }

  it("is one radiogroup of radios, each named by its label and described by its line", () => {
    render(<Roles />);
    expect(screen.getByRole("radiogroup", { name: "It may" })).toBeTruthy();
    const look = screen.getByRole("radio", { name: "Look" });
    expect(look.getAttribute("aria-checked")).toBe("true");
    expect(document.getElementById(look.getAttribute("aria-describedby")!)?.textContent).toBe("Read threads and files");
    expect(screen.getByRole("radio", { name: "Also change settings" }).getAttribute("aria-describedby")).toBeNull();
  });

  it("is one tab stop, and the arrow keys move the choice", async () => {
    const onChange = vi.fn();
    render(<Roles onChange={onChange} />);
    const radios = screen.getAllByRole("radio");
    expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
    await act(async () => radios[0].focus());
    await act(async () => {
      fireEvent.keyDown(radios[0], { key: "ArrowDown" });
    });
    expect(onChange).toHaveBeenCalledWith("run");
    expect(screen.getByRole("radio", { name: "Run threads" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByRole("radio").filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
  });

  it("a press anywhere on a row picks it; a disabled row takes none", () => {
    const onChange = vi.fn();
    render(<Roles onChange={onChange} />);
    fireEvent.click(screen.getByText("Start, steer and stop them"));
    expect(onChange).toHaveBeenCalledWith("run");
    fireEvent.click(screen.getByText("Also change settings"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("the dot fades on the tokens and nothing travels: one focus ring, a 24px hit area", () => {
    render(<Roles />);
    const look = screen.getByRole("radio", { name: "Look" });
    expect(look.classList).toContain("focus-ring");
    expect(look.classList).toContain("after:-inset-1");
    const dot = look.querySelector("[data-slot=radio-group-indicator]")!;
    expect(dot.className).toContain("transition-opacity");
    expect(dot.className).toContain("duration-(--dur-fast)");
    expect(dot.className).not.toMatch(/scale|translate/);
  });
});

describe("Combobox", () => {
  const BRANCHES = Array.from({ length: 12 }, (_, i) => `feature-${String(i + 1)}`);

  async function openList() {
    render(
      <Combobox items={BRANCHES}>
        <ComboboxTrigger aria-label="Branch">master</ComboboxTrigger>
        <ComboboxContent>
          <ComboboxSearch aria-label="Find a branch" />
          <ComboboxEmpty>No matches</ComboboxEmpty>
          <ComboboxList>{(branch: string) => <ComboboxItem key={branch} value={branch}>{branch}</ComboboxItem>}</ComboboxList>
        </ComboboxContent>
      </Combobox>,
    );
    await act(async () => {
      fireEvent.click(document.querySelector("[data-slot=combobox-trigger]")!);
    });
    return screen.getByRole("combobox", { name: "Find a branch" });
  }

  it("the field is the combobox: the arrows move aria-activedescendant over the rows", async () => {
    const field = await openList();
    expect(field.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
    await act(async () => {
      fireEvent.keyDown(field, { key: "ArrowDown" });
    });
    const first = field.getAttribute("aria-activedescendant");
    expect(document.getElementById(first!)?.textContent).toBe("feature-1");
    await act(async () => {
      fireEvent.keyDown(field, { key: "ArrowDown" });
    });
    expect(document.getElementById(field.getAttribute("aria-activedescendant")!)?.textContent).toBe("feature-2");
  });

  it("a list scrolling under a still pointer keeps the keyboard's row", async () => {
    const field = await openList();
    await act(async () => {
      fireEvent.keyDown(field, { key: "ArrowDown" });
    });
    const kept = field.getAttribute("aria-activedescendant");
    // A row slides under a pointer that does not move: the browser sends
    // enter and over, never a move.
    const slid = screen.getByRole("option", { name: "feature-6" });
    await act(async () => {
      fireEvent.pointerEnter(slid);
      fireEvent.mouseEnter(slid);
      fireEvent.mouseOver(slid);
      fireEvent.scroll(screen.getByRole("listbox"));
    });
    expect(field.getAttribute("aria-activedescendant")).toBe(kept);
    expect(slid.hasAttribute("data-highlighted")).toBe(false);
  });

  it("draws on the popover's layer and motion, its list a native scroller with a horizontal policy", async () => {
    await openList();
    const popup = document.querySelector<HTMLElement>("[data-slot=combobox-content]")!;
    expect(popup.parentElement?.className).toContain("z-(--layer-popover)");
    expect(popup.className).toContain("duration-(--dur-base)");
    expect(popup.className).toContain("data-ending-style:duration-(--dur-fast)");
    expect(popup.className).toContain("motion-reduce:transition-opacity");
    const list = screen.getByRole("listbox");
    expect(list.className).toContain("overflow-y-auto");
    expect(list.className).toContain("overflow-x-hidden");
    expect(screen.getByRole("option", { name: "feature-1" }).className).toContain("data-highlighted:bg-muted");
  });
});

describe("Slider", () => {
  it("is a range the keyboard moves: arrows by the step, Home and End to the ends, in a 24px control", async () => {
    const onValueChange = vi.fn();
    render(<Slider aria-label="Volume" defaultValue={40} min={0} max={100} step={5} onValueChange={onValueChange} />);
    const range = screen.getByRole("slider") as HTMLInputElement;
    expect(range.tabIndex).toBe(0);
    await act(async () => {
      range.focus();
      fireEvent.keyDown(range, { key: "ArrowRight" });
    });
    expect(onValueChange.mock.calls.at(-1)![0]).toBe(45);
    await act(async () => {
      fireEvent.keyDown(range, { key: "End" });
    });
    expect(onValueChange.mock.calls.at(-1)![0]).toBe(100);
    expect(document.querySelector("[data-slot=slider-control]")!.className).toContain("h-6");
    const thumb = document.querySelector("[data-slot=slider-thumb]")!;
    expect(thumb.className).toContain("size-3.5");
    // Nothing eases behind the pointer: no transition, no animation on the thumb.
    expect(thumb.className).not.toMatch(/transition|animate|duration/);
    const css = readFileSync(resolve(__dirname, "../../index.css"), "utf8");
    expect(css).toContain('[data-slot="slider-thumb"]:has(:focus-visible),');
  });
});

describe("Avatar", () => {
  it("stands on the person's initials until the picture has loaded: a broken src leaves no img", () => {
    render(<Avatar name="Ada Lovelace" src="https://example.invalid/ada.png" size={24} />);
    const face = document.querySelector<HTMLElement>("[data-slot=avatar]")!;
    // jsdom loads no image, as a broken address loads none in the app.
    expect(face.querySelector("img")).toBeNull();
    expect(face.textContent).toBe("AL");
    expect(face.getAttribute("aria-hidden")).toBe("true");
  });

  it("draws one letter under 24px, two from there, a question mark for no name, on the type scale's 11px", () => {
    render(<Avatar name="Ada Lovelace" size={20} />);
    const small = document.querySelector<HTMLElement>("[data-slot=avatar]")!;
    expect(small.textContent).toBe("A");
    for (const part of ["size-5", "rounded-full", "bg-muted", "text-[11px]", "font-medium", "text-muted-foreground", "outline-image-outline"]) expect(small.classList).toContain(part);
    expect(small.getAttribute("style")).toBeNull();
    expect(initialsOf("  ")).toBe("?");
    expect(initialsOf("landon")).toBe("L");
    expect(initialsOf("grace brewster hopper")).toBe("GH");
  });

  it("takes a glyph in place of the initials", () => {
    render(
      <Avatar name="Release notes" size={24}>
        <svg data-testid="glyph" />
      </Avatar>,
    );
    expect(screen.getByTestId("glyph")).toBeTruthy();
    expect(document.querySelector("[data-slot=avatar]")!.textContent).toBe("");
  });
});

describe("Breadcrumb", () => {
  it("is a named nav holding an ordered list: links are ghost xs buttons, the place he is in is aria-current", () => {
    const onHome = vi.fn();
    render(
      <Breadcrumb aria-label="Folder">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink onClick={onHome}>work</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbPage>temp-code</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>,
    );
    const nav = screen.getByRole("navigation", { name: "Folder" });
    const list = nav.querySelector("ol")!;
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(list.className).toContain("text-[13px]");
    const link = screen.getByRole("button", { name: "work" });
    expect(link.dataset.variant).toBe("ghost");
    expect(link.className).toContain("h-6");
    fireEvent.click(link);
    expect(onHome).toHaveBeenCalledTimes(1);
    expect(screen.getByText("temp-code").getAttribute("aria-current")).toBe("location");
    const separator = document.querySelector("[data-slot=breadcrumb-separator]")!;
    expect(separator.getAttribute("aria-hidden")).toBe("true");
    expect(separator.querySelector("svg")!.getAttribute("class")).toContain("size-3");
    // Nothing in the trail moves: the list and its chevrons carry no motion (a link keeps its button's hover fill).
    expect(list.className).not.toMatch(/transition|animate/);
    expect(separator.className).not.toMatch(/transition|animate/);
  });
});
