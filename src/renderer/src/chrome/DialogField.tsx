import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { Checkbox } from "@renderer/components/ui/checkbox";
import { Bone, Bones } from "@renderer/components/bones";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@renderer/components/ui/item";
import { cn } from "../lib/cn";

type Control = ReactElement<{ id?: string; "aria-describedby"?: string; "aria-labelledby"?: string; "aria-invalid"?: boolean }>;

/**
 * A labelled field in a dialog or sheet: the 12px muted label, 4px, the
 * control, and an optional hint 2px under it; an `error` takes the hint's
 * place in red and marks the control invalid. The label and the line under
 * it are wired to the control (`id`, `aria-describedby`); `aside` sits at
 * the label line's end (a word count, a link).
 */
export function Field({
  label,
  hint,
  error,
  aside,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: Control;
}) {
  const auto = useId();
  const id = isValidElement(children) ? (children.props.id ?? auto) : auto;
  const hintId = `${id}-hint`;
  const line = error || hint;
  return (
    <div data-slot="dialog-field" className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
        {aside}
      </div>
      {cloneElement(children, {
        id,
        "aria-describedby": line ? hintId : children.props["aria-describedby"],
        ...(error ? { "aria-invalid": true } : {}),
      })}
      {line ? (
        <p id={hintId} className={cn("-mt-0.5 text-xs", error ? "text-destructive" : "text-muted-foreground")}>
          {line}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A choice in a dialog: the label at the row's start, the control (a
 * ToggleGroup, a Select, a Switch) at its end, an optional description
 * under the label and an `error` line in red under that. Rows of one group
 * sit against each other; groups are 16px apart.
 */
export function FieldRow({
  label,
  description,
  error,
  className,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: Control;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <Item size="sm" data-slot="dialog-field-row" className={cn("px-0", className)}>
      <ItemContent className="min-w-0">
        <ItemTitle id={id}>{label}</ItemTitle>
        {description ? <ItemDescription>{description}</ItemDescription> : null}
        {error ? (
          <ItemDescription id={errorId} className="line-clamp-none text-destructive">
            {error}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {/* Never wider than the row: a control that wraps (`ChoiceToggle wrap`) takes its second line inside it. */}
      <ItemActions className="max-w-full shrink-0">
        {cloneElement(children, {
          "aria-labelledby": children.props["aria-labelledby"] ?? id,
          ...(error ? { "aria-describedby": errorId, "aria-invalid": true } : {}),
        })}
      </ItemActions>
    </Item>
  );
}

/** Sample labels for a group's rows while its read is out: a setting's title's length, cycled by row. */
const SAMPLE_FIELD_LABELS = ["Run the checks", "Build the project", "Commit after each turn", "Start the build", "Merge when done"];

/** A bone row: its control's kind, or the label and the line under it the loaded row will have. */
export type FieldBone = "switch" | "select" | "field" | { control: "switch" | "select"; label: string; description?: string };

/**
 * Field rows while their read is out, drawn in bones from the pieces a `FieldRow` is made of: the title holding
 * sample words (or the row's own label) at the row's start, the line under it when the row has one, the control's
 * bone at its end (or, `stacked`, Build's label over a full-width field). The rows are 8px apart as a project's
 * section lays them; `className` sets the gap the loaded rows have where it differs (a dialog whose rows touch:
 * `gap-0`), so nothing moves when they land.
 */
export function FieldBones({ rows, stacked = false, className }: { rows: readonly FieldBone[]; stacked?: boolean; className?: string }) {
  return (
    // The box names the wait; the bones inside it say nothing more (an empty label).
    <div role="status" aria-label="Loading" className="flex flex-col">
      <Bones label="">
        <div className={cn("flex flex-col gap-2", className)}>
          {rows.map((row, i) => {
            const control = typeof row === "string" ? row : row.control;
            const label = typeof row === "string" ? SAMPLE_FIELD_LABELS[i % SAMPLE_FIELD_LABELS.length] : row.label;
            const description = typeof row === "string" ? undefined : row.description;
            return stacked ? (
              <div key={i} data-slot="field-bone" className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{i === 0 ? "Command" : "What it makes"}</span>
                <Bone className="h-8 w-full rounded-lg" />
              </div>
            ) : (
              // A `FieldRow`'s box with no border: Skullet reads any border as paint, and would draw the row as one
              // block. Its 1px is in the padding instead.
              <div key={i} data-slot="field-bone" className="flex w-full items-center gap-2.5 py-[9px]">
                <ItemContent className="min-w-0">
                  <ItemTitle>{label}</ItemTitle>
                  {description ? <ItemDescription>{description}</ItemDescription> : null}
                </ItemContent>
                <ItemActions className="max-w-full shrink-0">
                  <Bone className={control === "switch" ? "h-[18px] w-8 rounded-full" : "h-7 w-40 rounded-md"} />
                </ItemActions>
              </div>
            );
          })}
        </div>
      </Bones>
    </div>
  );
}

/**
 * One decision in a form dialog (clean up the worktree, delete the branch):
 * a Checkbox and its label, never a Switch. The label names the checkbox. A
 * confirm never holds one: a destructive choice with options is a form.
 */
export function CheckRow({
  label,
  checked,
  disabled,
  onCheckedChange,
  className,
}: {
  label: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
}) {
  const id = useId();
  return (
    // The label wraps, read whole (what a confirm removes is never cut); the box sits on its first line, a single line
    // keeping the 28px row it always had (4px over and under a 20px line).
    <label data-slot="dialog-check-row" className={cn("flex min-h-7 items-start gap-2 py-1 text-[13px] leading-5 text-foreground", disabled && "opacity-50", className)}>
      <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} aria-labelledby={id} />
      <span id={id} className="min-w-0 text-pretty">
        {label}
      </span>
    </label>
  );
}
