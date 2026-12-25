// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Button } from "./button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "./dialog";
import { Sheet, SheetContent, SheetTitle } from "./sheet";
import { computerServiceMarkOf, STATUS_TONE, StatusMark, statusNeedsYou, threadStateOf, type ThreadState } from "./status";
import { GroupInput, InputGroup } from "./input";
import { Progress } from "./progress";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, liveTrigger, resetTooltips, tooltipChunk, warmTooltips } from "./tooltip";
import { TOOLTIP } from "@renderer/lib/ease";
import { Item, ItemButton } from "./item";
import { RadioChoice, RadioGroup } from "./radio-group";
import { Avatar, initialsOf } from "./avatar";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./breadcrumb";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxSearch, ComboboxTrigger } from "./combobox";

vi.mock("@renderer/hooks/paneVisibility", () => ({ usePaneVisible: () => true, useDocumentVisible: () => true }));

afterEach(cleanup);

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

describe("StatusMark", () => {
  const states: ThreadState[] = ["working", "waiting", "paused", "failed", "queued", "stopped", "watching", "plan-ready", "done", "idle"];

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

  it("draws the word in medium weight and the detail regular and muted, with the colon form as the label of a glyph alone", () => {
    const { rerender } = render(<StatusMark state="queued" detail="Waiting for memory" />);
    expect(document.querySelector("[data-slot=status-word]")?.className).toContain("font-medium");
    expect(document.querySelector("[data-slot=status-detail]")?.className).toContain("font-normal");
    rerender(<StatusMark state="queued" word={false} detail="Waiting for memory" />);
    expect(screen.getByLabelText("Queued: Waiting for memory")).toBeTruthy();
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
    // One timer a turn: on a busy computer two that are due run together, and the page would be counted a slice late.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    const task = () => act(async () => void (await vi.advanceTimersToNextTimerAsync()));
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

  it("a press anywhere on a row picks it; a disabled row takes none", () => {
    const onChange = vi.fn();
    render(<Roles onChange={onChange} />);
    fireEvent.click(screen.getByText("Start, steer and stop them"));
    expect(onChange).toHaveBeenCalledWith("run");
    fireEvent.click(screen.getByText("Also change settings"));
    expect(onChange).toHaveBeenCalledTimes(1);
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
