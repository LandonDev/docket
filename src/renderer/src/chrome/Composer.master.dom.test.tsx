// @vitest-environment jsdom
/**
 * The draft row's type choice on a new thread (chrome/DraftType.tsx): Chat
 * or Master as the switch he sees on an unsent code draft, Master a chat
 * born pinned; another type from the one control after it leaves the
 * switch with nothing chosen; a Work draft and a thread that exists keep
 * the plain type select.
 */
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";
import { draftTypeChunk } from "../surfaces/chunks";
import { resetSelects } from "../components/lazy-select";

const noop = () => {};
function mount(over: Partial<ComponentProps<typeof Composer>>) {
  return render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode="supervised"
      executionCwd="/work/alpha"
      cwd="/work/alpha"
      sessionId="draft-m"
      onFocus={noop}
      onCwdChange={noop}
      onModelChange={noop}
      onRuntimeModeChange={noop}
      onSubmit={noop}
      onThreadTypeChange={noop}
      {...over}
    />,
  );
}
const choice = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>("[data-draft-type]");
const tab = (view: ReturnType<typeof render>, name: string) => within(choice(view)!).getByRole("tab", { name });
const other = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>("[data-thread-type-picker]")!;
const press = (el: HTMLElement) =>
  act(() => {
    fireEvent.mouseDown(el);
    fireEvent.click(el);
  });

afterEach(() => {
  cleanup();
  resetSelects();
});

// The draft row's type switch is its own chunk (surfaces/chunks.ts): loaded first, it mounts with the row.
beforeAll(() => draftTypeChunk.load());

describe("the type choice on a new thread's draft row", () => {
  it("offers Chat, Master and Prototype on an unsent chat draft, Chat chosen, and the other types behind one control", () => {
    const view = mount({ threadType: "chat", master: false, onMasterChange: noop });
    const tabs = within(choice(view)!).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Chat", "Master", "Prototype"]);
    expect(tab(view, "Chat").getAttribute("aria-selected")).toBe("true");
    expect(tab(view, "Master").getAttribute("aria-selected")).toBe("false");
    expect(within(choice(view)!).getByRole("tablist").getAttribute("aria-label")).toBe("Thread type");
    // No checkbox any more: Master is said as a type.
    expect(view.container.querySelector("[data-slot=checkbox]")).toBeNull();
    expect(other(view).getAttribute("aria-label")).toBe("Other thread types");
    expect(other(view).textContent).toBe("Other");
  });

  it("Master pins the draft, Chat unpins it, and each pick hands the focus back", () => {
    const onMasterChange = vi.fn();
    const onThreadTypeChange = vi.fn();
    const view = mount({ threadType: "chat", master: false, onMasterChange, onThreadTypeChange });
    press(tab(view, "Master"));
    expect(onMasterChange).toHaveBeenLastCalledWith(true);
    expect(onThreadTypeChange).not.toHaveBeenCalled();
    view.rerender(
      <Composer focused={false} harness="claude" model="claude-opus-5-5" runtimeMode="supervised" executionCwd="/work/alpha" cwd="/work/alpha" sessionId="draft-m" onFocus={noop} onCwdChange={noop} onModelChange={noop} onRuntimeModeChange={noop} onSubmit={noop} onThreadTypeChange={onThreadTypeChange} threadType="chat" master onMasterChange={onMasterChange} />,
    );
    expect(tab(view, "Master").getAttribute("aria-selected")).toBe("true");
    press(tab(view, "Chat"));
    expect(onMasterChange).toHaveBeenLastCalledWith(false);
  });

  it("a draft of another type holds no choice on the switch and names itself on the other control; Chat or Master takes it back", () => {
    const onMasterChange = vi.fn();
    const onThreadTypeChange = vi.fn();
    const view = mount({ threadType: "planning", master: false, onMasterChange, onThreadTypeChange });
    for (const name of ["Chat", "Master", "Prototype"]) expect(tab(view, name).getAttribute("aria-selected")).toBe("false");
    expect(other(view).textContent).toBe("Plan");
    expect(other(view).getAttribute("aria-label")).toBe("Thread type: Plan");
    expect(other(view).className).toContain("text-foreground");
    press(tab(view, "Master"));
    expect(onThreadTypeChange).toHaveBeenCalledWith("chat");
    expect(onMasterChange).toHaveBeenCalledWith(true);
  });

  it("a thread that exists and a Work draft keep the plain type select, with no switch", () => {
    expect(choice(mount({ threadType: "chat", onMasterChange: noop }))).toBeNull();
    cleanup();
    const work = mount({ threadType: "chat", master: false, onMasterChange: noop, work: true });
    expect(choice(work)).toBeNull();
  });

  it("a draft with no project (no Master offered) keeps the plain select, and a research draft there still mounts its options", () => {
    // threadChat passes no `master` for a draft with no project: the row draws the plain select, with the options control after it.
    const view = mount({ threadType: "research", onMasterChange: noop });
    expect(choice(view)).toBeNull();
    expect(other(view).getAttribute("aria-label")).toBe("Thread type");
  });

  it("only a research draft shows its options after the type", () => {
    expect(mount({ threadType: "chat", master: false, onMasterChange: noop }).container.querySelector("[data-draft-options]")).toBeNull();
    cleanup();
    expect(mount({ threadType: "planning", master: false, onMasterChange: noop }).container.querySelector("[data-draft-options]")).toBeNull();
  });
});
