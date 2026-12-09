import { useEffect, useRef, useState, type ComponentProps } from "react";
import { BusyLabel, Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";

/** What the button's place says when its read failed. */
export const LOAD_EARLIER_FAILED = "Couldn't load earlier messages";

/**
 * A press that fetches an older page of history: the button spins from the
 * press until the page lands (DESIGN "Loading and empty states": the button
 * clicked is the one that spins), so a slow link never asks for a second
 * press. A press while it spins sends nothing more. The busy state is the
 * button's own: one row holds it, never every row. A read that fails (the
 * promise rejects) leaves one red line with Retry in the button's place, on
 * the same line and at the same height; the rows that did arrive stay, and
 * Retry asks on from where the read stopped. The line keeps the button's
 * className and its 10px text edge, so in a list it stands on the rows' edge;
 * a place whose heading already says what failed passes short words
 * (`failedLabel`, the outline's "Couldn't load").
 */
export function LoadEarlierButton({
  onLoad,
  label,
  busyLabel = label,
  failedLabel = LOAD_EARLIER_FAILED,
  ...props
}: {
  onLoad: () => void | Promise<unknown>;
  label: string;
  busyLabel?: string;
  failedLabel?: string;
} & Omit<ComponentProps<typeof Button>, "onClick" | "children">) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const load = (): void => {
    if (busy) return;
    const page = onLoad();
    if (!page) return;
    setBusy(true);
    void page.then(
      () => {
        if (!mounted.current) return;
        setBusy(false);
        setFailed(false);
      },
      () => {
        if (!mounted.current) return;
        setBusy(false);
        setFailed(true);
      },
    );
  };
  // The line stays while Retry spins: it goes when a read answers.
  if (failed) {
    return (
      <span data-slot="load-earlier-failed" className={cn("flex min-w-0 items-center gap-2 px-2.5", props.className)}>
        <span role="alert" className="min-w-0 truncate text-xs text-destructive">
          {failedLabel}
        </span>
        <Button variant="ghost" size={props.size} className="shrink-0" aria-busy={busy || undefined} onClick={load}>
          <BusyLabel busy={busy} label="Retry" />
        </Button>
      </span>
    );
  }
  return (
    <Button {...props} aria-busy={busy || undefined} onClick={load}>
      <BusyLabel busy={busy} label={label} busyLabel={busyLabel} />
    </Button>
  );
}
