import { useEffect, useState } from "react";
import type { AwayDecided } from "@shared/away";
import { needsHim, NOT_UNDONE } from "@shared/work";
import { BusyLabel, Button } from "../../components/ui/button";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../chrome/Modal";
import { StatusMark } from "../../components/ui/status";
import { TruncateTip } from "../../components/tip";
import { loadToast } from "../../components/ui/toaster";
import { SectorDot } from "../../chrome/WorkspaceGlyph";
import { Outbox } from "../../chrome/icons";
import { useEnvironments } from "../../lib/connection";
import { workSwitch } from "../../lib/workSwitch";
import { useTitlesOf } from "../../lib/threadMentions";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import { AWAY_HEADING, awayLine, awaySections, byWorkspace, spanWords, WORK_CHATS_KEY, type AwayCounts } from "./model";
import { refreshResult, rereadResults, undoneWord, resultsSince, undoResult, useLiveResult, type HostResult } from "./results";
import { loadHost, outboxNow, useOutbox, wantOutboxItem, type HostItem } from "./store";
import { askedItemKeys, loadRequests, openRequestsNow, requestKey, requestName, useOpenRequests } from "./requests";
import { rowWords } from "./OutboxView";
import { itemFailWords, pressFailWords } from "./failWords";
import { layoutWords } from "../../lib/layoutWords";

/** One host's tally of the stretch, as its Away push carried it. */
export type AwayHost = { environmentId: string; decided: AwayDecided };
export type AwayDecidedRow = { environmentId: string; sessionId: string; count: number };

/** What the return lists, collected from each host and merged here. */
export type AwayReport = {
  since: number;
  until: number;
  /** what still waits: the Outbox's own list, read live */
  held: number;
  failed: number;
  decided: AwayDecidedRow[];
  /** writes made while he was away (`work_results` since Away began), sends left out: they are in Sent */
  written: HostResult[];
  /** hosts whose writes did not come back: a partial read, said with one Retry, never an empty list */
  unread: string[];
  /** hosts whose Outbox did not answer: what waits there is not known, said with one Retry, never "nothing held" */
  outboxDown: string[];
};

/**
 * A host's writes during the stretch, sends left out; rejects when the host
 * does not answer. Cut at `until`, the moment he came back, so a Retry later
 * never lists a write made after he returned as one made while he was away.
 */
const writesOf = async (environmentId: string, since: number, until: number): Promise<HostResult[]> =>
  (await resultsSince(environmentId, since)).filter((r) => !isSend(r) && r.createdAt <= until);

/** The toast when the only thing to say is a read that failed. */
export const UNREAD_LINE = "What was written while you were away did not all load";
/** The toast when the only thing to say is that an Outbox did not answer. */
export const OUTBOX_DOWN_LINE = "What waits in the Outbox did not all load";

const isSend = (r: HostResult): boolean => !!(r.ref as { held?: unknown } | null)?.held;

/**
 * Each host's part of the return (docs/agents/work-outbox.md, "Back from
 * Away"): its Outbox read afresh, and its writes since its own stretch
 * began. A host whose writes do not come back is named in `unread`, so the
 * list says the read was partial and offers Retry, and the toast still comes
 * when that was all there was to read.
 */
