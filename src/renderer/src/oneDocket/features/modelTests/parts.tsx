import { useId, type ReactNode } from "react";
import { CircleAlert, X } from "../../../chrome/icons";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "../../../components/ui/item";
import { SettingSwitch } from "../../../components/setting-switch";
import { Switch } from "../../../components/ui/switch";
import { cn } from "../../../lib/cn";
import { asHarness } from "../../../lib/tcserver/store";
import { modelVendor } from "../../../lib/threads/agents";
import { modelMarkName } from "../../../surfaces/threads/ModelMark";
import type { Mark } from "./judgeKeys";
import { useCatalogName, useCatalogNames } from "./lineup";

/**
 * A model's plain name ("Fable 5.2"), never its id: the window's own word for it, else the label a catalog gave
 * (a model only another computer serves is in no list of this window's).
 */
export function useModelName(provider: string, model: string): string {
  const own = modelMarkName(provider, model);
  const read = useCatalogName(provider, model, own === model);
  return own === model ? (read ?? own) : own;
}

/** `useModelName` for a line that names several: the rows beside it ask the catalogs, and this reads what they answered. */
export function useModelNamer(): (provider: string, model: string) => string {
  const read = useCatalogNames();
  return (provider, model) => {
    const own = modelMarkName(provider, model);
    return own === model ? (read(provider, model) ?? own) : own;
  };
}

/** A model as the page names it: the provider's mark and the model's plain name. */
export function ModelName({ provider, model, className }: { provider: string; model: string; className?: string }) {
  const name = useModelName(provider, model);
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 whitespace-nowrap", className)}>
      <HarnessIcon harness={modelVendor(provider, model) ?? asHarness(provider)} className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

/**
 * One switch of his on a row: its name at the start, the switch at the end, and under the name the line that says
 * what it does, read whole (never cut). `FieldRow`'s shape, with a description that wraps. `setting` is a setting
 * kept as he flips it (`SettingSwitch`: its cue, and the thumb back where the host refuses); else a form's choice.
 */
export function SwitchRow({
  label,
  description,
  checked,
  setting = false,
  onCheckedChange,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  setting?: boolean;
  onCheckedChange: (on: boolean) => void | Promise<unknown>;
}) {
  const id = useId();
  const lineId = `${id}-line`;
  return (
    // No padding or edge of its own: the dialog's 16px between fields, or the popover's inset, is the room round it,
    // and its name starts on the same edge as the labels above it.
    <Item size="sm" className="items-start border-0 p-0">
      <ItemContent className="min-w-0">
        <ItemTitle id={id}>{label}</ItemTitle>
        {description ? (
          <ItemDescription id={lineId} className="line-clamp-none text-pretty">
            {description}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {/* The switch sits on the name's line (18px in a 20px line), whatever the line under it wraps to. */}
      <ItemActions className="shrink-0 py-px">
        {setting ? (
          <SettingSwitch label={label} on={checked} onChange={onCheckedChange} />
        ) : (
          <Switch checked={checked} onCheckedChange={(on) => void onCheckedChange(on)} aria-labelledby={id} aria-describedby={description ? lineId : undefined} />
        )}
      </ItemActions>
    </Item>
  );
}

/** The letter a result wears until Reveal. */
export function LetterTile({ letter, className }: { letter: string; className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground", className)}>
      {letter}
    </span>
  );
}

/** His mark on one result: a rank's numeral (the same numeral twice is a tie), a cross for unusable, a quiet dot for none yet. */
export function RankMark({ mark, failed, className }: { mark: Mark; failed?: boolean; className?: string }) {
  if (mark === "unusable") return <X aria-hidden className={cn("size-3.5 text-muted-foreground", className)} />;
  if (mark)
    return (
      <span
        aria-hidden
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
          mark.rank === 1 ? "bg-primary text-primary-foreground" : "border border-muted-foreground/50 text-foreground",
          className,
        )}
      >
        {mark.rank}
      </span>
    );
  if (failed) return <CircleAlert aria-hidden className={cn("size-3.5 text-destructive", className)} />;
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full bg-border", className)} />;
}

/** What a mark says to a screen reader. */
export const markWords = (mark: Mark, failed: boolean): string =>
  mark === "unusable" ? "unusable" : mark ? `ranked ${mark.rank}` : failed ? "did not finish, not ranked" : "not ranked";

/** Tokens as a short number: "840k", "1.2M". */
export function tokenWords(tokens: { input: number; output: number } | null): string {
  if (!tokens) return "";
  const n = tokens.input + tokens.output;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M tokens`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k tokens`;
  return `${n} tokens`;
}

/** Worked time in whole minutes: "22 min", "1 hr 10 min". */
export function minutesWords(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} hr ${m % 60} min` : `${h} hr`;
}
