// @vitest-environment jsdom
/** The gate a poll asks first: name always, the address as he rules, his own questions, at most twelve. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { Gate } from "@shared/work/meet";
import { GateBuilder } from "./GateBuilder";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
afterEach(cleanup);

function Harness({ start, readOnly }: { start: Gate; readOnly?: boolean }) {
  const [gate, setGate] = useState(start);
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <GateBuilder gate={gate} onChange={setGate} confirm={confirm} onConfirm={setConfirm} readOnly={readOnly} />
      <output data-testid="gate">{JSON.stringify(gate)}</output>
    </>
  );
}
const gateNow = (): Gate => JSON.parse(screen.getByTestId("gate").textContent!) as Gate;
const EMPTY: Gate = { email: "required", domains: [], questions: [] };
/** A select's option picked as a pointer picks it. */
async function choose(trigger: HTMLElement, name: string) {
  await act(async () => fireEvent.click(trigger));
  const option = await screen.findByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  });
}
const rowsText = (): string[] => [...document.querySelectorAll("[data-gate-row]")].map((r) => r.textContent!);

describe("the gate builder", () => {
  it("always asks the name, and the address as he rules", () => {
    render(<Harness start={EMPTY} />);
    expect(rowsText()).toEqual(["NameAlways", "EmailRequired"]);
    fireEvent.change(screen.getByLabelText("Only addresses at"), { target: { value: "Example.com, @school.edu" } });
    expect(gateNow().domains).toEqual(["example.com", "school.edu"]);
    expect(screen.getByRole("switch", { name: "Confirm the address with a code" })).toBeTruthy();
  });

  it("writes a question in the dialog, holding a choice to two options, and shows it as a row with its kind", async () => {
    render(<Harness start={EMPTY} />);
    fireEvent.click(screen.getByRole("button", { name: "Add question" }));
    const dialog = await screen.findByRole("dialog", { name: "Add question" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(within(dialog).getByText("Write the question")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Question"), { target: { value: "Which side are you on?" } });
    await choose(within(dialog).getByRole("combobox", { name: "Kind" }), "Choice");
    fireEvent.change(within(dialog).getByLabelText("Choices"), { target: { value: "Players\n\n" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Required" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(within(dialog).getByText("Give at least two choices")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Choices"), { target: { value: "Players\nStaff\nPlayers" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    const [q] = gateNow().questions;
    expect(q).toMatchObject({ label: "Which side are you on?", type: "choice", required: true, options: ["Players", "Staff"] });
    expect(q!.id).toMatch(/^q[a-z0-9]+$/);
    expect(rowsText()).toContain("Which side are you on?Choice, required");
  });

  it("offers a phone number among the kinds, mapped to the contact's phone", async () => {
    render(<Harness start={EMPTY} />);
    fireEvent.click(screen.getByRole("button", { name: "Add question" }));
    const dialog = await screen.findByRole("dialog", { name: "Add question" });
    fireEvent.change(within(dialog).getByLabelText("Question"), { target: { value: "Best number" } });
    await act(async () => fireEvent.click(within(dialog).getByRole("combobox", { name: "Kind" })));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Short answer", "Long answer", "Choice", "Dropdown", "Phone number"]);
    await act(async () => {
      fireEvent.pointerDown(screen.getByRole("option", { name: "Phone number" }), { pointerType: "mouse" });
      fireEvent.click(screen.getByRole("option", { name: "Phone number" }));
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(gateNow().questions[0]).toMatchObject({ type: "phone", maps: "phone", required: false });
  });

  it("edits and removes a question in place", async () => {
    render(<Harness start={{ ...EMPTY, questions: [{ id: "q1", label: "Team", type: "short", required: false }] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Team" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit question" });
    fireEvent.change(within(dialog).getByLabelText("Question"), { target: { value: "Your team" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(gateNow().questions).toEqual([{ id: "q1", label: "Your team", type: "short", required: false }]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Your team" }));
    expect(gateNow().questions).toEqual([]);
  });

  it("holds twelve questions at most: the twelfth takes Add question away", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `q${i}`, label: `Question ${i + 1}`, type: "short" as const, required: false }));
    const { unmount } = render(<Harness start={{ ...EMPTY, questions: eleven }} />);
    expect(screen.getByRole("button", { name: "Add question" })).toBeTruthy();
    unmount();
    render(<Harness start={{ ...EMPTY, questions: [...eleven, { id: "q11", label: "Question 12", type: "short", required: false }] }} />);
    expect(screen.queryByRole("button", { name: "Add question" })).toBeNull();
    expect(screen.getByText("12 questions is the most a poll asks")).toBeTruthy();
  });

  it("asks no domain and no code once the address is not asked", async () => {
    render(<Harness start={EMPTY} />);
    await choose(screen.getByRole("combobox", { name: "Email" }), "Not asked");
    expect(gateNow().email).toBe("off");
    expect(screen.queryByLabelText("Only addresses at")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Confirm the address with a code" })).toBeNull();
  });

  it("shows an open poll's gate as words, with nothing to change", () => {
    render(<Harness readOnly start={{ email: "required", domains: ["example.com"], questions: [{ id: "q1", label: "Team", type: "short", required: true }] }} />);
    expect(rowsText()).toEqual(["NameAlways", "EmailRequired", "TeamShort answer, required"]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/Only addresses at example.com/)).toBeTruthy();
  });
});
