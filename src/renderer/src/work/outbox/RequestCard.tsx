import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { BusyLabel, Button } from "../../components/ui/button";
import { Region } from "../../components/bones";
import { StatusMark } from "../../components/ui/status";
import { Progress } from "../../components/ui/progress";
import { loadToast } from "../../components/ui/toaster";
import { Tip } from "../../components/tip";
import { Outbox } from "../../chrome/icons";
import { SectorDot } from "../../chrome/WorkspaceGlyph";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../lib/connection";
import { clockTime } from "../../lib/duration";
import { keyHint } from "../../lib/keys";
import type { Block } from "../../lib/session";
import { storeTitleOf } from "../../lib/threadMentions";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import { workErrorWords } from "../../lib/workErrorWords";
import { Facts } from "../../surfaces/settings/hosts/Facts";
import { QUESTION_SHAPE } from "../../surfaces/QuestionCard";
import { NoticeLine } from "../../surfaces/transcript/NoticeLine";
import { useTranscriptHost } from "../../surfaces/transcriptSession";
import { useAutoOffer } from "./AutoOffer";
import { pressFailWords } from "./failWords";
import { PickTime, useKeyVerbs, type DetailCommands } from "./HeldDetail";
import { rowResultOf } from "./Ticked";
import { WORK_CHATS_KEY } from "./model";
import { deletingCount, DeletesLine, DetailColumn, VerbBar, withDeleting } from "./parts";
import { answerRequest, declineRequest, requestName, useRequest, viewRow, type HostRequest } from "./requests";
import { askAgain, decideMany, loadHost, notSentWords, useOutbox, wantOutboxItem, type DecideDo, type HostItem, type HostOffer } from "./store";
import { OfferLine } from "./OfferLine";
import { shell } from "../../stores/shell";
import { ownZone } from "work-kit/mail/lib/zones";
import { SummaryList, type SummaryRow } from "./SummaryList";
import { aheadTime, doneWords, itemKey, resultsHead, type RowResult } from "./waiting";
import { SAMPLE_NOW, SAMPLE_SECTIONS } from "./samples";

/**
 * A thread's request for his press (docs/DESIGN.md "The Outbox", "A
 * thread's request"): the items its thread asked about, each with what it
 * would do, ticked where he may press it as drawn, in the summary list. His
 * Send is the window's own `work.outbox.decide({request, receipts})` with
 * the ticked rows' receipts alone; Not now is `decline`. Held is not Needs
 * you: the card wears the Outbox glyph, muted, never the warning colour.
 *
 * Drawn two ways: the transcript's card under the thread's `outbox_request`
 * call (`OutboxRequestRow`), and the Outbox's detail for a row of Asked in
 * threads (`frame="page"`). Not now, run out and refused are one muted line.
 */

const toastError = (line: string) => void loadToast().then((t) => t.error(line));

/** What `outbox_request`'s result names: the request and its host, or the words it was refused with. */
/** `ask`: the request's row count at that call (0: the call added nothing), so only its newest call draws the card. */
export type RequestRef = { id: string; host: string; ask?: number } | { refused: string };

/** The tool's result, whichever envelope the harness kept it in: the JSON text, its structured content, a text part. */
export function requestOfBlock(block: Pick<Block, "role" | "tool">): RequestRef | null {
  if (block.role !== "tool" || !block.tool?.detail) return null;
  const found = refIn(block.tool.detail);
  if (block.tool.status === "completed" && found && typeof found !== "string") return found;
  // A refused call: its words, its first sentence the one an owner reads ("none of the owner's recent messages …").
  if (block.tool.status !== "completed" || typeof found === "string") {
    const text = typeof found === "string" ? found : textOf(block.tool.detail);
    return { refused: refusalWords(text) };
  }
  return null;
}

function textOf(detail: string): string {
  try {
    const value = JSON.parse(detail) as unknown;
    const text = partText(value);
    return text ?? detail;
  } catch {
    return detail;
  }
}

function partText(value: unknown): string | null {
  const content = Array.isArray(value) ? value : (value as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) return null;
  const part = content.find((c): c is { type: "text"; text: string } => (c as { type?: unknown })?.type === "text");
  return part?.text ?? null;
}

/** `{outboxRequest: {id, host}}` anywhere in the envelope; else the text it carries (a refusal), else null. */
function refIn(detail: string): { id: string; host: string; ask?: number } | string | null {
  let value: unknown;
  try {
    value = JSON.parse(detail);
  } catch {
    return detail;
  }
  const own = (v: unknown): { id: string; host: string; ask?: number } | null => {
    const r = (v as { outboxRequest?: { id?: unknown; host?: unknown; ask?: unknown } } | null)?.outboxRequest;
    return r && typeof r.id === "string" && typeof r.host === "string" ? { id: r.id, host: r.host, ...(typeof r.ask === "number" ? { ask: r.ask } : {}) } : null;
  };
  const record = value as { structuredContent?: unknown } | null;
  const found = own(value) ?? own(record?.structuredContent);
  if (found) return found;
  const text = partText(value);
  if (text === null) return null;
  try {
    return own(JSON.parse(text)) ?? text;
  } catch {
    return text;
  }
}