export async function gatherAway(hosts: readonly AwayHost[], now = Date.now()): Promise<{ report: AwayReport; line: string } | null> {
  // One stretch for every host: the latest start any of them reports. A peer that missed the flip still holds an
  // older stretch's start (or 0), and its writes from before this one are not "while you were away".
  const since = Math.max(0, ...hosts.map((h) => h.decided.since));
  const unread: string[] = [];
  const parts = await Promise.all(
    hosts.map(async (h) => {
      if (!workSwitch.hosts().has(h.environmentId)) return [];
      const [, , written] = await Promise.all([
        loadHost(h.environmentId),
        loadRequests(h.environmentId),
        since > 0 ? writesOf(h.environmentId, since, now).catch(() => (unread.push(h.environmentId), [] as HostResult[])) : Promise.resolve([] as HostResult[]),
      ]);
      return written;
    }),
  );
  const outboxRead = outboxNow();
  // loadHost resolves either way and keeps a host's failure beside its last lists: a down Outbox is named, not read as empty.
  const outboxDown = outboxRead.errors.map((e) => e.environmentId).filter((id) => hosts.some((h) => h.environmentId === id));
  // A down host's last lists are stale: they are not counted as what waits now.
  // The one count (needsHim): a send under way or one he timed is not waiting on him. An open request is one.
  const requests = openRequestsNow().filter((r) => !outboxDown.includes(r.environmentId));
  const asked = askedItemKeys(requests);
  const waiting = outboxRead.waiting.filter((i) => !outboxDown.includes(i.environmentId) && needsHim(i) && !asked.has(`${i.environmentId}:${i.ref.at}:${i.ref.id}`));
  const failed = waiting.filter((i) => i.state === "failed").length;
  const held = waiting.length - failed + requests.length;
  const decided = hosts.flatMap((h) => h.decided.threads.filter((t) => t.count > 0).map((t) => ({ environmentId: h.environmentId, sessionId: t.sessionId, count: t.count })));
  const counts: AwayCounts = { held, failed, decided: decided.reduce((n, d) => n + d.count, 0), written: parts.flat().length };
  // A down Outbox is said in the toast too: beside what else happened, or alone.
  const base = awayLine(counts);
  const line = outboxDown.length ? (base ? `${base}. ${OUTBOX_DOWN_LINE}` : OUTBOX_DOWN_LINE) : (base ?? (unread.length ? UNREAD_LINE : null));
  if (!line) return null;
  return { report: { since: since || now, until: now, held, failed, decided, written: parts.flat(), unread, outboxDown }, line };
}

const toastError = (err: unknown) => void loadToast().then((t) => t.error(pressFailWords(err, "It was not undone")));

/**
 * The list behind the return toast's Review (docs/DESIGN.md "Back from
 * Away": held items are the Outbox's): one dialog whose sections come in the
 * order he must act. Held is each workspace and how many wait there, Failed
 * each act that did not go and why; neither is sent from here, so a send that
 * may have gone keeps the Outbox's own guard. Decided is each thread with its
 * count and Open, Written each write with its way back; a host whose writes
 * did not load is one red line under Written with one Retry. Held and failed
 * are read live from the Outbox; Open the Outbox sits at the footer's start.
 */
