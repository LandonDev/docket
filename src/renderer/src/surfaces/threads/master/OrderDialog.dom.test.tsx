// @vitest-environment jsdom
/** An order that takes his words: one field, one verb, ⌘↩ sends, a refusal stays. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../../lib/platform", () => ({ IS_MAC: true }));

import { OrderDialog } from "./OrderDialog";
import { eachLabel } from "./boardOrders";

afterEach(cleanup);
const flush = (): Promise<void> => act(() => new Promise((r) => setTimeout(r, 0)));

describe("the order dialog", () => {
  it("a refused send keeps the keyboard in the field with his words, and says the refusal aloud", async () => {
    let refuse: (err: Error) => void = () => {};
    const onSend = vi.fn(() => new Promise<void>((_resolve, reject) => (refuse = reject)));
    render(<OrderDialog title="Start another like Home" label="Task" confirmLabel={() => "Start"} required onSend={onSend} onClose={() => {}} />);
    const field = (await screen.findByRole("textbox", { name: "Task" })) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "One more" } });
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    // While it sends the field is read-only, never disabled: the focus stays where he typed.
    expect(field.readOnly).toBe(true);
    expect(field.disabled).toBe(false);
    expect(document.activeElement).toBe(field);
    await act(async () => refuse(new Error("the master is moving to another host")));
    expect(screen.getByRole("alert").textContent).toBe("The master is moving to another host");
    expect(document.activeElement).toBe(field);
    expect(field.readOnly).toBe(false);
    expect(field.value).toBe("One more");
  });

  it("opens in its field, and ⌘↩ sends what he typed once", async () => {
    const onSend = vi.fn(async () => {});
    const onClose = vi.fn();
    render(<OrderDialog title="Start another like Home" label="Task" confirmLabel={() => "Start"} required onSend={onSend} onClose={onClose} />);
    const field = (await screen.findByRole("textbox", { name: "Task" })) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    // Required and empty: neither the key nor the verb sends.
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(onSend).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Start" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "Plan the watch app" } });
    // A plain Enter is a new line in the field.
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    await flush();
    expect(onSend.mock.calls).toEqual([["Plan the watch app"]]);
  });

  it("a list's verb follows what is typed, and an empty field still sends where it stands for something", async () => {
    const onSend = vi.fn(async () => {});
    render(
      <OrderDialog title="Build each" label="What to build" hint="One per line, or name the set" placeholder="What the master last listed" confirmLabel={(text) => eachLabel("build", text)} onSend={onSend} onClose={() => {}} />,
    );
    const field = (await screen.findByRole("textbox", { name: "What to build" })) as HTMLTextAreaElement;
    expect(field.placeholder).toBe("What the master last listed");
    expect(screen.getByText("One per line, or name the set")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Build each" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(field, { target: { value: "a\nb" } });
    expect(screen.getByRole("button", { name: "Build 2" })).toBeTruthy();
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Build each" }));
    await flush();
    expect(onSend.mock.calls).toEqual([[""]]);
  });
});
