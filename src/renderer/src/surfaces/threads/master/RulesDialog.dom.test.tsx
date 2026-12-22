// @vitest-environment jsdom
/** The rules dialog keeps land first: its row has no Up, Down or Remove, and nothing moves above it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// "Add a step…" as a plain select, so a test picks Shell command without the lazy popup.
vi.mock("../../../components/choice-select", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../components/choice-select")>()),
  ChoiceSelect: ({ label, options, onChange }: { label: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) => (
    <select aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
// The model picker as two plain buttons: one picks Opus 5.5, one sets the effort to max.
vi.mock("../../../chrome/ModelPicker", () => ({
  ModelPicker: ({ model, defaultOpen, providers, onChange, settings }: { model: string; defaultOpen?: boolean; providers?: readonly string[]; onChange: (harness: string, model: string) => void; settings: { values: Record<string, string>; onChange: (values: Record<string, string>) => void } }) => (
    <span data-picker={model} data-open={defaultOpen ? "" : undefined} data-providers={providers?.join(",")} data-effort={settings.values.effort} data-context={settings.values.context}>
      <button type="button" onClick={() => onChange("claude", "claude-opus-5-5")}>Pick Opus</button>
      <button type="button" onClick={() => settings.onChange({ ...settings.values, effort: "max" })}>Effort max</button>
    </span>
  ),
}));
import { DEFAULT_STANDING, effectiveStanding, ownAfterEdit, type EffectiveRules, type StandingRules } from "@server/shared/standingRules";
import { RulesDialog, type StandingProps } from "./RulesDialog";
import type { Rules } from "./useMasterModel";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const rules = (steps: Rules["steps"]): Rules => ({ land: "as-they-finish", then: "notify", steps }) as Rules;
const ids = () => [...document.querySelectorAll("[data-rule-step]")].map((row) => row.getAttribute("data-rule-step"));

describe("RulesDialog", () => {
  it("draws land first with no move or remove controls, and the next row cannot move above it", () => {
    render(
      <RulesDialog
        rules={rules([
          { id: "gate", name: "Gate", kind: "gate" },
          { id: "land", name: "Land", kind: "land" },
          { id: "release", name: "Release", kind: "release" },
        ])}
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(ids()).toEqual(["land", "gate", "release"]);
    const land = document.querySelector('[data-rule-step="land"]')!;
    expect(land.querySelectorAll("button")).toHaveLength(0);
    expect((screen.getByRole("button", { name: "Move Gate up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move Release up" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Remove Land" })).toBeNull();
  });

  it("names Then's choice in the foot's words: Notify you", () => {
    render(<RulesDialog rules={rules([{ id: "land", name: "Land", kind: "land" }])} onClose={() => {}} onSave={async () => {}} />);
    expect(screen.getByText("Notify you")).toBeTruthy();
    expect(screen.queryByText("Notify me")).toBeNull();
  });

  it("a shell step's fields are labelled Name, Folder and Command, with examples or the default as placeholders", () => {
    render(<RulesDialog rules={rules([{ id: "land", name: "Land", kind: "land" }])} onClose={() => {}} onSave={async () => {}} />);
    fireEvent.change(screen.getByLabelText("Add a step"), { target: { value: "shell" } });
    for (const name of ["Name", "Folder", "Command"]) {
      expect(screen.getByText(name).tagName).toBe("LABEL");
      expect(screen.getByLabelText(name)).toBeTruthy();
    }
    expect(screen.getByLabelText("Name").getAttribute("placeholder")).toBe("Smoke test");
    expect(screen.getByLabelText("Command").getAttribute("placeholder")).not.toMatch(/exit|,/);
    expect(screen.getByText("Passes when it exits with 0")).toBeTruthy();
  });

  it("holds Save while a shell step is drafted, and Enter in its Command adds the step", () => {
    const onSave = vi.fn(async () => {});
    render(<RulesDialog rules={rules([{ id: "land", name: "Land", kind: "land" }])} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Add a step"), { target: { value: "shell" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Lint" } });
    fireEvent.change(screen.getByLabelText("Command"), { target: { value: "bun run lint" } });
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("Command"), { key: "Enter" });
    expect(onSave).not.toHaveBeenCalled();
    expect(document.querySelector("[data-shell-draft]")).toBeNull();
    expect(document.querySelector('[data-rule-kind="shell"]')).toBeTruthy();
  });

  it("a draft shell step is dropped by Discard, so the dialog keeps one Cancel; its Folder is in the code font only once it holds a path", () => {
    render(<RulesDialog rules={rules([{ id: "land", name: "Land", kind: "land" }])} onClose={() => {}} onSave={async () => {}} />);
    fireEvent.change(screen.getByLabelText("Add a step"), { target: { value: "shell" } });
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    const folder = screen.getByLabelText("Folder");
    expect(folder.className).not.toContain("font-mono");
    fireEvent.change(folder, { target: { value: "ios" } });
    expect(screen.getByLabelText("Folder").className).toContain("font-mono");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(document.querySelector("[data-shell-draft]")).toBeNull();
  });

  it("under 26rem a step's detail takes its own line under the name, move and remove kept on the first", () => {
    render(
      <RulesDialog
        rules={rules([
          { id: "land", name: "Land", kind: "land" },
          { id: "gate", name: "Gate", kind: "gate" },
        ])}
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(screen.getByRole("list", { name: "Steps" }).className).toContain("@container/steps");
    const gate = document.querySelector('[data-rule-step="gate"]')!;
    expect(gate.className).toContain("@max-[26rem]/steps:flex-wrap");
    const detail = gate.querySelector("[data-slot=item-content]")!;
    expect(detail.className).toContain("@max-[26rem]/steps:order-last");
    expect(detail.className).toContain("@max-[26rem]/steps:basis-full");
    expect(detail.querySelector("[data-rule-line]")!.className).toContain("@max-[26rem]/steps:whitespace-normal");
    expect(gate.querySelector("[data-slot=item-actions]")!.className).toContain("@max-[26rem]/steps:ms-auto");
  });
});

const OPUS = { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: true } as const;
const FABLE = { provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: true } as const;
const MASTER = { environmentId: "local", provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: true } as StandingProps["master"];
const LAND = rules([{ id: "land", name: "Land", kind: "land" }]);

/** The dialog's standing rules, with what a save writes on the master's row (`own` is what the row held). */
function standing(over: Partial<StandingProps> = {}, own: StandingRules | null = null) {
  const saved: (StandingRules | null)[] = [];
  const inherited = over.inherited ?? DEFAULT_STANDING;
  const props: StandingProps = { inherited, effective: DEFAULT_STANDING, master: MASTER, onSave: async (edited, opened) => void saved.push(ownAfterEdit(own, inherited, opened, edited)), ...over };
  return { props, saved };
}
const part = (name: "threads" | "done") => document.querySelector<HTMLElement>(`[data-rules-part="${name}"]`)!;
const role = (name: string) => document.querySelector<HTMLElement>(`[data-rule-role="${name}"]`)!;
const save = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await new Promise((r) => setTimeout(r, 0));
};

