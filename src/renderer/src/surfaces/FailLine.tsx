import { HeldTip } from "../components/heldTip";
import { Tip } from "../components/tip";
import { BusyLabel, Button } from "../components/ui/button";
import { cn } from "../lib/cn";

/**
 * A failure no row owns, said as one red 12px line in plain words
 * ("Couldn't load Linear issues"), with the program's own text, when there
 * is any, on hover alone (docs/DESIGN.md "Loading and empty states": a
 * failure is one red line; "Typography": no raw error on screen).
 */
export function FailLine({
  words,
  detail,
  className,
  onRetry,
  retrying = false,
  held = null,
}: {
  words: string;
  detail?: string | null;
  className?: string;
  /** The read's Retry, at the line's end; it spins while `retrying`. */
  onRetry?: () => void;
  retrying?: boolean;
  /** The host away (D5): Retry could only fail again, so it waits, these words its tooltip. */
  held?: string | null;
}) {
  const raw = !detail?.trim() || detail.trim() === words ? null : detail.trim();
  if (!onRetry) {
    const line = (
      <p role="alert" data-slot="fail-line" className={cn("text-xs text-destructive", className)}>
        {words}
      </p>
    );
    return raw ? <Tip label={<span className="min-w-0 break-words">{raw}</span>}>{line}</Tip> : line;
  }
  const said = raw ? (
    <Tip label={<span className="min-w-0 break-words">{raw}</span>}>
      <span>{words}</span>
    </Tip>
  ) : (
    words
  );
  return (
    <div data-slot="fail-line" className={cn("flex items-start gap-3", className)}>
      <p role="alert" className="min-w-0 flex-1 text-xs text-destructive">
        {said}
      </p>
      {/* The 28px button overhangs the 16px line evenly, as PageError's. */}
      <span className="-my-1.5 flex shrink-0">
        <HeldTip held={held}>
          {/* Spinning, it stays where his focus is (`focusableWhenDisabled`): the line stays until the answer replaces it. */}
          <Button variant="ghost" size="sm" disabled={retrying || !!held} focusableWhenDisabled={retrying} className="aria-disabled:opacity-50" onClick={onRetry}>
            <BusyLabel busy={retrying} label="Retry" />
          </Button>
        </HeldTip>
      </span>
    </div>
  );
}

/** The message of whatever a promise rejected with. */
export const rawError = (err: unknown): string => (err instanceof Error ? err.message : String(err));