/** "Refused: none of the owner's … Do not ask again …" → its first sentence, without "Refused:". */
export function refusalWords(text: string): string {
  const body = text.replace(/^\s*(Refused|Error)\s*:\s*/i, "").trim();
  const first = /^[\s\S]*?[.!?](?=\s|$)/.exec(body)?.[0] ?? body;
  return first.length > 200 ? `${first.slice(0, 199)}…` : first;
}

/** The transcript's row for a thread's `outbox_request` call: the card, or one muted line. */
export function OutboxRequestRow({ block }: { block: Block }) {
  const ref = useMemo(() => requestOfBlock(block), [block]);
  const threadHost = useTranscriptHost();
  if (!ref) return null;
  if ("refused" in ref) return <RequestLine lead="Not asked" detail={ref.refused} />;
  // The host the tool named; a thread on another host than this window's reads its own.
  return <RequestCard environmentId={ref.host || threadHost || ""} id={ref.id} {...(ref.ask !== undefined ? { ask: ref.ask } : {})} />;
}

/** One muted line where the card was: Not now, run out, or refused. */
function RequestLine({ lead, detail }: { lead: string; detail?: string | null }) {
  return <NoticeLine data-outbox-request-line glyph={<Outbox className="size-3.5 text-muted-foreground" />} lead={lead} details={detail ? [detail] : []} />;
}

/** "Send 3", "Discard 2", "Approve 4" when the actions mix. */
export function pressLabel(dos: readonly ("send" | "discard" | "later")[], of?: number): string {
  const kinds = new Set(dos);
  const n = dos.length;
  // Fewer ticked than the request asked: the press says so ("2 of 3"). It counts rows; the head counts what they change.
  const count = of !== undefined && of > n ? `${n} of ${of}` : `${n}`;
  if (kinds.size > 1) return `Approve ${count}`;
  return kinds.has("discard") ? `Discard ${count}` : kinds.has("later") ? `Schedule ${count}` : `Send ${count}`;
}

/** "by you at 9:41 AM", "from another device at 9:41 AM". */
/** `mine`: this card made the press; a window paired to the host presses as `owner:remote`, and it was still his, here. */
export const answeredWords = (r: Pick<HostRequest, "answeredBy" | "answeredAt">, mine = false): string =>
  `${r.answeredBy === "owner:remote" && !mine ? "from another device" : "by you"}${r.answeredAt ? ` at ${clockTime(r.answeredAt)}` : ""}`;

type Row = HostRequest["rows"][number];
const rowKey = (env: string, row: Pick<Row, "ref">): string => `${env}:${row.ref.at}:${row.ref.id}`;

/** A row's word at its end while the request waits: what it does beyond a plain send, or why it cannot be pressed as drawn. */
function sideOf(row: Row): string | null {
  // Out of date waits on him as much as anything: it says so, never "no longer waiting".
  if (row.open && row.item?.state === "stale") return "Out of date";
  if (!row.open) return "No longer waiting";
  if (row.changed && !row.receipt) return "Changed since asked";
  if (row.do === "later" && row.at) return `Goes ${aheadTime(row.at)}`;
  return null;
}

/** What his press did to a row, in its row's words. */
function resultOf(row: Row): RowResult | undefined {
  if (!row.result) return undefined;
  if (row.result.error === "not started") return { state: "idle", words: "Not started" };
  if (!row.result.ok) return { state: "failed", words: row.item && (row.item.state === "failed" || row.item.state === "stale") ? notSentWords(row.item) : workErrorWords(row.result.error ?? "") || (row.do === "discard" ? "It was not discarded" : "It did not go") };
  const after = { state: (row.result.state ?? row.item?.state ?? "sent") as HostItem["state"], verb: row.item?.verb ?? "Send", lifeos: row.item?.lifeos, decidedAt: row.item?.decidedAt ?? null, kind: row.item?.kind ?? "mail.send" };
  // He put it away on the card in place of what the thread asked.
  if (after.state === "discarded") return { state: "done", words: "Discarded" };
  const how = row.do === "discard" ? undefined : row.item?.deletes?.how;
  return { state: "done", words: doneWords(after, row.do), ...(how ? { how } : {}) };
}

/**
 * The ticks and what each row was first seen with: its first receipt, or that it was changed. `drawn`: the rows of the
 * first copy drawn; a row a later ask joined while the card is up starts unticked (review: a press meant for the rows he
 * read must not take one he may not have).
 */
export type TickMarks = { ticks: ReadonlyMap<string, string>; seen: ReadonlyMap<string, string | typeof CHANGED>; drawn?: ReadonlySet<string> };
const CHANGED = Symbol("changed");
const NO_MARKS: TickMarks = { ticks: new Map(), seen: new Map() };
/** The marks a card starts with: its first copy's rows are the ones it may tick by itself. */
export const firstMarks = (env: string, rows: readonly Pick<Row, "ref" | "open" | "changed" | "receipt">[]): TickMarks => absorbRows({ ...NO_MARKS, drawn: new Set(rows.map((r) => rowKey(env, r))) }, env, rows);

