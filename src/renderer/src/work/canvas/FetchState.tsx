import { createContext, useContext, useState, type ReactNode } from "react";
import type { CanvasKind } from "@shared/work";
import { BusyLabel, Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Progress } from "../../components/ui/progress";
import { registry } from "../../lib/connection/registry";
import { hostName } from "../../lib/threadResources";
import { damagedFile, workErrorWords } from "../../lib/workErrorWords";
import { DownEmpty, savedOfReason } from "../shell/DownEmpty";
import { refreshLifeos } from "../shell/lifeos";
import { useLiveDown } from "../shell/lifeosLive";
import { useShutsBar } from "./barHold";
import type { Fetch } from "./fetched";
import { ItemBones, ItemSkeleton } from "./ItemBones";

/**
 * The pane's kind's own bones (kind.ts `bones`), for a wait inside a body that knows only its kind: a read asked again
 * once the host's LifeOS session is back. Absent, a document's.
 */
export const PaneBones = createContext<(() => ReactNode) | null>(null);

/** From this size a fetch shows how far it got; a smaller file lands before a bar would read. */
export const SHOW_PROGRESS_FROM = 1024 * 1024;

/** The kind as the failure names it: "Couldn't open this PDF". Every kind names itself: a new one cannot read as a file unseen. */
const NOUN: Record<CanvasKind, string> = {
  mail: "mail",
  document: "document",
  sheet: "sheet",
  pdf: "PDF",
  slides: "deck",
  // An image or a video, as Files shows it.
  media: "file",
  browser: "page",
  history: "history",
  meeting: "meeting",
  form: "form",
  dashboard: "dashboard",
  file: "file",
  msform: "form",
  terminal: "terminal",
};
export const kindNoun = (kind: CanvasKind): string => NOUN[kind] ?? "file";

/** A body that threw on a fault in its own code: the reason, so the title never stands bare. */
export const VIEWER_FAULT = "Something in this viewer failed. Retry, or close the tab and open it again.";

/**
 * Why a kind's code or body failed, in his words: a viewer whose code did not arrive is said so, not as a module URL
 * (its stylesheet too), a read LifeOS refused (convex's "[CONVEX Q(…)] … Server Error") as LifeOS not answering, and a
 * fault in the code (a TypeError and its kin) as "", so each caller says it its own way (`VIEWER_FAULT`); a thrown
 * sentence is said as it is. React has already logged the error itself.
 */