export function AwayReturnWork({
  report,
  onClose,
  onOpenSession,
  onOpenOutbox,
}: {
  report: AwayReport;
  onClose: () => void;
  onOpenSession: (sessionId: string, environmentId: string) => void;
  onOpenOutbox: () => void;
}) {
  const outbox = useOutbox();
  const workspaces = useWorkspaces();
  const environments = useEnvironments();
  // The Outbox's own failure, read live: a down host's stale lists are left out, and its line has Retry.
  const down = outbox.errors.map((e) => e.environmentId);
  const requests = useOpenRequests().filter((r) => !down.includes(r.environmentId));
  const asked = askedItemKeys(requests);
  const answered = outbox.waiting.filter((i) => !down.includes(i.environmentId) && needsHim(i) && !asked.has(`${i.environmentId}:${i.ref.at}:${i.ref.id}`));
  const held = answered.filter((i) => i.state !== "failed");
  const failed = answered.filter((i) => i.state === "failed");
  const [writes, setWrites] = useState<{ written: HostResult[]; unread: string[] }>({ written: report.written, unread: report.unread });
  const [rereading, setRereading] = useState(false);
  const reread = async (): Promise<void> => {
    setRereading(true);
    const answers = await Promise.allSettled(writes.unread.map((env) => writesOf(env, report.since, report.until)));
    setWrites((was) => ({
      written: [...was.written, ...answers.flatMap((a) => (a.status === "fulfilled" ? a.value : []))],
      unread: was.unread.filter((_, i) => answers[i]!.status === "rejected"),
    }));
    setRereading(false);
  };
  // The toast's list may be old by the time he opens it (a tidy that grew, an Undo from his phone): each host's rows are
  // read again as Review opens, into the cache each row follows (Sol R6-S6). A reconnect does the same (results.ts).
  useEffect(() => {
    for (const env of new Set(report.written.map((r) => r.environmentId))) void rereadResults(env, report.written.filter((r) => r.environmentId === env)).catch(() => undefined);
  }, [report]);
  // Written shows while a host's writes are missing too: its red line and Retry live there.
  const [rereadingOutbox, setRereadingOutbox] = useState(false);
  const rereadOutbox = async (): Promise<void> => {
    setRereadingOutbox(true);
    await Promise.all(down.map((env) => loadHost(env)));
    setRereadingOutbox(false);
  };
  const counts: AwayCounts = { held: held.length + requests.length || down.length, failed: failed.length, decided: report.decided.length, written: writes.written.length || writes.unread.length };
  const titleOf = useTitlesOf([...requests, ...report.decided].map((each) => each.sessionId));
  const nameOf = (environmentId: string, workspaceId: string | null) =>
    !workspaceId || workspaceId === WORK_CHATS_KEY ? layoutWords().chats : (workspaces.find((w) => w.environmentId === environmentId && w.id === workspaceId)?.name ?? layoutWords().aWorkspace);
  const hostOf = (environmentId: string) => (environments.length > 1 ? environments.find((e) => e.id === environmentId)?.name : undefined);
  const hostName = (environmentId: string) => environments.find((e) => e.id === environmentId)?.name ?? "A host";
  return (
    <Modal onClose={onClose} title="While you were away" description={spanWords(report.since, report.until)}>
      <ModalBody className="gap-4">
        {awaySections(counts).length === 0 ? <p className="text-[13px] text-muted-foreground">Everything here is done.</p> : null}
        {awaySections(counts).map((section) => (
          <section key={section} aria-label={AWAY_HEADING[section]} className="flex flex-col">
            <h2 className="flex h-7 items-center text-xs font-medium text-muted-foreground">{AWAY_HEADING[section]}</h2>
            {section === "held" ? (
              <>
                {/* A thread's request is one row; Open shows it in the Outbox, where his press answers it. */}
                {requests.map((request) => (
                  <Row key={requestKey(request)} media={<Outbox className="size-3.5 text-muted-foreground" />} title={requestName(request)} line={titleOf(request.sessionId) ? `Asked in ${titleOf(request.sessionId)}` : null}>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        wantOutboxItem(requestKey(request));
                        onOpenOutbox();
                      }}
                    >
                      Open
                    </Button>
                  </Row>
                ))}
                {byWorkspace(held).map((group) => (
                  <Row
                    key={group.key}
                    media={<SectorDot sector={group.sector} />}
                    title={nameOf(group.items[0]!.environmentId, group.workspaceId)}
                    line={heldWords(group.items)}
                  />
                ))}
                {down.length ? (
                  <div role="alert" data-away-outbox-down="" className="flex min-h-10 items-center gap-3 border-t border-border py-1.5 first-of-type:border-t-0">
                    <StatusMark state="failed" word={false} />
                    <span className="min-w-0 flex-1 text-xs leading-4 text-destructive">
                      {down.length === 1 ? `${hostName(down[0]!)}'s Outbox did not answer` : `${down.length} hosts' Outboxes did not answer`}
                    </span>
                    <Button variant="ghost" size="xs" disabled={rereadingOutbox} onClick={() => void rereadOutbox()}>
                      <BusyLabel busy={rereadingOutbox} label="Retry" />
                    </Button>
                  </div>
                ) : null}
              </>
            )
              : section === "failed"
                ? failed.map((item) => <Row key={`${item.environmentId}:${item.ref.id}`} title={rowWords(item).act} line={itemFailWords(item)} tone="failed" />)
                : section === "decided"
                  ? report.decided.map((d) => (
                      <Row
                        key={`${d.environmentId}:${d.sessionId}`}
                        title={titleOf(d.sessionId) ?? "A thread"}
                        line={[`${d.count} ${d.count === 1 ? "decision" : "decisions"}`, hostOf(d.environmentId)].filter(Boolean).join(", ")}
                      >
                        <Button variant="ghost" size="xs" onClick={() => onOpenSession(d.sessionId, d.environmentId)}>
                          Open
                        </Button>
                      </Row>
                    ))
                  : (
                      <>
                        {writes.written.map((r) => (
                          <WrittenRow key={r.id} row={r} />
                        ))}
                        {writes.unread.length ? (
                          <div role="alert" data-away-unread="" className="flex min-h-10 items-center gap-3 border-t border-border py-1.5 first-of-type:border-t-0">
                            <StatusMark state="failed" word={false} />
                            <span className="min-w-0 flex-1 text-xs leading-4 text-destructive">
                              {writes.unread.length === 1 ? `${hostName(writes.unread[0]!)} did not answer` : `${writes.unread.length} hosts did not answer`}
                            </span>
                            <Button variant="ghost" size="xs" disabled={rereading} onClick={() => void reread()}>
                              <BusyLabel busy={rereading} label="Retry" />
                            </Button>
                          </div>
                        ) : null}
                      </>
                    )}
          </section>
        ))}
      </ModalBody>
      <DialogFooter
        start={
          counts.held || counts.failed ? (
            <Button variant="ghost" onClick={onOpenOutbox}>
              Open the Outbox
            </Button>
          ) : undefined
        }
        confirmLabel="Done"
        onConfirm={onClose}
        closeOnConfirm
      />
    </Modal>
  );
}