/**
 * One copy of the request taken into the ticks: a row seen changed is marked so for good; a row whose first receipt
 * this is (unchanged, open) is ticked for that receipt. Nothing he ticked or unticked is undone. The same marks come
 * back when nothing is new, so a copy that adds nothing renders nothing.
 */
export function absorbRows(prev: TickMarks, env: string, rows: readonly Pick<Row, "ref" | "open" | "changed" | "receipt">[]): TickMarks {
  let ticks: Map<string, string> | null = null;
  let seen: Map<string, string | typeof CHANGED> | null = null;
  for (const r of rows) {
    if (!r.open) continue;
    const key = rowKey(env, r);
    if (r.changed) {
      if (prev.seen.get(key) !== CHANGED) (seen ??= new Map(prev.seen)).set(key, CHANGED);
      continue;
    }
    if (!r.receipt || (seen ?? prev.seen).has(key)) continue;
    (seen ??= new Map(prev.seen)).set(key, r.receipt);
    if (!prev.drawn || prev.drawn.has(key)) (ticks ??= new Map(prev.ticks)).set(key, r.receipt);
  }
  return ticks || seen ? { ...prev, ticks: ticks ?? prev.ticks, seen: seen ?? prev.seen } : prev;
}

/** The request's press: the ticks, the sending, the answer, and Send again for what failed. */
function useRequestPress(request: HostRequest) {
  const env = request.environmentId;
  const { waiting } = useOutbox();
  // His ticks, bound to receipts (review finding 9): a tick counts only while the row still holds the receipt it was
  // given for, so a refresh that marks the row changed, or gives it another receipt or none, leaves it unticked. A
  // row's first receipt, unchanged and open, starts ticked when it arrives, though the first copy drawn had none (a
  // pushed copy); a row seen changed, or seen with another receipt, waits for his own tick.
  const [marks, setMarks] = useState<TickMarks>(() => firstMarks(env, request.rows));
  useEffect(() => setMarks((prev) => absorbRows(prev, env, request.rows)), [env, request.rows]);
  const ticks = marks.ticks;
  const isOn = (r: Row): boolean => r.open && !!r.receipt && r.item?.state !== "stale" && ticks.get(rowKey(env, r)) === r.receipt;
  const [sending, setSending] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState<"send" | "decline" | "again" | null>(null);
  // The row a press by itself is on (its own Send or Discard), so only its button spins.
  const [alone, setAlone] = useState<string | null>(null);
  const [again, setAgain] = useState<ReadonlyMap<string, RowResult>>(new Map());
  // The revision each row showed when he pressed: what his press attempted (its receipt was issued at it). A retry
  // stays on the card only while the item still stands at that revision (review round 3, finding 4).
  const [attempted, setAttempted] = useState<ReadonlyMap<string, number>>(new Map());
  const open = request.state === "open";
  const ticked = request.rows.filter(isOn);

  /** His press on these rows (the ticked ones, or one by itself); `discard`: put away in place of what the thread asked. */
  const press = async (rows: readonly Row[], opts: { discard?: boolean; now?: boolean; alone?: boolean } = {}) => {
    if (!open || !rows.length || busy) return;
    setBusy("send");
    if (opts.alone) setAlone(`${rowKey(env, rows[0]!)}|${opts.discard ? "discard" : opts.now ? "now" : "send"}`);
    setSending(new Set(rows.map((r) => rowKey(env, r))));
    setAttempted((prev) => new Map([...prev, ...rows.flatMap((r) => (r.item ? [[rowKey(env, r), r.item.updatedAt] as const] : []))]));
    const receipts = rows.map((r) => r.receipt!);
    // Worked out before the try: the React Compiler leaves a hook whose try holds a conditional unmemoised.
    const discarded = opts.discard ? receipts : [];
    const sentNow = opts.now ? receipts : [];
    const otherwise = opts.discard ? "Nothing was discarded" : "Nothing was sent";
    try {
      await answerRequest(env, request.id, receipts, discarded, sentNow);
      // The Outbox's list read again at once: a retry on the card is judged against what the host now holds.
      void loadHost(env);
    } catch (err) {
      toastError(pressFailWords(err, otherwise));
    }
    setSending(null);
    setAlone(null);
    setBusy(null);
  };
  const send = () => press(ticked);
  const decline = async () => {
    if (!open || busy) return;
    setBusy("decline");
    try {
      await declineRequest(env, request.id);
    } catch (err) {
      toastError(pressFailWords(err, "The request was not put away"));
    }
    setBusy(null);
  };
  // After the answer, what did not go is tried again only as it was asked and as he saw it (review finding 10): a Send
  // keeps the request's many-ness and the revision the card drew; a Later takes a new time he picks and is told; a row
  // that moved since, or that may have gone, is his to look at in its own detail, never retried from here.
  const failedRows = request.rows.filter((r) => r.result && !r.result.ok && r.item && r.do !== "discard" && !again.has(rowKey(env, r)));
  // To the detail when the press's revision is not known here (another device pressed, the card was drawn again), when
  // the item stands at another revision than the one the press attempted, though its copies now agree, or when it may
  // have gone.
  const moved = (r: Row): boolean => {
    const tried = attempted.get(rowKey(env, r));
    const now = waiting.find((i) => i.environmentId === env && i.ref.at === r.ref.at && i.ref.id === r.ref.id);
    return tried === undefined || !!r.item!.outcomeUnknown || !now || !!now.outcomeUnknown || r.item!.updatedAt !== tried || now.updatedAt !== tried;
  };
  const toDetail = failedRows.filter(moved);
  const failed = failedRows.filter((r) => r.do === "send" && !moved(r));
  const failedLater = failedRows.filter((r) => r.do === "later" && !moved(r));
  const retry = async (rows: readonly Row[], choice: DecideDo) => {
    // The revision the press attempted, which `moved` found the item still at: the one the retry names.
    const items = rows.map((r) => ({ ...r.item!, environmentId: env, updatedAt: attempted.get(rowKey(env, r)) ?? r.item!.updatedAt }));
    if (!items.length || busy) return;
    setBusy("again");
    setAgain((prev) => new Map([...prev, ...items.map((i) => [itemKey(i), { state: "working" } as RowResult] as const)]));
    const results = await decideMany(items, choice, { via: "outbox", many: true });
    setAgain((prev) => {
      const next = new Map(prev);
      for (const [key, r] of results)
        next.set(key, rowResultOf(items.find((i) => itemKey(i) === key)!, r, choice.do));
      return next;
    });
    setBusy(null);
  };
  const sendAgain = () => retry(failed, { do: "send" });
  const laterAgain = (at: number) => retry(failedLater, { do: "later", at, zone: ownZone() });
  const openDetail = () => {
    const r = toDetail[0];
    if (!r) return;
    wantOutboxItem(rowKey(env, r));
    shell.openOutbox();
  };
  const open1 = (item: HostItem) => {
    const row = request.rows.find((r) => r.ref.at === item.ref.at && r.ref.id === item.ref.id);
    if (open && row?.changed && !row.receipt) void viewRow(env, request.id, row.ref).catch((err) => toastError(pressFailWords(err, "It did not load")));
  };
  const toggle = (item: HostItem, on: boolean) => {
    const row = request.rows.find((r) => r.ref.at === item.ref.at && r.ref.id === item.ref.id);
    setMarks((prev) => {
      const ticks = new Map(prev.ticks);
      // His tick is for the receipt the row holds as he ticks it.
      if (on && row?.receipt) ticks.set(itemKey(item), row.receipt);
      else ticks.delete(itemKey(item));
      return { ...prev, ticks };
    });
  };

  // A row pressed and still going: this window's press, or another's while the host runs it (`running`).
  // A row pressed and not yet reached still waits as it was (held, failed), or is sending; one decided elsewhere has gone.
  const going = (r: Row): boolean => sending?.has(rowKey(env, r)) === true || (!!request.running && !r.open && !r.result && !!r.item && ["held", "sending", "failed", "stale"].includes(r.item.state));
  // The rows the summary list draws: every row whose item this host still has.
  const rows: SummaryRow[] = request.rows.flatMap((r) => {
    if (!r.item) return [];
    const key = rowKey(env, r);
    // Each row's end as it lands (the host pushes the request as each settles); until then it spins.
    const result = again.get(key) ?? resultOf(r) ?? (going(r) ? ({ state: "working" } as RowResult) : undefined);
    // A row that dies leads with its action, so a mixed card never reads a discard as a send; a row changed since the
    // ask shows an empty tick he can take once he opened it ("Review the change").
    const waits = open && r.open && r.changed && !r.receipt;
    return [
      {
        item: { ...r.item, environmentId: env },
        on: isOn(r),
        // An out-of-date row is never part of a send: its own Discard and Ask the thread again are under it.
        locked: !open || !r.receipt || !r.open || r.item.state === "stale",
        ...(waits ? { pending: true, openLabel: "Review the change" } : {}),
        ...(r.do === "discard" ? { doing: "Discard" } : {}),
        // A discard of the held act deletes nothing of his: only a row the thread asked to carry out says it deletes.
        ...(r.do !== "discard" && r.item.deletes ? { deletes: r.item.deletes } : {}),
        // A row his press took says its own end, or spins: never "No longer waiting" while it goes.
        side: result ? null : open ? sideOf(r) : "Left out",
        ...(result ? { result } : {}),
      },
    ];
  });
  const gone = request.rows.filter((r) => !r.item).length;
  const results = rows.flatMap((r) => (r.result && r.result.state !== "working" ? [r.result] : []));
  // Each result with the act it was for, in the same order (rows are request.rows that still have their item).
  const acts = request.rows.filter((r) => r.item).flatMap((r, i) => (rows[i]?.result && rows[i]!.result!.state !== "working" ? [r.do] : []));
  // The head: the request's one name while it waits, as its row, Today and its notice say it (the press counts what
  // is ticked); what the press did once answered.
  const did = new Set(request.rows.filter((r) => r.result).map((r) => r.do));
  // Each act counted as what it did: scheduled rows say Scheduled, never Sent.
  // Once answered, the rows he left out are counted in the head too, as the phone says it ("Sent 9, 1 left out"). A count keeps its word on its line.
  const leftOut = open ? 0 : rows.filter((r) => !r.result).length;
  const sum = did.size === 1 ? resultsHead(results, [...did][0]!) : (["send", "later", "discard"] as const).flatMap((d) => (did.has(d) ? [resultsHead(results.filter((_, i) => acts[i] === d), d)] : [])).filter(Boolean).join("; ");
  const head = open ? requestName(request) : sum ? `${sum}${leftOut ? `, ${leftOut}\u00a0left out` : ""}` : requestName(request);
  // What the request asked that still waits and the card can press: the press counts its ticks against it.
  const pressable = request.rows.filter((r) => r.open && r.item && r.item.state !== "stale");
  const asked = pressable.length;
  // What the ticked rows would delete, said before the rows and in the press: unticking one changes both at once.
  const deletingTicked = ticked.filter((r) => r.do !== "discard" && r.item?.deletes);
  const deletesNow = open ? deletingTicked.map((r) => r.item!.deletes!) : [];
  // How far a press is: each row it took counts as its own end lands.
  const pressing = sending ? request.rows.filter((r) => sending.has(rowKey(env, r))) : [];
  const progress = pressing.length > 1 ? { done: pressing.filter((r) => !!r.result).length, of: pressing.length } : null;
  // Every row pressed went: the card folds to its one line.
  const settledAll = request.state === "answered" && !request.running && !busy && request.rows.every((r) => !r.result || r.result.ok) && !failedRows.length;
  const rowPress = (r: Row) => press([r], { alone: true });
  const rowDiscard = (r: Row) => press([r], { discard: true, alone: true });
  // A later send the thread proposed, sent now in place of its time.
  const rowNow = (r: Row) => press([r], { now: true, alone: true });
  // An out-of-date row's own press: it is put away and its thread is asked to do it again from what is true now.
  const [asking, setAsking] = useState<string | null>(null);
  const rowAskAgain = async (r: Row) => {
    if (!r.item || asking) return;
    setAsking(rowKey(env, r));
    try {
      await askAgain({ ...r.item, environmentId: env });
    } catch (err) {
      toastError(pressFailWords(err, "The thread was not asked"));
    }
    setAsking(null);
  };
  // This card pressed (it holds the revisions its press attempted): the answer was his own, from this window.
  const mine = attempted.size > 0;
  return { open, rows, gone, head, ticked, busy, alone, mine, rowNow, send, decline, failed, failedLater, toDetail, sendAgain, laterAgain, openDetail, toggle, open1, progress, settledAll, pressable, rowPress, rowDiscard, rowAskAgain, asking, label: withDeleting(pressLabel(ticked.map((r) => r.do), asked), deletingCount(deletesNow)), deletesNow };
}

