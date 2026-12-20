import { useState } from "react";
import { NO_TOUCH_ID, TOUCH_ID_CANCELLED, type KeyAnswer, type KeyAsk } from "@server/shared/keys";
import { Button } from "../../../components/ui/button";
import { Spinner } from "../../../components/ui/spinner";
import { StatusMark } from "../../../components/ui/status";
import { loadToast } from "../../../components/ui/toaster";

/** The site as he reads it: its host and any port, the scheme left off (a sign-in is https, or a dev server here). */
export const siteHost = (site: string): string => site.replace(/^https?:\/\//, "");

/**
 * A thread asks to sign the page in with one of his 1Password items (docs/DESIGN.md "The browser pane"): a band under
 * the bar, on the bar's own background with a hairline under it, so the live page below stays in sight and nothing is
 * laid over it. The amber mark on the first line, as every approval carries it; the site in foreground, the one fact
 * the press turns on, never cut; under it on the same edge, muted, the item and the name it signs in as, the item's
 * title giving way before the username, which tells two items apart. Allow once is the primary, For an hour beside
 * it, Not now last. The thread is the one the pane sits beside, so it is not named again.
 * Allow waits for his Touch ID in main: the presses hold while it asks; a cancelled Touch ID puts them back with no
 * words. Once allowed the band says Signing in… with the kit's spinner until the fill ends, then goes, or says for a
 * moment that it did not sign in.
 */
export function SignInAsk({ ask, onAnswer }: { ask: KeyAsk; onAnswer: (answer: KeyAnswer) => Promise<string | null> }) {
  const [sending, setSending] = useState(false);
  const state = ask.state ?? "waiting";
  const press = (answer: KeyAnswer): void => {
    if (sending) return;
    setSending(true);
    void onAnswer(answer).then(
      (refused) => {
        if (!refused) return;
        setSending(false);
        // he cancelled Touch ID himself: nothing to say
        if (refused === TOUCH_ID_CANCELLED) return;
        void loadToast().then((toast) => toast.error(refused === NO_TOUCH_ID ? "This Mac can't ask Touch ID" : "Couldn't answer the sign-in"));
      },
      () => setSending(false),
    );
  };
  const host = siteHost(ask.site);
  return (
    <div
      role="group"
      aria-label={`Sign in to ${host}`}
      data-slot="browser-sign-in"
      data-state={state}
      className="flex shrink-0 gap-2 border-b border-border px-3 py-2 animate-in fade-in-0 duration-(--dur-fast) ease-(--ease-out)"
    >
      <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
        {state === "signing" ? <Spinner className="size-3.5 text-muted-foreground" aria-label="Signing in" /> : <StatusMark state={state === "failed" ? "failed" : "waiting"} word={false} />}
      </span>
      {/* In a narrow pane the presses wrap under the words, on the words' own edge. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          {/* The site is never cut: its end is what tells a true site from a look-alike. */}
          <div className="text-[13px] leading-5 text-foreground [overflow-wrap:anywhere]">
            {state === "signing" ? `Signing in to ${host}…` : state === "failed" ? (ask.outcome ?? "Couldn't sign in.") : `Sign in to ${host}`}
          </div>
          <div className="flex min-w-0 text-xs leading-4 text-muted-foreground">
            <span className="min-w-0 truncate">{ask.itemTitle}</span>
            {ask.username ? <span className="shrink-0 whitespace-pre"> · {ask.username}</span> : null}
          </div>
        </div>
        {state === "waiting" ? (
          <div className="flex shrink-0 gap-1.5">
            <Button size="sm" disabled={sending} onClick={() => press("once")}>
              Allow once
            </Button>
            <Button size="sm" variant="secondary" disabled={sending} onClick={() => press("hour")}>
              For an hour
            </Button>
            <Button size="sm" variant="ghost" disabled={sending} onClick={() => press("notNow")}>
              Not now
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
