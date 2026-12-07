import { useEffect, useState, type RefObject } from "react";
import { Button } from "../../components/ui/button";
import { Tip } from "../../components/tip";
import { shortcutFor } from "../../lib/settings";
import { ownZone } from "work-kit/mail/lib/zones";
import { DiscardButton, PickTime, SendSplit, useKeyVerbs, type DetailCommands } from "./HeldDetail";
import { DeletesLine, DetailColumn, VerbBar, deletingCount, withDeleting } from "./parts";
import { decideMany, fetchDetail, notSentWords, type DecideDo, type HostItem, type PressResult } from "./store";
import { pressFailWords } from "./failWords";
import { Progress } from "../../components/ui/progress";
import { SummaryList } from "./SummaryList";
import { doneWords, itemKey, openOnly, resultsHead, summaryHead, type RowResult } from "./waiting";

/**
 * The ticked rows as one press (docs/DESIGN.md "The Outbox", "Ticks and the
 * summary"): the summary list, then Clear, Discard N, and Send N joined to
 * Send later. One `work.outbox.decide` per host; each row shows its result
 * as its host answers, and the head says the sum ("Sent 5, 1 not sent").
 * What only its own page sends stays out of Send N and says "Open to send".
 */

/** A press on many, once made: what it took, what it did, and each item's result as it lands. */
/** `revs`: the revision each row's result shows (the host's answer for it, else what was pressed): a retry is that revision's alone. */
export type Batch = { items: HostItem[]; did: "send" | "discard" | "later"; results: ReadonlyMap<string, RowResult>; revs: ReadonlyMap<string, number> };

/** LifeOS mail among these that quotes the mail it answers, read whole: those go only from their own page. */
function useQuoted(items: readonly HostItem[]): ReadonlySet<string> {
  const mails = items.filter((i) => i.kind === "mail.send");
  const key = mails.map((i) => `${itemKey(i)}@${i.updatedAt}`).join(",");
  const [quoted, setQuoted] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    void Promise.all(mails.map((i) => fetchDetail(i).then((whole) => ((whole.payload as { quote?: string } | null)?.quote ? itemKey(i) : null), () => null))).then(
      (keys) => live && setQuoted(new Set(keys.filter((k): k is string => k !== null))),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the mails or their words change
  }, [key]);
  return quoted;
}

/** A row's end in its row's words: what it did, its own act's failure, or why it has none (never the link's word for a row the host carried out). */
export function rowResultOf(item: HostItem, answer: PressResult, did: Batch["did"], host?: string): RowResult {
  if (answer.unsettled === "not started") return { state: "idle", words: "Not started" };
  if (answer.unsettled === "unknown") return { state: "idle", words: "Not known yet: look in the Outbox" };
  if (answer.ok) {
    const how = did === "discard" ? undefined : (answer.item?.deletes ?? item.deletes)?.how;
    return { state: "done", words: doneWords({ ...item, ...answer.item }, did), ...(how ? { how } : {}) };
  }
  if (answer.item && (answer.item.state === "failed" || answer.item.state === "stale" || answer.item.state === "discarded")) return { state: "failed", words: notSentWords(answer.item) };
  return { state: "failed", words: pressFailWords(answer.error ?? "", did === "discard" ? "It was not discarded" : "It did not go", host) };
}

/** One press on many: each row's end lands on `batch` as it settles on its host. */
export async function pressMany(items: readonly HostItem[], choice: DecideDo, setBatch: (update: (b: Batch | null) => Batch | null) => void, host?: (item: HostItem) => string): Promise<void> {
  const did = choice.do;
  setBatch(() => ({ items: [...items], did, results: new Map(items.map((i) => [itemKey(i), { state: "working" } as RowResult])), revs: new Map(items.map((i) => [itemKey(i), i.updatedAt])) }));
  const byKey = new Map(items.map((i) => [itemKey(i), i]));
  await decideMany(items, choice, {
    via: "outbox",
    onItem: (key, answer) =>
      setBatch((b) => {
        const item = byKey.get(key);
        if (!b || !item || !b.items.includes(item)) return b;
        const results = new Map(b.results);
        const revs = new Map(b.revs);
        revs.set(key, answer.item?.updatedAt ?? item.updatedAt);
        results.set(key, rowResultOf(item, answer, did, host?.(item)));
        return { ...b, results, revs };
      }),
  });
}

/** Once every row settled, the ones that did not go lead, each with its reason; until then the rows keep the order pressed. */
export function batchRows(batch: Batch): HostItem[] {
  const rank = (r: RowResult | undefined): number => (r?.state === "failed" ? 0 : r?.state === "idle" ? 1 : 2);
  if ([...batch.results.values()].some((r) => r.state === "working")) return batch.items;
  return [...batch.items].sort((a, b) => rank(batch.results.get(itemKey(a))) - rank(batch.results.get(itemKey(b))));
}