/** Where a request came from, as an item's facts line says it: the job's dot and name, the thread, when it asked. */
function RequestFacts({ request, onOpenSession }: { request: HostRequest; onOpenSession?: (sessionId: string, environmentId: string) => void }) {
  const workspaces = useWorkspaces();
  const job =
    !request.workspaceId || request.workspaceId === WORK_CHATS_KEY
      ? "Work Chats"
      : (workspaces.find((w) => w.environmentId === request.environmentId && w.id === request.workspaceId)?.name ?? "A Work workspace");
  const title = storeTitleOf(request.sessionId);
  const from = title ? (
    onOpenSession ? (
      <span>
        from{" "}
        <button type="button" className="focus-ring relative rounded-sm underline decoration-current/40 underline-offset-3 hover:text-foreground after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']" onClick={() => onOpenSession(request.sessionId, request.environmentId)}>
          {title}
        </button>
      </span>
    ) : (
      `from ${title}`
    )
  ) : null;
  return (
    <div className="flex min-h-7 items-center gap-1 text-xs text-muted-foreground">
      <SectorDot sector={request.sector} className="-ms-1 size-4 shrink-0" />
      <Facts parts={[job, from, clockTime(request.createdAt)]} className="min-w-0" />
    </div>
  );
}

/** "You asked: “send the roster mails, all ten”" */
function Asked({ quote }: { quote: string }) {
  return (
    <p data-outbox-request-quote className="text-[13px] leading-5 text-muted-foreground">
      You asked: “{quote}”
    </p>
  );
}