describe("RulesDialog: the master's standing rules", () => {
  it("with both parts it is Batch rules under two tabs, opens on Threads, and the other part holds its room unseen and out of reach", () => {
    const s = standing();
    render(<RulesDialog rules={LAND} onSave={async () => {}} standing={s.props} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "Batch rules" })).toBeTruthy();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Threads", "When done"]);
    expect(part("threads").hasAttribute("inert")).toBe(false);
    expect(part("done").hasAttribute("inert")).toBe(true);
    expect(part("done").className).toContain("invisible");
    fireEvent.click(screen.getByRole("tab", { name: "When done" }));
    expect(part("threads").hasAttribute("inert")).toBe(true);
    expect(part("done").className).not.toContain("invisible");
  });

  it("the board's Edit opens it on the steps", () => {
    render(<RulesDialog rules={LAND} onSave={async () => {}} standing={standing().props} tab="done" onClose={() => {}} />);
    expect(part("done").hasAttribute("inert")).toBe(false);
  });

  it("with the steps alone it is the old dialog, and with the standing rules alone it has no tabs", () => {
    const { unmount } = render(<RulesDialog rules={LAND} onSave={async () => {}} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "When the threads are done" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    unmount();
    render(<RulesDialog standing={standing().props} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "Batch rules" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText("Model for each role")).toBeTruthy();
    expect(screen.queryByText("Steps, in order")).toBeNull();
  });

  it("opens on the defaults: no model for any role, two rounds at Opus 9 and Sol 8, touched tests, no questions", () => {
    render(<RulesDialog standing={standing().props} onClose={() => {}} />);
    expect(screen.getAllByRole("button", { name: /^Set the .* model$/ })).toHaveLength(5);
    expect(screen.getByRole("button", { name: "2", pressed: true })).toBeTruthy();
    expect((screen.getByLabelText("Opus pass score") as HTMLInputElement).value).toBe("9");
    expect((screen.getByLabelText("Sol pass score") as HTMLInputElement).value).toBe("8");
    expect(screen.getByRole("button", { name: "Touched", pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Never", pressed: true })).toBeTruthy();
    expect((screen.getByLabelText("Standing lines") as HTMLTextAreaElement).value).toBe("");
  });

  it("Save writes only what changed against the rules above, and leaves the steps alone", async () => {
    const s = standing();
    const steps = vi.fn(async () => {});
    render(<RulesDialog rules={LAND} onSave={steps} standing={s.props} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Whole suite" }));
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    fireEvent.change(screen.getByLabelText("Standing lines"), { target: { value: "Skip Muse in council.\n\n  Use Kobra. " } });
    await save();
    expect(s.saved).toEqual([{ review: { opus: 9, sol: 8, rounds: 3 }, tests: "suite", lines: ["Skip Muse in council.", "Use Kobra."] }]);
    expect(steps).not.toHaveBeenCalled();
  });

  it("each part is written only when he changed it: the steps as they opened never go again, whichever part is showing", async () => {
    const s = standing();
    const steps = vi.fn(async () => {});
    const { unmount } = render(<RulesDialog rules={LAND} onSave={steps} standing={s.props} onClose={() => {}} />);
    await save();
    expect(s.saved).toEqual([]);
    expect(steps).not.toHaveBeenCalled();
    unmount();
    // On When done with nothing changed: no write, so the host does not run the batch's end again.
    const again = render(<RulesDialog rules={LAND} onSave={steps} standing={s.props} tab="done" onClose={() => {}} />);
    await save();
    expect(steps).not.toHaveBeenCalled();
    again.unmount();
    render(<RulesDialog rules={LAND} onSave={steps} standing={s.props} tab="done" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Archive the threads" }));
    await save();
    // Only the field he changed goes: the host keeps the rest, the step list included.
    expect(steps.mock.calls).toEqual([[{ then: "archive-children" }]]);
    expect(s.saved).toEqual([]);
  });

  it("the steps alone, as a host from before the standing rules shows them: a Save that changed nothing sends nothing; one that changed a field sends the whole list (R1-S2)", async () => {
    const steps = vi.fn(async () => {});
    const { unmount } = render(<RulesDialog rules={LAND} onSave={steps} onClose={() => {}} />);
    await save();
    // Every write runs the batch's end again on the host: checking the rules must not.
    expect(steps).not.toHaveBeenCalled();
    unmount();
    render(<RulesDialog rules={LAND} onSave={steps} tab="done" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Archive the threads" }));
    await save();
    // An older host takes the whole list.
    expect(steps.mock.calls).toEqual([[expect.objectContaining({ steps: LAND.steps, then: "archive-children" })]]);
  });

  it("a change the master makes while the dialog is open is not his edit: Save does not write the old steps over it", async () => {
    const s = standing();
    const steps = vi.fn(async () => {});
    const { rerender } = render(<RulesDialog rules={LAND} onSave={steps} standing={s.props} onClose={() => {}} />);
    // The master rewrites the steps, and its rules, under the open dialog.
    rerender(<RulesDialog rules={rules([{ id: "land", name: "Land", kind: "land" }, { id: "gate", name: "Gate", kind: "gate" }])} onSave={steps} standing={{ ...s.props, effective: { ...DEFAULT_STANDING, tests: "suite" } }} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    await save();
    expect(steps).not.toHaveBeenCalled();
    // Only the field he touched is written; the master's own change is not undone.
    expect(s.saved).toEqual([{ ask: "interview" }]);
  });

  it("a change to Then alone never sends the step list back, whatever the master did to it meanwhile", async () => {
    const steps = vi.fn(async () => {});
    const withDeploy = rules([{ id: "land", name: "Land", kind: "land" }, { id: "deploy", name: "Deploy", kind: "deploy" }]);
    const { rerender } = render(<RulesDialog rules={withDeploy} onSave={steps} standing={standing().props} tab="done" onClose={() => {}} />);
    // The master drops the deploy step under the open dialog.
    rerender(<RulesDialog rules={LAND} onSave={steps} standing={standing().props} tab="done" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Archive the threads" }));
    await save();
    expect(steps.mock.calls).toEqual([[{ then: "archive-children" }]]);
  });

  it("a fault on the part out of sight does not grey Save: a press goes to it; one on the part in sight holds Save", async () => {
    const s = standing();
    render(<RulesDialog rules={LAND} onSave={async () => {}} standing={s.props} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Opus pass score"), { target: { value: "12" } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "When done" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    await save();
    expect(part("threads").hasAttribute("inert")).toBe(false);
    expect(s.saved).toEqual([]);
  });

  it("when the rules saved and the steps did not, the line says which, and a second Save sends the steps alone", async () => {
    const s = standing();
    let refuse = true;
    const steps = vi.fn(async () => {
      if (refuse) throw new Error("refused: two gate steps; one per built-in kind");
    });
    render(<RulesDialog rules={LAND} onSave={steps} standing={s.props} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    fireEvent.click(screen.getByRole("tab", { name: "When done" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive the threads" }));
    await save();
    expect(document.querySelector(".text-destructive")!.textContent).toMatch(/^The threads' rules were saved\. The steps were not: /);
    refuse = false;
    // What he changes on Threads while he sorts the steps out is written too, against what the first Save wrote.
    fireEvent.click(screen.getByRole("tab", { name: "Threads" }));
    fireEvent.click(screen.getByRole("button", { name: "Whole suite" }));
    await save();
    expect(s.saved).toEqual([{ ask: "interview" }, { tests: "suite" }]);
    expect(steps).toHaveBeenCalledTimes(2);
  });

  it("a step name with spaces around it is not his edit, and a summary he emptied goes as none", async () => {
    const steps = vi.fn(async () => {});
    const padded = { ...rules([{ id: "land", name: "Land", kind: "land" }, { id: "gate", name: " Gate ", kind: "gate" }]), summary: "Ship it" } as Rules;
    const s = standing();
    render(<RulesDialog rules={padded} onSave={steps} standing={s.props} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    fireEvent.click(screen.getByRole("tab", { name: "When done" }));
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "" } });
    await save();
    // The untouched list stays with the host; the emptied summary is sent as "", which the host reads as none.
    expect(steps.mock.calls).toEqual([[{ summary: "" }]]);
    expect(s.saved).toEqual([{ ask: "interview" }]);
  });

  it("a host that starts keeping the rules under the open dialog gives the Threads part its form", () => {
    const { rerender } = render(<RulesDialog rules={LAND} onSave={async () => {}} onClose={() => {}} />);
    expect(screen.queryByText("Model for each role")).toBeNull();
    rerender(<RulesDialog rules={LAND} onSave={async () => {}} standing={standing().props} onClose={() => {}} />);
    expect(screen.getByText("Model for each role")).toBeTruthy();
  });

  it("more lines than the host keeps mark the field and hold Save", () => {
    render(<RulesDialog standing={standing().props} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Standing lines"), { target: { value: Array.from({ length: 25 }, (_, i) => `rule ${i}`).join("\n") } });
    expect(screen.getByText("At most 24 lines")).toBeTruthy();
    expect(screen.getByLabelText("Standing lines").getAttribute("aria-invalid")).toBe("true");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Set a model gives the row the master's own model and opens its picker; a pick and its effort are kept", async () => {
    const s = standing();
    render(<RulesDialog standing={s.props} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Set the implementer model" }));
    const picker = role("implementer").querySelector<HTMLElement>("[data-picker]")!;
    expect(picker.hasAttribute("data-open")).toBe(true);
    expect(picker.dataset.effort).toBe("high");
    expect(picker.dataset.context).toBe("1m");
    fireEvent.click(role("implementer").querySelector<HTMLElement>("button")!);
    fireEvent.click(screen.getByRole("button", { name: "Effort max" }));
    await save();
    expect(s.saved).toEqual([{ recipe: { implementer: { provider: "claude", model: "claude-opus-5-5", reasoning: "max", context1m: true } } }]);
  });

  it("Clear takes a row off the recipe", async () => {
    const effective: EffectiveRules = effectiveStanding([{ recipe: { planner: FABLE, implementer: OPUS } }]);
    const s = standing({ effective }, { recipe: { planner: FABLE, implementer: OPUS } });
    render(<RulesDialog standing={s.props} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear the planner model" }));
    // Focus stays in the row: on the button that stands where Clear was.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Set the planner model" }));
    await save();
    expect(s.saved).toEqual([{ recipe: { implementer: OPUS } }]);
  });

  it("a sub-master opens on its master's rules: a row from above has no Clear, and clearing its own row puts that one back", async () => {
    const inherited = effectiveStanding([{ recipe: { planner: FABLE, implementer: OPUS }, tests: "suite" }]);
    const effective = effectiveStanding([{ recipe: { planner: FABLE, implementer: OPUS }, tests: "suite" }, { recipe: { implementer: FABLE } }]);
    const s = standing({ inherited, effective }, { recipe: { implementer: FABLE } });
    render(<RulesDialog standing={s.props} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "Clear the planner model" })).toBeNull();
    expect(screen.getByRole("button", { name: "Whole suite", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the implementer model" }));
    expect(role("implementer").querySelector("[data-picker]")!.getAttribute("data-picker")).toContain("opus");
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    await save();
    // Its own override is gone and only the new choice is kept: the rest goes on following the master above.
    expect(s.saved).toEqual([{ ask: "interview" }]);
  });

  it("a model the master's host does not list is named as the row holds it, never as the nearest one", () => {
    const effective = effectiveStanding([{ recipe: { computer: { model: "some-far-model", reasoning: "high" } } }]);
    render(<RulesDialog standing={standing({ effective }).props} onClose={() => {}} />);
    const row = role("computer");
    expect(row.querySelector("[data-picker]")).toBeNull();
    expect(row.textContent).toContain("some-far-model");
    expect(row.textContent).toContain("High");
    expect(screen.getByRole("button", { name: "Clear the mac and computer use model" })).toBeTruthy();
    // It names no provider, so it draws no provider's mark: the master's own would be a wrong one.
    const named = () => role("computer").querySelector('[data-role-model="named"]')!;
    expect(named().firstElementChild!.textContent).toBe("some-far-model");
    cleanup();
    // One that names its provider keeps that provider's mark before its name, as the rows beside it do.
    const withProvider = effectiveStanding([{ recipe: { computer: { provider: "codex", model: "some-far-model", reasoning: "high" } } }]);
    render(<RulesDialog standing={standing({ effective: withProvider }).props} onClose={() => {}} />);
    expect(named().firstElementChild!.textContent).toBe("");
    expect(named().firstElementChild!.getAttribute("class")).toContain("size-3.5");
    expect(named().children[1].textContent).toBe("some-far-model (Codex)");
  });

  it("a row that is the master above's own has no Clear, listed on this host or not; each picker is named by its role", () => {
    const above = effectiveStanding([{ recipe: { planner: FABLE, computer: { model: "some-far-model", reasoning: "high" } } }]);
    render(<RulesDialog standing={standing({ inherited: above, effective: above }).props} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "Clear the mac and computer use model" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear the planner model" })).toBeNull();
    expect(screen.getByRole("group", { name: "Planner" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Mac and computer use" })).toBeTruthy();
  });

  it("a score that is no number from 0 to 10 marks its field and holds Save; with no rounds the scores rest", async () => {
    const s = standing();
    render(<RulesDialog standing={s.props} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Opus pass score"), { target: { value: "12" } });
    expect(screen.getByLabelText("Opus pass score").getAttribute("aria-invalid")).toBe("true");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "None" }));
    expect((screen.getByLabelText("Opus pass score") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByLabelText("Opus pass score").getAttribute("aria-invalid")).toBeNull();
    await save();
    expect(s.saved).toEqual([{ review: { opus: 9, sol: 8, rounds: 0 } }]);
  });

  it("a job's master sets its reviews and tests as any does, and its pickers offer Work's providers alone", () => {
    const effective = effectiveStanding([{ recipe: { research: OPUS } }]);
    render(<RulesDialog standing={standing({ work: true, effective }).props} onClose={() => {}} />);
    for (const label of ["Review rounds", "Pass scores", "Tests", "Questions to you", "Model for each role"]) expect(screen.getByText(label)).toBeTruthy();
    expect(role("research").querySelector("[data-picker]")!.getAttribute("data-providers")).toBe("claude,codex,muse,antigravity");
  });

  it("whether a run plan asks him first is one row, off by default, where the host keeps it", async () => {
    const s = standing();
    const { unmount } = render(<RulesDialog standing={s.props} onClose={() => {}} />);
    expect(screen.queryByText("Run plan")).toBeNull();
    unmount();
    render(<RulesDialog standing={{ ...s.props, plans: "starts" }} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Starts by itself", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Asks you first" }));
    await save();
    expect(s.saved).toEqual([{ askPlan: true }]);
  });

  it("opened ahead of the steps, the standing rules save alone and the steps take their place when they land", async () => {
    const s = standing();
    const steps = vi.fn(async () => {});
    const { rerender } = render(<RulesDialog rules={null} loading onSave={steps} standing={s.props} onClose={() => {}} />);
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(part("done").querySelector("[data-region]")!.getAttribute("aria-busy")).toBe("true");
    // On the part still loading there is nothing to save yet: Save rests.
    fireEvent.click(screen.getByRole("tab", { name: "When done" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Threads" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    rerender(<RulesDialog rules={LAND} onSave={steps} standing={s.props} onClose={() => {}} />);
    expect(part("done").querySelector('[data-rule-step="land"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    await save();
    expect(s.saved).toEqual([{ ask: "interview" }]);
    expect(steps).not.toHaveBeenCalled();
  });

  it("a refused save is the dialog's red line and it stays open", async () => {
    const closed = vi.fn();
    const s = standing({ onSave: async () => Promise.reject(new Error("refused: this key may not change a thread")) });
    // The tabs and their parts are tied, and focus opens on the part's tab.
    render(<RulesDialog standing={s.props} onClose={closed} />);
    fireEvent.click(screen.getByRole("button", { name: "Allowed" }));
    await save();
    expect(document.querySelector(".text-destructive")).toBeTruthy();
    expect(closed).not.toHaveBeenCalled();
  });
});
