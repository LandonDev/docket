import { useId } from "react";
import type { BatchStepKind, BatchStepSpec } from "@server/shared/contract-batch";
import { Field } from "../../../chrome/DialogField";
import { ChevronDown, ChevronUp, X } from "../../../chrome/icons";
import { ChoiceSelect } from "../../../components/choice-select";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Item, ItemActions, ItemContent } from "../../../components/ui/item";
import { cn } from "../../../lib/cn";
import { addableKinds, addStep, moveStep, pinned, removeStep, renameStep, shellDraftValid, stepLine, type ShellDraft } from "./rulesEdit";

const NO_KIND = "";
const sameWords = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A list of steps in order, edited in place: a name each, move and remove, and the add menu with its shell-step
 * form. The batch's rules dialog and a project's ship steps (One Docket) share it.
 */
export function StepList({
  steps,
  setSteps,
  shell,
  setShell,
}: {
  steps: BatchStepSpec[];
  setSteps: (steps: BatchStepSpec[]) => void;
  shell: ShellDraft | null;
  setShell: (shell: ShellDraft | null) => void;
}) {
  const headingId = useId();
  const pickKind = (kind: string) => {
    if (kind === NO_KIND) return;
    if (kind === "shell") setShell({ name: "", run: "", cwd: "" });
    else setSteps(addStep(steps, kind as BatchStepKind));
  };
  const addShell = () => {
    if (!shell || !shellDraftValid(shell)) return;
    setSteps(addStep(steps, "shell", shell));
    setShell(null);
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h3 id={headingId} className="text-xs font-medium text-muted-foreground">
        Steps, in order
      </h3>
      {/* Under 26rem the detail takes a line of its own under the name; move and remove stay on the first. */}
      <ol className="@container/steps flex flex-col" aria-label="Steps">
        {steps.map((step, i) => {
          const name = step.name || "step";
          return (
            <Item key={step.id} size="xs" render={<li />} className="flex-nowrap px-0 @max-[26rem]/steps:flex-wrap @max-[26rem]/steps:gap-y-1" data-rule-step={step.id} data-rule-kind={step.kind}>
              <span className="w-4 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              <Input
                aria-label={`Step ${i + 1} name`}
                value={step.name}
                onChange={(e) => setSteps(renameStep(steps, i, e.target.value))}
                placeholder="Name"
                className="h-7 w-40 shrink-0"
              />
              <ItemContent className="min-w-0 @max-[26rem]/steps:order-last @max-[26rem]/steps:basis-full @max-[26rem]/steps:ps-6 @max-[26rem]/steps:empty:hidden">
                {/* What the step does, unless its name already says it word for word. */}
                {sameWords(step.name, stepLine(step)) ? null : (
                  <span className={cn("truncate text-xs text-muted-foreground @max-[26rem]/steps:whitespace-normal @max-[26rem]/steps:break-words", step.kind === "shell" && "font-mono text-xs")} data-rule-line>
                    {stepLine(step)}
                  </span>
                )}
              </ItemContent>
              {pinned(step) ? null : (
                <ItemActions className="gap-0 @max-[26rem]/steps:ms-auto">
                  <Tip label="Move up">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Move ${name} up`}
                      disabled={i === 0 || pinned(steps[i - 1])}
                      onClick={() => setSteps(moveStep(steps, i, -1))}
                    >
                      <ChevronUp />
                    </Button>
                  </Tip>
                  <Tip label="Move down">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Move ${name} down`}
                      disabled={i === steps.length - 1}
                      onClick={() => setSteps(moveStep(steps, i, 1))}
                    >
                      <ChevronDown />
                    </Button>
                  </Tip>
                  <Tip label="Remove">
                    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${name}`} onClick={() => setSteps(removeStep(steps, i))}>
                      <X />
                    </Button>
                  </Tip>
                </ItemActions>
              )}
            </Item>
          );
        })}
      </ol>
      {shell ? (
        <div
          className="mt-1 flex flex-col gap-2"
          data-shell-draft
          // Enter in the draft adds the step; it never submits the dialog's form around it.
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
            e.preventDefault();
            e.stopPropagation();
            addShell();
          }}
        >
          <div className="flex gap-2">
            <Field label="Name" className="w-44 shrink-0">
              <Input value={shell.name} onChange={(e) => setShell({ ...shell, name: e.target.value })} placeholder="Smoke test" autoFocus />
            </Field>
            <Field label="Folder" className="flex-1">
              {/* Empty runs in the project's folder: the placeholder is that default. */}
              <Input value={shell.cwd ?? ""} onChange={(e) => setShell({ ...shell, cwd: e.target.value })} placeholder="The project" className={shell.cwd ? "font-mono text-xs" : undefined} />
            </Field>
          </div>
          <Field label="Command" hint="Passes when it exits with 0">
            <Input value={shell.run} onChange={(e) => setShell({ ...shell, run: e.target.value })} placeholder="bun test" className="font-mono text-xs" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setShell(null)}>
              Discard
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={addShell} disabled={!shellDraftValid(shell)}>
              Add step
            </Button>
          </div>
        </div>
      ) : (
        <ChoiceSelect
          label="Add a step"
          size="sm"
          value={NO_KIND}
          options={[{ value: NO_KIND, label: "Add a step…" }, ...addableKinds(steps)]}
          onChange={pickKind}
          className="mt-1 min-w-40 self-start"
        />
      )}
    </section>
  );
}