/**
 * A request by its host and id: read from the host once it mounts, kept current by the push. `frame="card"` is the
 * transcript's card; `frame="page"` is the Outbox's detail (facts, a 16px head, the bar at the pane's foot).
 */
export function RequestCard({
  environmentId,
  id,
  ask,
  frame = "card",
  host,
  onOpenSession,
  commands,
}: {
  environmentId: string;
  id: string;
  /** the request's row count at the call this card stands under: an older call than the newest reads one line */
  ask?: number;
  frame?: "card" | "page";
  host?: (item: HostItem) => string;
  onOpenSession?: (sessionId: string, environmentId: string) => void;
  commands?: RefObject<DetailCommands | null>;
}) {
  const { request, error, retry } = useRequest(environmentId, id);
  // The card in a thread names the computer a row's note is about ("The box restarted, …") as the Outbox does.
  const environments = useEnvironments();
  const hostOf = host ?? ((item: HostItem) => environments.find((e) => e.id === item.environmentId)?.name ?? "A host");
  return (
    <Region loading={!request && !error} label="Loading the request" fill={frame === "page"} bones={frame === "card" ? CardBones : DetailBones}>
      {request ? (
        <RequestShown request={request} frame={frame} ask={ask} host={hostOf} onOpenSession={onOpenSession} commands={commands} />
      ) : error ? (
        <NoticeLine
          data-outbox-request-line
          glyph={<StatusMark state="failed" word={false} />}
          lead="The request did not load"
          details={[workErrorWords(error) || null].filter((d): d is string => !!d)}
          trailing={
            <Button variant="ghost" size="xs" onClick={retry}>
              Retry
            </Button>
          }
        />
      ) : null}
    </Region>
  );
}