export function bodyFailureWords(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : typeof error === "string" ? error.trim() : "";
  if (/dynamically imported module|importing a module script failed|loading chunk|failed to fetch|unable to preload css/i.test(message)) return "Its viewer did not load";
  if (/^\[CONVEX [QMA]\(/.test(message)) return "LifeOS could not answer. Try again in a moment.";
  const fault = error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError || error instanceof SyntaxError;
  return !fault && message ? message : "";
}

const mb = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(1);

/** "2.1 of 8.4 MB" */
export const progressWords = (received: number, total: number): string => `${mb(Math.min(received, total))} of ${mb(total)} MB`;

/** The environment the pane's item is on: set by `CanvasPane`, so a failure inside it can name the computer. */
export const FailedHost = createContext<string | null>(null);

/** That computer by the name the rail gives it in a line ("the box"); null where this window does not know it. */
const paneHost = (environmentId: string): string | null => (registry.environment(environmentId) ? hostName(environmentId) : null);

/**
 * A host's reason in his words (`workErrorWords`), naming the pane's computer: a link that is down says which is away.
 * A raw line answers "", so the title or the state's word stands alone.
 */
export function useFailedWords(why: string | null | undefined): string {
  const env = useContext(FailedHost);
  const host = why && env ? paneHost(env) : null;
  return why ? workErrorWords(why, host ? { host } : {}) : "";
}

/**
 * A viewer with nothing to show (docs/DESIGN.md "The canvas pane"): the centred `Empty` with the kind in its title,
 * the reason when there is one, and Retry; never a red line over a blank pane. The state line is for a source that
 * dropped while the content stays.
 */
export function OpenFailed({
  kind,
  why,
  onRetry,
  instead,
  name,
}: {
  kind: CanvasKind;
  /** the file's own name where it is known before it opens (a subagent's thing with no tab yet): said in the kind's place */
  name?: string | undefined;
  why?: string | undefined;
  /** absent where trying again cannot help (a file he must export first); its promise, where it gives one, is the read again under way */
  onRetry?: (() => void | Promise<unknown>) | undefined;
  /** the one press that can help where Retry cannot (a file moved away: Show in Files), in Retry's place */
  instead?: { label: string; run(): void | Promise<unknown> } | undefined;
}) {
  const said = useFailedWords(why);
  // A damaged file reads the same bytes again and fails again: Retry is not offered for it, only `instead` where given.
  const retry = why && damagedFile(why) ? undefined : onRetry;
  // Nothing comes to the kind's bar while this stands in the body's place: its hold lets go.
  useShutsBar();
  // An open the pane's host could not make because its LifeOS session is down (a LifeOS document or sheet, a mail's
  // attachment, a dashboard read from a LifeOS sheet) says that session's state by the host's live status, with the
  // rule's press; Retry is for silence alone, and the item is asked again once the host says connected.
  const env = useContext(FailedHost);
  const saved = env ? savedOfReason(why) : null;
  const lifeos = useLiveDown(saved, saved ? env : null, saved ? onRetry : undefined);
  // His Retry spins while the read it gave is out; the failure stays until the answer replaces it.
  const [retrying, setRetrying] = useState(false);
  const bones = useContext(PaneBones);
  if (env && saved && (lifeos.down || lifeos.waits)) return <DownEmpty live={lifeos} environmentId={env} onRetry={() => refreshLifeos(env).catch(() => undefined).then(async () => void (await onRetry?.()))} />;
  // Back on connected and read again: the kind's own bones in the body's place, never the old cause.
  if (lifeos.again)
    return (
      <div data-canvas-again aria-label={`Opening this ${kindNoun(kind)}`} className="flex min-h-0 flex-1 flex-col">
        {bones?.() ?? <ItemSkeleton />}
      </div>
    );
  return (
    <Empty data-canvas-failed>
      <EmptyHeader>
        <EmptyTitle>{name ? `Couldn't open ${name}` : `Couldn't open this ${kindNoun(kind)}`}</EmptyTitle>
        {said ? <EmptyDescription>{said}</EmptyDescription> : null}
      </EmptyHeader>
      {retry ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            void Promise.resolve(retry()).finally(() => setRetrying(false));
          }}
        >
          <BusyLabel busy={retrying} label="Retry" />
        </Button>
      ) : instead ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            void Promise.resolve(instead.run()).finally(() => setRetrying(false));
          }}
        >
          <BusyLabel busy={retrying} label={instead.label} />
        </Button>
      ) : null}
    </Empty>
  );
}

/**
 * A fetched item before its kind opens it: the kind's own bones while the bytes come (`bones`, kind.ts; a document's
 * without), with how much has come for a big file in the place the kind gives it (a document's first line, a sheet's
 * formula bar, a page's first line, over a deck's slide); a fetch that failed says so with Retry, never bones.
 */
export function FetchState({ fetch, kind, name, onRetry, bones }: { fetch: Exclude<Fetch, { phase: "ready" }>; kind: CanvasKind; name: string; onRetry(): void; bones?: ((progress: ReactNode) => ReactNode) | undefined }) {
  if (fetch.phase === "failed") return <OpenFailed kind={kind} why={fetch.message} onRetry={onRetry} />;
  const total = fetch.total;
  const big = total !== null && total >= SHOW_PROGRESS_FROM;
  const progress = big ? (
    <div data-fetch-progress className="flex h-3 w-1/2 min-w-48 items-center gap-2">
      <Progress aria-label={`Getting ${name}`} value={fetch.received} max={total} className="flex-1" />
      <span className="shrink-0 text-xs leading-none text-muted-foreground tabular-nums">{progressWords(fetch.received, total)}</span>
    </div>
  ) : undefined;
  if (bones)
    return (
      <div data-canvas-skeleton data-fetching className="flex min-h-0 flex-1 flex-col">
        {bones(progress)}
      </div>
    );
  return (
    <div className="@container/item">
      <div data-canvas-skeleton data-fetching className="px-6 pt-8">
        <ItemBones title={progress} />
      </div>
    </div>
  );
}
