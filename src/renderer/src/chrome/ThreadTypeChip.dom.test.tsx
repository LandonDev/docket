// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { ThreadTypeChip } from "./ThreadTypeChip";
import { selectChunk } from "../surfaces/chunks";

afterEach(cleanup);

// The real select at mount; components/lazy-select.dom.test.tsx proves the cold trigger.
beforeAll(async () => {
  await selectChunk.load();
});

async function open() {
  await act(async () => {
    fireEvent.click(screen.getByRole("combobox", { name: "Thread type" }));
  });
}

/** Base UI commits a mouse choice only when the press started on the item. */
async function choose(name: RegExp) {
  const option = await screen.findByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  });
}

describe("ThreadTypeChip", () => {
  it("shows the current type on its trigger", () => {
    render(<ThreadTypeChip value="planning" onChange={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Thread type" }).textContent).toContain("Plan");
  });

  it("lists every type with its hint", async () => {
    render(<ThreadTypeChip value="chat" onChange={() => {}} />);
    await open();
    // Every startable type: orchestration is retired and offered nowhere.
    expect(await screen.findAllByRole("option")).toHaveLength(6);
    expect(screen.getByRole("option", { name: /^Prototype/ }).textContent).toContain("Build several looks to pick from, nothing lands");
    expect(screen.getByRole("option", { name: /^Research/ }).textContent).toContain(
      "Investigate with parallel explorers, produce a cited report",
    );
  });

  it("a Work thread lists Chat and Research alone, Chat with no code in its hint", async () => {
    render(<ThreadTypeChip value="chat" onChange={() => {}} work />);
    await open();
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["ChatAsk questions, talk a task through", "ResearchInvestigate with parallel explorers, produce a cited report"]);
  });

  it("tints the trigger's glyph and every item's glyph with its type's colour", async () => {
    render(<ThreadTypeChip value="orchestration" onChange={() => {}} />);
    const trigger = screen.getByRole("combobox", { name: "Thread type" });
    expect(trigger.querySelector("svg[data-type-glyph]")?.getAttribute("class")).toContain("text-type-orchestration");
    await open();
    for (const option of await screen.findAllByRole("option")) {
      const glyph = option.querySelector("svg[data-type-glyph]")!;
      expect(glyph.getAttribute("class")).toContain(`text-type-${glyph.getAttribute("data-type-glyph")}`);
      expect(glyph.getAttribute("class")).not.toContain("text-muted-foreground");
    }
  });

  it("calls onChange with the type picked and onClose as it closes", async () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<ThreadTypeChip value="chat" onChange={onChange} onClose={onClose} />);
    await open();
    expect(onClose).not.toHaveBeenCalled();
    await choose(/^Implement/);
    expect(onChange).toHaveBeenCalledWith("implementation");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose without onChange when closed on Escape", async () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<ThreadTypeChip value="chat" onChange={onChange} onClose={onClose} />);
    await open();
    const listbox = await screen.findByRole("listbox");
    await act(async () => {
      fireEvent.keyDown(listbox, { key: "Escape" });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("ThreadTypeChip holding only some types (the draft row's other types)", () => {
  const some = ["planning", "implementation", "research"] as const;

  it("reads Other, muted, while the value is none of them, and lists them alone with nothing chosen", async () => {
    render(<ThreadTypeChip value="chat" types={some} onChange={() => {}} />);
    const trigger = screen.getByRole("combobox", { name: "Other thread types" });
    expect(trigger.textContent).toBe("Other");
    expect(trigger.querySelector("svg[data-type-glyph]")).toBeNull();
    expect(trigger.className.split(" ")).not.toContain("text-foreground");
    await act(async () => {
      fireEvent.click(trigger);
    });
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.querySelector("svg[data-type-glyph]")?.getAttribute("data-type-glyph"))).toEqual(["planning", "implementation", "research"]);
    for (const option of options) expect(option.getAttribute("aria-selected")).not.toBe("true");
  });

  it("names the type it holds, with its glyph, in the foreground", () => {
    render(<ThreadTypeChip value="research" types={some} onChange={() => {}} />);
    // A reader hears the type it holds, not only that others exist.
    const trigger = screen.getByRole("combobox", { name: "Thread type: Research" });
    expect(trigger.textContent).toBe("Research");
    // In a narrow row the name gives way and the glyph stays.
    expect(trigger.querySelector("span.\\@max-\\[24rem\\]\\/draft-row\\:hidden")?.textContent).toBe("Research");
    expect(trigger.querySelector("svg[data-type-glyph]")?.getAttribute("data-type-glyph")).toBe("research");
    expect(trigger.className.split(" ")).toContain("text-foreground");
  });

  it("hands back the type picked from it", async () => {
    const onChange = vi.fn();
    render(<ThreadTypeChip value="chat" types={some} onChange={onChange} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Other thread types" }));
    });
    await choose(/^Implement/);
    expect(onChange).toHaveBeenCalledWith("implementation");
  });
});

describe("ThreadTypeChip in the draft row", () => {
  it("is a row control: hover /5 over --dur-hover, press /12 at once", () => {
    render(<ThreadTypeChip value="chat" onChange={() => {}} />);
    const trigger = screen.getByRole("combobox", { name: "Thread type" });
    for (const c of ["hover:bg-foreground/5", "duration-(--dur-hover)", "active:bg-foreground/12", "active:transition-none"]) expect(trigger.className).toContain(c);
    expect(trigger.className).not.toContain("hover:bg-foreground/7");
  });
});
