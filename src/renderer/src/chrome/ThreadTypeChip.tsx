import { ROW_CONTROL } from "./composerRow";
import type { ThreadType } from "../lib/tcserver/types";
import { ColdSelectTrigger, usePendingOpen, useSelectBody } from "../components/lazy-select";
import { THREAD_LABELS } from "../surfaces/threads/threadTypes";
import { TypeGlyph } from "../surfaces/threads/TypeGlyph";

export type ThreadTypeChipProps = {
  value: ThreadType;
  onChange: (type: ThreadType) => void;
  onClose?: () => void;
  /** A Work thread or draft: only the types Work takes are offered. */
  work?: boolean;
  /** The types offered, when not every one: the draft row's other types (chrome/DraftType.tsx). A value
   *  outside them reads "Other", so the control names what it holds only when it holds one. */
  types?: readonly ThreadType[];
};

/** The trigger's name for a reader: the whole list's; or the rest's, with the type it holds when it holds one. */
export const typeChipLabel = (types?: readonly ThreadType[], value?: ThreadType): string =>
  !types ? "Thread type" : value && types.includes(value) ? `Thread type: ${THREAD_LABELS[value]}` : "Other thread types";

/** The draft row's 24px box, as its other pickers: the select's `sm` 28px
 *  steps down to `h-6`, and the glyph sits 4px from its word (the trigger's
 *  own gap, and the value's inside the real select). */
export const THREAD_TYPE_TRIGGER = `${ROW_CONTROL} shrink-0 gap-1 border-transparent px-1.5 py-0 data-[size=sm]:h-6 *:data-[slot=select-value]:gap-1 [&>svg]:size-3`;

/** The trigger's classes: a control that holds one of its own few types reads as chosen, in the foreground. */
export const typeChipClass = ({ value, types }: Pick<ThreadTypeChipProps, "value" | "types">): string =>
  types?.includes(value) ? `${THREAD_TYPE_TRIGGER} text-foreground` : THREAD_TYPE_TRIGGER;

/** The trigger's value: the type's glyph and name, or "Other" while the value is none of `types`. Beside the
 *  draft's switch a held type gives its name up in a narrow row (under 24rem, as the host's name does) and keeps
 *  its glyph; the trigger's label still says it. */
export function ThreadTypeValue({ value, types }: { value: ThreadType; types?: readonly ThreadType[] }) {
  if (types && !types.includes(value)) return <>Other</>;
  return (
    <>
      <TypeGlyph type={value} className="size-3.5" />
      {types ? <span className="@max-[24rem]/draft-row:hidden">{THREAD_LABELS[value]}</span> : THREAD_LABELS[value]}
    </>
  );
}

/** What kind of thread this is, in the composer's top row: a select of
 *  the thread types, each with its hint under its name. Closing hands the
 *  focus back to the composer through `onClose`. The select itself is
 *  `ThreadTypeSelect` in the select chunk (chrome/composerSelects.tsx);
 *  until it lands this is its trigger alone (components/lazy-select.tsx). */
export function ThreadTypeChip(props: ThreadTypeChipProps) {
  const B = useSelectBody();
  const [pending, open] = usePendingOpen();
  if (B) return <B.ThreadTypeSelect {...props} defaultOpen={pending} />;
  return (
    <ColdSelectTrigger size="sm" aria-label={typeChipLabel(props.types, props.value)} data-thread-type-picker className={typeChipClass(props)} onOpen={open}>
      <ThreadTypeValue value={props.value} types={props.types} />
    </ColdSelectTrigger>
  );
}
