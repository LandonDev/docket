import { useEffect, useRef, useState } from "react";
import { pickedProviderOf, type AccountProvider, type AccountsSnapshot } from "@server/shared/accounts";
import { ReviewBookSchema, type ReviewBook, type ReviewBookState, type SavedSeat } from "@server/shared/reviewBook";
import { modelMeter, untilShort } from "@server/shared/usageMeter";
import { registry } from "./connection";
import { readWhenOpen, withDeadline } from "./connection/openRead";
import { clockTime } from "./duration";
import type { HarnessId } from "./session";
import { reviewerModel, reviewerModelOptions } from "./reviewScope";
import { settingWords } from "./settings/map";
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
  // Another computer may have changed the book: read it again when the window comes forward.
  useEffect(() => {
    const again = (): void => {
      if (!pending.current) setAttempt((n) => n + 1);
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  /** Saves the whole book on the revision it was read at; the host's book is read back. A refusal throws, and one that
   *  says the book moved on reads it again so the page shows it as it stands. */
  const save = async (book: ReviewBook): Promise<void> => {
    try {
      await saveBook(environmentId, book);
    } catch (err) {
      if (/changed on another computer/.test(err instanceof Error ? err.message : String(err))) retry();
      throw err;
    }
    if (state) setState({ ...state, book: { ...book, rev: book.rev + 1 }, overridden: true });
    retry();
  };
  return { state, error, retry, save };
}

/** A model this computer's catalog holds, by the reviewer's app and id. */
function catalogModel(seat: Pick<SavedSeat, "provider" | "model">, environmentId: string) {
  const model = reviewerModel({ provider: seat.provider as HarnessId, model: seat.model } as never, environmentId);
  return model && (model.nativeId ?? model.id) === seat.model ? model : null;
}

/** A model id spelled as a name where no catalog here holds it: "gemini-4-neon" reads "Gemini 4 Neon". */
export function spelledModel(id: string): string {
  return id
    .split("-")
    .filter(Boolean)
    .map((w) => (/^gpt$/i.test(w) ? "GPT" : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** A reviewer's name as this computer's catalog says it ("Opus 5.5"), else its id spelled as a name. */
export function seatName(seat: Pick<SavedSeat, "provider" | "model">, environmentId: string): string {
  return catalogModel(seat, environmentId)?.name ?? spelledModel(seat.model);
}

/**
 * The muted line under a reviewer that will not read, or null when it will: not on the computer whose catalog the page
 * reads, not allowed by his model rules, or out of room on every account there. Whose computer is named, since a
 * review runs on its thread's.
 */
export function seatLine(
  seat: Pick<SavedSeat, "provider" | "model">,
  at: { environmentId: string; rules: Parameters<typeof reviewerModelOptions>[2]; limit: { until: number | null } | null; where: { name: string; own: boolean }; now: number },
): string | null {
  // Mid-line, as "this Mac" reads in a sentence (settingWords opens a line with a capital).
  const mac = settingWords("{mac}");
  const here = at.where.own ? mac.charAt(0).toLowerCase() + mac.slice(1) : at.where.name;
  if (!catalogModel(seat, at.environmentId)) return `Not on ${here}, skipped there`;
  if (at.rules && !reviewerModelOptions(seat.provider, at.environmentId, at.rules).some((o) => o.value === seat.model)) return "Not allowed by your model rules, skipped";
  return at.limit ? limitedWords(at.limit.until, at.now, at.where.own ? null : at.where.name) : null;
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

/** "Limited until 6:10 PM, skipped until then"; a day or more off, "Limited for 3d, …"; on another computer, "Limited on
 *  The box until 6:10 PM, …", since its accounts are the ones read. */
export function limitedWords(until: number | null, now: number, on: string | null = null): string {
  const where = on ? ` on ${on}` : "";
  if (until === null) return `Limited${where}, skipped until it has room`;
  return until - now < DAY ? `Limited${where} until ${clockTime(until)}, skipped until then` : `Limited${where} for ${untilShort(until, now)}, skipped until then`;
}

/** A refusal as he reads it in a dialog: the host's words with no code in front ("refused:", "forbidden:", "error:"). */
export function bookWords(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim().replace(/^(refused|forbidden|error)\s*:\s*/i, "");
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "This did not save.";
}

/** The line a window that may not change the kinds reads under their heading. */
export const NOT_YOUR_WINDOW = "Kinds of review change only from your own window.";
