import { useEffect, useRef, useState } from "react";
import { pickedProviderOf, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";
import { ReviewBookSchema, type ReviewBook, type ReviewBookState, type SavedSeat } from "@server/shared/reviewBook";
import { seatLabel } from "@server/shared/reviewRecipe";
import { modelMeter, untilShort } from "@server/shared/usageMeter";
import { registry } from "./connection";
import { readWhenOpen, withDeadline } from "./connection/openRead";
import { clockTime } from "./duration";
import type { HarnessId } from "./session";
import { reviewerModel } from "./reviewScope";
import { useRecheckWhileOffline } from "./settingsHome";

/**
 * His kinds of review, read and saved from a window (shared/reviewBook.ts; docs/agents/reviews.md "Recipes he edits").
 * The one book is asked of this window's own computer, which follows the box and forwards a save there.
 */

/** The book as the computer answered it; a book that does not parse is a failed read, never a stand-in. */
export async function loadBook(environmentId: string): Promise<ReviewBookState> {
  const answer = await readWhenOpen<ReviewBookState>(registry.linkOf(environmentId), "reviewRecipes.get", {});
  return { ...answer, book: ReviewBookSchema.parse(answer.book) };
}

export async function saveBook(environmentId: string, book: ReviewBook | null): Promise<void> {
  await registry.linkOf(environmentId).request("reviewRecipes.set", { book });
}

/** The book, read on mount and asked again on a new socket until it answers, with the last failure and Retry. */
export function useReviewBook(environmentId: string) {
  const [state, setState] = useState<ReviewBookState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const loaded = state !== null;
  useEffect(() => {
    if (loaded) return;
    return registry.linkOf(environmentId).onOpen(() => {
      if (!pending.current) setAttempt((n) => n + 1);
    });
  }, [environmentId, loaded]);
  useEffect(() => {
    let live = true;
    pending.current = true;
    setError(null);
    const read = loadBook(environmentId);
    read
      .then(
        (s) => {
          if (!live) return;
          setState(s);
          setError(null);
        },
        () => {},
      )
      .finally(() => {
        if (live) pending.current = false;
      });
    withDeadline(read).catch((err) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [environmentId, attempt]);
  const retry = () => setAttempt((n) => n + 1);
  useRecheckWhileOffline(state?.home, () => {
    if (!pending.current) retry();
  });
  /** Saves the whole book; the answer replaces the one held, and a refusal throws with the book kept as it was. */
  const save = async (book: ReviewBook): Promise<void> => {
    await saveBook(environmentId, book);
    if (state) setState({ ...state, book, overridden: true });
  };
  return { state, error, retry, save };
}

/** A reviewer's name as the catalog says it ("Opus 5.5"), else its short name, else its id. */
export function seatName(seat: Pick<SavedSeat, "provider" | "model">, environmentId: string): string {
  const model = reviewerModel({ provider: seat.provider as HarnessId, model: seat.model } as never, environmentId);
  if (model && (model.nativeId ?? model.id) === seat.model) return model.name;
  const short = seatLabel(seat.model);
  return short === seat.model ? seat.model : short;
}

const DAY = 24 * 60 * 60_000;

/**
 * When a model can run again, where it cannot now: every account this computer holds for it is out of room in a window
 * that applies to it (`modelMeter`). Null while any account has room, or nothing is known.
 */
export function limitedUntil(seat: Pick<SavedSeat, "provider" | "model">, snapshot: AccountsSnapshot | undefined, now: number): { until: number | null } | null {
  const provider = pickedProviderOf(seat.provider, seat.model) as AccountProvider | null;
  const accounts = provider ? snapshot?.providers[provider] : undefined;
  if (!provider || !accounts) return null;
  const meters = accounts.profiles.flatMap((p) => {
    const meter = modelMeter(provider, accounts, p.name, seat.model, now);
    return meter ? [meter] : [];
  });
  if (!meters.length || !meters.every((m) => m.limited)) return null;
  const times = meters.map((m) => m.resetsAt).filter((t): t is number => t !== null);
  return { until: times.length ? Math.min(...times) : null };
}

/** "Limited until 6:10 PM, skipped until then"; a day or more off, "Limited for 3d, skipped until then". */
export function limitedWords(until: number | null, now: number): string {
  if (until === null) return "Limited, skipped until it has room";
  return until - now < DAY ? `Limited until ${clockTime(until)}, skipped until then` : `Limited for ${untilShort(until, now)}, skipped until then`;
}

/** A refusal as he reads it in a dialog: the host's words with no code in front ("refused:", "forbidden:", "error:"). */
export function bookWords(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim().replace(/^(refused|forbidden|error)\s*:\s*/i, "");
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "This did not save.";
}

/** The line a window that may not change the kinds reads under their heading. */
export const NOT_YOUR_WINDOW = "Kinds of review change only from your own window.";