/** A request once read: a muted line when it was put away, else the request itself. */
function RequestShown({ request, frame, ask, host, onOpenSession, commands }: { request: HostRequest; frame: "card" | "page"; ask?: number; host?: (item: HostItem) => string; onOpenSession?: (sessionId: string, environmentId: string) => void; commands?: RefObject<DetailCommands | null> }) {
  // One card a request: a thread's later ask joined it, so this older call's place is one line and the card stands at the newest.
  if (frame === "card" && ask !== undefined && ask !== request.rows.length) return <RequestLine lead={ask === 0 ? "Already on the card" : "Joined the card below"} detail={requestName(request)} />;
  // Put away without his press, or by his Not now: one muted line, in the card's place and in the Outbox alike.
  if (request.state === "declined") return <RequestLine lead="Not now" detail={request.head} />;
  // His "Approve everything automatically" came on for the job: its items go as they are held.
  if (request.state === "void" && request.why === "Approving automatically") return <RequestLine lead="Approving automatically" detail={requestName(request)} />;
  if (request.state === "void") return <RequestLine lead="No longer open" detail={request.why ? workErrorWords(request.why) || request.why : request.head} />;
  return <RequestBody key={`${request.environmentId}:${request.id}`} request={request} frame={frame} host={host} onOpenSession={onOpenSession} commands={commands} />;
}

/** The rows a request asks most often: two mails, ticked, in the summary list's own shape. */
const SAMPLE_ROWS: SummaryRow[] = SAMPLE_SECTIONS[0]!.items.slice(0, 2).map((item) => ({ item, on: true }));
const SAMPLE_QUOTE = "send the travel mails to Priya and Coach";
const SAMPLE_HEAD = "Send 2 mails to 2 people";

/** The card while its request is read: the card itself from the sample, its presses held, so nothing moves when it lands. */
function CardBones() {
  return (
    <section className={cn("w-full border border-border bg-card font-sans text-card-foreground", QUESTION_SHAPE)}>
      <div className="flex min-h-5 items-center gap-2">
        <Outbox aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h3 className="min-w-0 text-sm leading-5 font-medium text-pretty">{SAMPLE_HEAD}</h3>
      </div>
      <div className="mt-1 ps-[22px]">
        <Asked quote={SAMPLE_QUOTE} />
      </div>
      <div className="mt-3">
        <SummaryList head={null} rows={SAMPLE_ROWS} />
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" disabled>
          Not now
        </Button>
        <Button size="sm" disabled skullet-block="">
          Send 2
        </Button>
      </div>
    </section>
  );
}

/** The Outbox's detail while its request is read: the facts, the head, what he asked and its rows, in the column. */
function DetailBones() {
  return (
    <DetailColumn>
      <header className="flex flex-col">
        <div className="flex min-h-7 items-center gap-1 text-xs text-muted-foreground">
          <SectorDot sector="purdue" className="-ms-1 size-4 shrink-0" />
          <Facts parts={["Purdue Esports", "from Nationals roster", clockTime(SAMPLE_NOW)]} className="min-w-0" />
        </div>
        <h1 className="mt-1 text-base font-semibold leading-6 tracking-[-0.01em] text-balance">{SAMPLE_HEAD}</h1>
      </header>
      <div className="mt-2">
        <Asked quote={SAMPLE_QUOTE} />
      </div>
      <div className="mt-4">
        <SummaryList head={null} rows={SAMPLE_ROWS} />
      </div>
    </DetailColumn>
  );
}

