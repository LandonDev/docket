import { CircleAlert, X } from "../../../chrome/icons";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { Kbd } from "../../../components/ui/kbd";
import { cn } from "../../../lib/cn";
import { asHarness } from "../../../lib/tcserver/store";
import { modelVendor } from "../../../lib/threads/agents";
import { modelMarkName } from "../../../surfaces/threads/ModelMark";
import type { Mark } from "./judgeKeys";

/** A model as the page names it: the provider's mark and the model's plain name ("Fable 5.2"), never its id. */
export function ModelName({ provider, model, className }: { provider: string; model: string; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 whitespace-nowrap", className)}>
      <HarnessIcon harness={modelVendor(provider, model) ?? asHarness(provider)} className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{modelMarkName(provider, model)}</span>
    </span>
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

/** Keys he can press, as caps and their words on one muted line. */
export function Keys({ keys, className }: { keys: readonly (readonly [string, string])[]; className?: string }) {
  return (
    <div className={cn("flex items-center gap-4 text-xs text-muted-foreground", className)}>
      {keys.map(([cap, word]) => (
        <span key={cap} className="flex items-center gap-1.5 whitespace-nowrap">
          <Kbd size="md">{cap}</Kbd>
          {word}
        </span>
      ))}
    </div>
  );
}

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
