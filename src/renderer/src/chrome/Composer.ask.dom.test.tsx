// @vitest-environment jsdom
/**
 * Tell and Ask: the switch under the box marks the next message a question, the send carries it, and the switch goes
 * back to Tell; ⌘⇧A flips it from the field; a host that does not wrap a question shows no switch.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ThreadTypeChip", () => ({ ThreadTypeChip: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("../lib/harness/registry", async (original) => ({ ...(await original<typeof import("../lib/harness/registry")>()), isLiveHarness: () => true }));

import type { ComponentProps } from "react";
import { registry } from "../lib/connection";
import { IS_MAC } from "../lib/keys";
import { Composer } from "./Composer";

const hello = (features: string[]) => ({ transport: "open", lastHello: { environmentId: "env_box", contract: 3, caps: ["read", "operate", "approve"], features } }) as never;

beforeEach(() => {
  vi.spyOn(registry, "environment").mockImplementation((id) => ({ id, name: "The box", routes: [], credentialRef: null }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(props: Partial<ComponentProps<typeof Composer>> = {}) {
  const view = render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode={"supervised" as never}
      executionCwd="/jobs/site"
      cwd="/jobs/site"
      sessionId="thread-1"
      onFocus={() => {}}
      onCwdChange={() => {}}
      onModelChange={() => {}}
      onRuntimeModeChange={() => {}}
      onSubmit={() => {}}
      {...props}
    />,
  );
  const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
  const type = (text: string) =>
    act(() => {
      field.append(document.createTextNode(text));
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { ...view, field, type };
}

const toggle = () => document.querySelector<HTMLButtonElement>("[data-ask-switch]")!;
const on = () => toggle().getAttribute("aria-pressed") === "true";
const chord = IS_MAC ? { metaKey: true } : { ctrlKey: true };

describe("Tell and Ask", () => {
  it("is on Tell, and a plain send carries no mark", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    const onSubmit = vi.fn();
    const view = mount({ onSubmit });
    expect(toggle().textContent).toBe("Ask");
    expect(on()).toBe(false);
    view.type("land the batch");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("land the batch", [], "send", undefined);
  });

  it("a press on Ask marks the next message a question, the send carries it, and the switch is back on Tell", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    const onSubmit = vi.fn();
    const view = mount({ onSubmit });
    fireEvent.click(toggle());
    expect(on()).toBe(true);
    // Send keeps its verb and says what it sends.
    expect(screen.getByRole("button", { name: "Send as a question" })).toBeTruthy();
    view.type("is it deployed?");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("is it deployed?", [], "send", { ask: true });
    expect(on()).toBe(false);
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("a second press goes back to Tell", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    mount();
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(on()).toBe(false);
  });

  it("a pointer's press hands the caret back to the field; a keyboard's leaves the focus on the switch, where its new state is heard", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    const view = mount();
    toggle().focus();
    fireEvent.click(toggle(), { detail: 0 });
    expect(on()).toBe(true);
    expect(document.activeElement).toBe(toggle());
    fireEvent.click(toggle(), { detail: 1 });
    expect(on()).toBe(false);
    expect(document.activeElement).toBe(view.field);
  });

  it("the key flips it from the field, both ways, and a busy thread's question still steers", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    const onSubmit = vi.fn();
    const view = mount({ onSubmit, busy: true });
    fireEvent.keyDown(view.field, { key: "A", code: "KeyA", shiftKey: true, ...chord });
    expect(on()).toBe(true);
    fireEvent.keyDown(view.field, { key: "a", code: "KeyA", shiftKey: true, ...chord });
    expect(on()).toBe(false);
    // A layout whose A key types another letter: the key's place decides.
    fireEvent.keyDown(view.field, { key: "ф", code: "KeyA", shiftKey: true, ...chord });
    view.type("which are left?");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("which are left?", [], "steer", { ask: true });
  });

  it("a typed command is never a question, whatever the switch says", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    const onSubmit = vi.fn();
    const view = mount({ onSubmit, sessionId: "thread-command" });
    fireEvent.click(toggle());
    view.type("/compact");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("/compact", [], "send", undefined);
  });

  it("a message nothing took keeps the switch where he put it", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    // A thread of its own: the words it keeps are remembered as its draft.
    const view = mount({ onSubmit: () => false, sessionId: "thread-kept" });
    fireEvent.click(toggle());
    view.type("is it deployed?");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(on()).toBe(true);
  });

  it("comes back as he left it when the composer mounts again, as his words do", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello(["ask"]));
    const first = mount({ sessionId: "thread-away" });
    fireEvent.click(toggle());
    first.unmount();
    mount({ sessionId: "thread-away" });
    expect(on()).toBe(true);
    // Another thread's composer is on Tell.
    cleanup();
    mount({ sessionId: "thread-other" });
    expect(on()).toBe(false);
  });

  it("a host that does not wrap a question shows no switch and takes no key", () => {
    vi.spyOn(registry, "statusOf").mockReturnValue(hello([]));
    const onSubmit = vi.fn();
    const view = mount({ onSubmit, sessionId: "thread-old-host" });
    expect(document.querySelector("[data-ask-switch]")).toBeNull();
    fireEvent.keyDown(view.field, { key: "A", code: "KeyA", shiftKey: true, ...chord });
    view.type("is it deployed?");
    fireEvent.keyDown(view.field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("is it deployed?", [], "send", undefined);
  });
});