/** "2 mails waiting", or "3 waiting" across kinds: what a workspace holds, said once; the acts themselves are the Outbox's. */
export function heldWords(items: readonly Pick<HostItem, "kind">[]): string {
  const mail = items.every((i) => i.kind === "mail.send" || i.kind === "office.mail.send");
  return mail ? `${items.length} ${items.length === 1 ? "mail" : "mails"} waiting` : `${items.length} waiting`;
}

function Row({ title, line, tone, media, children }: { title: string; line?: string | null; tone?: "failed"; media?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-10 min-w-0 items-center gap-3 border-t border-border py-1.5 first-of-type:border-t-0">
      {tone ? <StatusMark state="failed" word={false} /> : media ? <span className="flex size-3.5 shrink-0 items-center justify-center">{media}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] leading-5">{title}</span>
        {line ? (
          // A line cut short says the rest on hover: a failed act's reason is this list's whole point.
          <TruncateTip text={line}>
            <span data-row-line="" className={tone ? "truncate text-xs leading-4 text-destructive" : "truncate text-xs leading-4 text-muted-foreground"}>
              {line}
            </span>
          </TruncateTip>
        ) : null}
      </span>
      {children ? <span className="flex shrink-0 items-center">{children}</span> : null}
    </div>
  );
}

function WrittenRow({ row }: { row: HostResult }) {
  const [busy, setBusy] = useState(false);
  // The Result as the host tells it now: what an Undo answered, a batch grown since, an Undo pressed elsewhere.
  const shown = useLiveResult(row);
  const undo = async () => {
    setBusy(true);
    try {
      await undoResult(shown);
    } catch (err) {
      // Refused for what changed since this view drew it (a batch grown): the row reads the host again and waits for his next press.
      void refreshResult(shown).catch(() => undefined);
      toastError(err);
    } finally {
      setBusy(false);
    }
  };
  // What an Undo left as it was goes on the row's line, whole on hover; the title keeps the Result's own words.
  const cut = shown.summary.indexOf(NOT_UNDONE);
  const title = cut >= 0 ? shown.summary.slice(0, cut) : shown.summary;
  const left = cut >= 0 ? shown.summary.slice(cut + NOT_UNDONE.length) : "";
  const word = undoneWord(shown);
  const line = word && word !== "Undone" && left ? (shown.undoneAt ? left : `${word}: ${left}`) : shown.account;
  return (
    <Row title={title} line={line}>
      {shown.undoneAt ? (
        <span className="text-xs text-muted-foreground">{word}</span>
      ) : shown.undo ? (
        <Button variant="ghost" size="xs" disabled={busy} onClick={() => void undo()}>
          <BusyLabel busy={busy} label={shown.undo.label ?? "Undo"} />
        </Button>
      ) : null}
    </Row>
  );
}
