import { useRef } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { PICKER_RUNTIME_MODES, RUNTIME_MODE_HINT, RUNTIME_MODE_LABEL, shownRuntimeMode, type RuntimeMode } from "../lib/session";
import type { ThreadType } from "../lib/tcserver/types";
import { THREAD_LABELS, threadHintFor, threadTypesFor } from "../surfaces/threads/threadTypes";
import { TypeGlyph } from "../surfaces/threads/TypeGlyph";
import { ACCESS_ICONS, AccessValue, accessTriggerClass, type AccessPickerProps } from "./AccessPicker";
import { ROW_SELECT_TRIGGER, type RowSelectProps } from "./ModelSettings";
import { ThreadTypeValue, typeChipClass, typeChipLabel, type ThreadTypeChipProps } from "./ThreadTypeChip";

/**
 * The composer's selects on Base UI's select, in the select chunk
 * (surfaces/chunks.ts `selectChunk`, components/select-body.ts). Their
 * light wrappers (AccessPicker, ThreadTypeChip, ModelSettings' RowSelect)
 * draw the same trigger until this lands; `defaultOpen` opens one whose
 * cold trigger was clicked.
 */

type Opens = { defaultOpen?: boolean };

const ACCESS_ITEMS = PICKER_RUNTIME_MODES.map((mode) => ({ value: mode, label: RUNTIME_MODE_LABEL[mode] }));

export function AccessPickerSelect({ value: stored, onChange, onClose, quiet = false, modes = PICKER_RUNTIME_MODES, disabled, defaultOpen }: AccessPickerProps & Opens) {
  const value = shownRuntimeMode(stored);
  const toField = useRef(false);
  return (
    <Select
      disabled={disabled}
      items={modes === PICKER_RUNTIME_MODES ? ACCESS_ITEMS : ACCESS_ITEMS.filter((item) => modes.includes(item.value))}
      value={value}
      defaultOpen={defaultOpen}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next as RuntimeMode);
      }}
      onOpenChange={(open, details) => {
        toField.current = !open && details.reason === "item-press" && !!onClose;
        if (toField.current) onClose?.();
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={<SelectTrigger size="sm" aria-label={`Permission mode: ${RUNTIME_MODE_LABEL[value]}`} className={accessTriggerClass(quiet)} />}
        >
          <SelectValue>
            <AccessValue value={value} />
          </SelectValue>
        </TooltipTrigger>
        <TooltipContent>Permission mode: {RUNTIME_MODE_LABEL[value]}</TooltipContent>
      </Tooltip>
      {/* After a pick the composer takes the focus back itself, so the trigger must not. */}
      <SelectContent
        side="top"
        align="end"
        alignItemWithTrigger={false}
        data-access-picker
        finalFocus={() => !toField.current}
        className="w-72 p-1"
      >
        {modes.map((mode) => {
          const ModeIcon = ACCESS_ICONS[mode];
          return (
            <SelectItem key={mode} value={mode} label={RUNTIME_MODE_LABEL[mode]} className="items-start py-1.5">
              <ModeIcon className="mt-0.5 size-3.5 text-muted-foreground" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span>{RUNTIME_MODE_LABEL[mode]}</span>
                <span className="whitespace-normal text-xs text-muted-foreground">{RUNTIME_MODE_HINT[mode]}</span>
              </span>
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

const typeItems = (types: readonly ThreadType[]) => types.map((type) => ({ value: type, label: THREAD_LABELS[type] }));
const TYPE_ITEMS = typeItems(threadTypesFor(false));
const WORK_TYPE_ITEMS = typeItems(threadTypesFor(true));

export function ThreadTypeSelect({ value, onChange, onClose, defaultOpen, work = false, types }: ThreadTypeChipProps & Opens) {
  const offered = types ?? threadTypesFor(work);
  return (
    <Select
      items={types ? typeItems(types) : work ? WORK_TYPE_ITEMS : TYPE_ITEMS}
      // A value the list does not hold (a chat, beside the draft's other types) is no item's: nothing reads chosen.
      value={offered.includes(value) ? value : null}
      defaultOpen={defaultOpen}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next as ThreadType);
      }}
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
    >
      <SelectTrigger size="sm" aria-label={typeChipLabel(types, value)} data-thread-type-picker className={typeChipClass({ value, types })}>
        <SelectValue>
          <ThreadTypeValue value={value} types={types} />
        </SelectValue>
      </SelectTrigger>
      {/* The composer takes the focus back itself, so the trigger must not. */}
      <SelectContent align="start" data-thread-type-picker finalFocus={onClose ? false : undefined} className="w-72 p-1">
        {offered.map((type) => (
          <SelectItem key={type} value={type} label={THREAD_LABELS[type]} className="items-start py-1.5">
            <TypeGlyph type={type} className="mt-0.5 size-3.5" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span>{THREAD_LABELS[type]}</span>
              <span className="whitespace-normal text-xs text-muted-foreground">{threadHintFor(type, work)}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SettingSelect({ label, value, options, onChange, defaultOpen }: RowSelectProps & Opens) {
  return (
    <Select
      items={options}
      value={value}
      defaultOpen={defaultOpen}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next as string);
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className={ROW_SELECT_TRIGGER}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="min-w-28 p-1">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.note ? (
              <span className="flex flex-col">
                {option.label}
                <span className="text-xs text-muted-foreground">{option.note}</span>
              </span>
            ) : (
              option.label
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