function RequestBody({ request, frame, host, onOpenSession, commands }: { request: HostRequest; frame: "card" | "page"; host?: (item: HostItem) => string; onOpenSession?: (sessionId: string, environmentId: string) => void; commands?: RefObject<DetailCommands | null> }) {
  const p = useRequestPress(request);
  // His "Approve everything automatically" for the job, offered where the cards appear: one quiet press at the foot's
  // start, which asks once what goes and what of it deletes. Not while it is on (the card ends then), nor in a Work Chat.
  const auto = useAutoOffer(request.environmentId, request.workspaceId);
  const offer =
    p.open && auto.offered ? (
      <Button data-outbox-auto-offer variant="ghost" size="sm" className="text-muted-foreground" disabled={p.busy !== null || auto.busy} onClick={auto.ask}>
        <BusyLabel busy={auto.busy} label="Approve everything automatically…" align="start" />
      </Button>
    ) : null;
  // A grant he has earned, on the card he pressed: kept once taken, so its Undo stays after the host stops listing it.
  const [taken, setTaken] = useState<HostOffer | null>(null);
  const earned: HostOffer | null = request.offer ? { ...request.offer, environmentId: request.environmentId } : taken;
  const earnedLine = (flush: boolean) => (earned ? <OfferLine key={earned.id} offer={earned} card flush={flush} onTaken={() => setTaken(earned)} /> : null);
  const [picking, setPicking] = useState(false);
  const noop = () => {};
  useKeyVerbs(commands, { primary: () => void p.send(), edit: noop, discard: noop, later: noop, editing: () => false, cancelEdit: noop });
  const byRef = (item: HostItem) => request.rows.find((r) => r.ref.at === item.ref.at && r.ref.id === item.ref.id);
  // A row opened in place carries its own presses: this one by itself, or put away; an out-of-date row is put away or
  // asked of its thread again. Every kind goes from here, a live screen's act and a computer act too.
  const actions = (row: SummaryRow): ReactNode => {
    const r = byRef(row.item);
    if (!r || !p.open || !r.open || !r.item || !r.receipt) return null;
    const key = `${request.environmentId}:${r.ref.at}:${r.ref.id}`;
    if (r.item.state === "stale")
      return (
        <>
          <Button variant="ghost" size="sm" className="-ms-2.5" disabled={p.busy !== null || p.asking !== null} onClick={() => void p.rowDiscard(r)}>
            <BusyLabel busy={p.alone === `${key}|discard`} label="Discard" align="start" />
          </Button>
          <Button variant="secondary" size="sm" disabled={p.busy !== null || p.asking !== null} onClick={() => void p.rowAskAgain(r)}>
            <BusyLabel busy={p.asking === key} label="Ask the thread again" />
          </Button>
        </>
      );
    return (
      <>
        <Button variant="ghost" size="sm" className="-ms-2.5" disabled={p.busy !== null} onClick={() => void p.rowDiscard(r)}>
          <BusyLabel busy={p.alone === `${key}|discard`} label="Discard" align="start" />
        </Button>
        {r.do === "discard" ? null : r.do === "later" ? (
          // The time the thread proposed is on the row; the ticked press keeps it, this sends it now.
          <Button variant="secondary" size="sm" disabled={p.busy !== null} onClick={() => void p.rowNow(r)}>
            <BusyLabel busy={p.alone === `${key}|now`} label={`${r.item.verb} now`} />
          </Button>
        ) : (
          <Button variant="secondary" size="sm" disabled={p.busy !== null} onClick={() => void p.rowPress(r)}>
            <BusyLabel busy={p.alone === `${key}|send`} label={`${r.item.verb} this one`} />
          </Button>
        )}
      </>
    );
  };
  const list = (
    <>
      <SummaryList head={null} rows={p.rows} onToggle={p.open ? p.toggle : undefined} onOpen={p.open1} host={host} actions={actions} />
      {p.gone ? <p className="border-t border-border pt-2 text-[13px] leading-5 text-muted-foreground">{p.gone === 1 ? "1 is no longer in the Outbox" : `${p.gone} are no longer in the Outbox`}</p> : null}
      {earnedLine(false)}
    </>
  );
  const decline = (
    <Button variant="ghost" size="sm" disabled={p.busy !== null} onClick={() => void p.decline()}>
      <BusyLabel busy={p.busy === "decline"} label="Not now" align="start" />
    </Button>
  );
  const primary = (
    <Tip label={p.label} shortcut={frame === "page" ? keyHint("mod+enter") : keyHint("enter")}>
      <Button size="sm" disabled={p.busy !== null || p.ticked.length === 0} onClick={() => void p.send()}>
        <BusyLabel busy={p.busy === "send" && !p.alone} label={p.ticked.length ? p.label : "Send"} />
      </Button>
    </Tip>
  );
  // How far a press on many is: its rows count as each one's end lands.
  const progress = p.progress ? (
    <Progress data-outbox-progress aria-label="Sending" value={p.progress.done} max={p.progress.of} getAriaValueText={() => `${p.progress!.done} of ${p.progress!.of}`} className="w-40 flex-nowrap items-center">
      <span className="shrink-0 text-xs leading-4 text-muted-foreground tabular-nums">
        {p.progress.done} of {p.progress.of}
      </span>
    </Progress>
  ) : null;
  const after: ReactNode = (
    <>
      {/* What his press did, only once he pressed: an open card with nothing to press says nothing of the kind. */}
      {request.answeredAt != null ? (
        <span data-outbox-request-by className="text-[13px] leading-5 text-muted-foreground tabular-nums">
          {answeredWords(request, p.mine)}
        </span>
      ) : null}
      {p.toDetail.length ? (
        <Button variant="ghost" size="sm" disabled={p.busy !== null} onClick={p.openDetail}>
          Open in the Outbox
        </Button>
      ) : null}
      {p.failedLater.length ? (
        <Button variant="secondary" size="sm" disabled={p.busy !== null} onClick={() => setPicking(true)}>
          Pick a new time…
        </Button>
      ) : null}
      {p.failed.length ? (
        <Button variant="secondary" size="sm" disabled={p.busy !== null} onClick={() => void p.sendAgain()}>
          <BusyLabel busy={p.busy === "again"} label={p.failed.length === 1 ? "Send again" : `Send ${p.failed.length} again`} />
        </Button>
      ) : null}
      {picking ? (
        <PickTime
          onClose={() => setPicking(false)}
          onPick={(at) => {
            setPicking(false);
            void p.laterAgain(at);
          }}
        />
      ) : null}
    </>
  );
  if (frame === "page")
    return (
      <>
        <DetailColumn>
          <header className="flex flex-col">
            <RequestFacts request={request} onOpenSession={onOpenSession} />
            <h1 aria-live="polite" className="mt-1 text-base font-semibold leading-6 tracking-[-0.01em] text-balance">
              {p.head}
            </h1>
          </header>
          <DeletesLine deletes={p.deletesNow} className="mt-3" />
          {request.quote ? (
            <div className="mt-2">
              <Asked quote={request.quote} />
            </div>
          ) : null}
          <div className="mt-4">{list}</div>
        </DetailColumn>
        <VerbBar>
          {!progress && p.open ? decline : null}
          {/* The bar is one row: where the pane is narrow the offer gives way, and the press keeps its place. */}
          {!progress && offer ? <span className="flex @max-[40rem]/outbox:hidden">{offer}</span> : null}
          <span className="flex-1" />
          {progress ?? (p.open ? (
            <>
              {after}
              {p.pressable.length ? primary : null}
            </>
          ) : (
            after
          ))}
        </VerbBar>
        {auto.dialog}
      </>
    );
  // Every row he pressed went: the card folds to one line of what happened.
  if (p.settledAll)
    return earned ? (
      <div>
        <RequestLine lead={p.head} detail={answeredWords(request, p.mine)} />
        {earnedLine(true)}
      </div>
    ) : (
      <RequestLine lead={p.head} detail={answeredWords(request, p.mine)} />
    );
  // Return presses the ticked rows while the focus is inside the card, but not on a button, a field or a menu (each keeps
  // its own Return); a tick is a checkbox, so Return there presses too.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // A held key repeats: Return pressed on a control that then moved the focus (Show all) must not go on to press the card.
    if (e.key !== "Enter" || e.repeat || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
    const at = e.target as HTMLElement;
    if (at.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="dialog"]') || (at.closest("button, a") && at.closest("[role=checkbox]") === null)) return;
    if (!p.open || p.busy !== null || !p.ticked.length) return;
    e.preventDefault();
    void p.send();
  };
  return (
    <section data-outbox-request aria-label={p.head} onKeyDown={onKeyDown} className={cn("w-full border border-border bg-card font-sans text-card-foreground", QUESTION_SHAPE)}>
      <div className="flex min-h-5 items-center gap-2">
        <Outbox aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h3 aria-live="polite" className="min-w-0 text-sm leading-5 font-medium text-pretty">
          {p.head}
        </h3>
      </div>
      <DeletesLine deletes={p.deletesNow} surface="bg-card" className="mt-3" />
      {request.quote ? (
        <div className="mt-1 ps-[22px]">
          <Asked quote={request.quote} />
        </div>
      ) : null}
      <div className="mt-3">{list}</div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {/* While a press runs the foot is its count alone; then the presses that are left, or what his press did. */}
        {progress ?? (p.open ? (
          <>
            {/* On the text edge at the foot's start, apart from the decision at its end; it wraps to its own line when narrow. */}
            {offer ? <span className="-ms-2.5 me-auto flex">{offer}</span> : null}
            {after}
            {decline}
            {p.pressable.length ? primary : null}
          </>
        ) : (
          after
        ))}
      </div>
      {auto.dialog}
    </section>
  );
}