export function TickedDetail({
  items,
  batch,
  host,
  onToggle,
  onClear,
  onPress,
  onSendAgain,
  canRetry = () => true,
  onOpenItem,
  commands,
}: {
  /** The ticked rows (none once a press was made: `batch` shows instead). */
  items: HostItem[];
  batch: Batch | null;
  host: (item: HostItem) => string;
  onToggle: (item: HostItem, on: boolean) => void;
  onClear: () => void;
  onPress: (items: HostItem[], choice: DecideDo) => void;
  /** The failed rows of a press, sent again. */
  onSendAgain: (keys: string[]) => void;
  /**
   * Whether a failed row may go again from here: it still waits at the very revision its result shows (`rev`), and
   * did not maybe go. Any other is opened in its own detail (review round 5, finding 6).
   */
  canRetry?: (key: string, rev: number | undefined) => boolean;
  /** Opens one item's own detail in the Outbox. */
  onOpenItem?: (key: string) => void;
  commands?: RefObject<DetailCommands | null>;
}) {
  const quoted = useQuoted(items);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const only = (item: HostItem) => openOnly(item, quoted.has(itemKey(item)));
  const goes = items.filter((i) => !only(i));
  const later = goes.length > 0 && goes.every((i) => i.later === true);
  const busy = !!batch && [...batch.results.values()].some((r) => r.state === "working");
  const settled = batch ? [...batch.results.values()].filter((r) => r.state !== "working").length : 0;
  // What did not go and still may: failed by its own act, or never started.
  const failedKeys = batch ? [...batch.results].filter(([, r]) => r.state === "failed" || (r.state === "idle" && r.words === "Not started")).map(([k]) => k) : [];
  const failed = batch ? failedKeys.filter((k) => canRetry(k, batch.revs.get(k))) : [];
  // A failed row whose item moved since its result, or may have gone, is looked at in its own detail, never retried here.
  const toDetail = batch && batch.did === "send" ? failedKeys.filter((k) => !failed.includes(k)) : [];

  const verbs: DetailCommands = {
      primary: () => !batch && goes.length > 0 && onPress(goes, { do: "send" }),
      edit: () => {},
      discard: () => {
        if (!batch) setDiscardOpen(true);
      },
      later: () => {
        if (!batch && later) setMenuOpen(true);
      },
      editing: () => false,
      cancelEdit: () => {},
  };
  useKeyVerbs(commands, verbs);

  if (batch)
    return (
      <>
        <DetailColumn>
          <SummaryList head={resultsHead([...batch.results.values()], batch.did) || "Working"} rows={batchRows(batch).map((item) => ({ item, on: true, result: batch.results.get(itemKey(item)), ...(batch.did !== "discard" && item.deletes ? { deletes: item.deletes } : {}) }))} host={host} />
        </DetailColumn>
        <VerbBar>
          <Tip label="Clear" shortcut={shortcutFor("Work", "Clear Ticks")}>
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClear}>
              Clear
            </Button>
          </Tip>
          <span className="flex-1" />
          {busy ? (
            // How far the host is: each row counts as its own act ends.
            <Progress data-outbox-progress aria-label={batch.did === "discard" ? "Discarding" : batch.did === "later" ? "Scheduling" : "Sending"} value={settled} max={batch.items.length} getAriaValueText={() => `${settled} of ${batch.items.length}`} className="w-44 flex-nowrap items-center">
              <span className="shrink-0 text-xs leading-4 text-muted-foreground tabular-nums">
                {settled} of {batch.items.length}
              </span>
            </Progress>
          ) : null}
          {!busy && toDetail.length && onOpenItem ? (
            <Button variant="ghost" size="sm" onClick={() => onOpenItem(toDetail[0]!)}>
              Open in the Outbox
            </Button>
          ) : null}
          {!busy && failed.length && batch.did === "send" ? (
            <Button variant="secondary" size="sm" onClick={() => onSendAgain(failed)}>
              Send {failed.length} again
            </Button>
          ) : null}
        </VerbBar>
      </>
    );

  return (
    <>
      <DetailColumn>
        <DeletesLine deletes={goes.map((i) => i.deletes)} className="mb-3" />
        <SummaryList
          head={summaryHead(goes, goes.length ? 0 : items)}
          rows={items.map((item) => ({ item, on: true, side: only(item) ? "Open to send" : null, ...(item.deletes && !only(item) ? { deletes: item.deletes } : {}) }))}
          onToggle={onToggle}
          host={host}
        />
      </DetailColumn>
      <VerbBar>
        <Tip label="Clear" shortcut={shortcutFor("Work", "Clear Ticks")}>
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear
          </Button>
        </Tip>
        <span className="flex-1" />
        <DiscardButton
          label={`Discard ${items.length}`}
          busy={false}
          disabled={false}
          open={discardOpen}
          onOpenChange={setDiscardOpen}
          onDiscard={(reason) => onPress(items, { do: "discard", reason })}
        />
        {goes.length ? (
          <SendSplit
            label={withDeleting(`Send ${goes.length}`, deletingCount(goes.map((i) => i.deletes)))}
            verb="Send"
            busy={false}
            disabled={false}
            later={later}
            grant={null}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            onPress={() => onPress(goes, { do: "send" })}
            onLater={(at) => onPress(goes, { do: "later", at, zone: ownZone() })}
            onPickTime={() => setPicking(true)}
          />
        ) : null}
      </VerbBar>
      {picking ? (
        <PickTime
          onClose={() => setPicking(false)}
          onPick={(at) => {
            setPicking(false);
            onPress(goes, { do: "later", at, zone: ownZone() });
          }}
        />
      ) : null}
    </>
  );
}
