// Send to thread… and Report to Docket: the one picker (rides talkChunk; docs/agents/send-to-thread.md).
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Tip } from "../components/tip";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { usePointerHighlight } from "../hooks/usePointerHighlight";
import { cn } from "../lib/cn";
import { FORWARD_WORDS_MAX } from "@shared/forward";
import { filesLeftFor, forwardOrder, forwardRows, forwardTold, reportTarget, saveReportTarget, threadPlace } from "../lib/forward";
import type { ForwardSource as SendToThreadSource, SendToThreadAsk } from "../lib/sendToThreadPort";
import { keyHint } from "../lib/keys";
import { useSessionMetas } from "../lib/tcserver/store";
import type { SessionMeta } from "../lib/tcserver/types";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import { TypeGlyph } from "../surfaces/threads/TypeGlyph";
import { ArrowUp } from "./icons";
import { PickerDialog, PickerNote, pickerRowClass } from "./PickerDialog";

/**
 * One frame, the Go to File shell, in two steps on one field:
 *
 * 1. The field finds a thread: the masters first, newest first, then the
 *    other threads, any project and any computer. ↑ and ↓ move, Enter picks.
 * 2. The same field takes his line, "To <thread>" standing before it; under
 *    the rule, the message that goes, cut to three lines. Enter sends, with
 *    or without a line; ⌫ in the empty field goes back to the list.
 *
 * Report to Docket opens on step 2 with the master Settings names; the first
 * report has none, so it opens on step 1 over the masters and keeps the pick;
 * one from inside that master itself picks any thread for this once.
 * From Settings ("target") the pick is all there is.
 *
 * The send closes the picker at once and a toast says where it went or why
 * it did not: a thread whose harness must boot answers in its own time, and
 * he is not held to watch it. One that did not go opens the picker again on
 * the same thread with his line (lib/forward.ts forwardTold).
 */
export function SendToThread({ ask, onClose }: { ask: SendToThreadAsk; onClose: () => void }) {
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();
  const report = ask.kind === "report";
  const sourceId = ask.kind === "target" ? "" : ask.source.sessionId;
  const metas = useSessionMetas();
  // The order as the picker opened: a busy thread's pushes move no row under the pointer.
  const [order] = useState(() => forwardOrder(metas, sourceId));
  const [kept] = useState(() => (report ? reportTarget() : null));
  // A send that did not go opens again on the thread he picked, his line in the field.
  const again = ask.kind === "target" ? undefined : ask.again;
  const [retry] = useState(() => (again ? (metas.find((meta) => meta.id === again.targetId && !meta.archived) ?? null) : null));
  // A report from inside the kept master itself has nowhere to go: it picks a thread for this once, as a send does.
  const [target, setTarget] = useState<SessionMeta | null>(retry ?? (kept && kept.id !== sourceId ? kept : null));
  // Report to Docket's own target is not picked again here; Settings changes it.
  const [fixed] = useState(!!kept && target?.id === kept.id);
  // The first report, and Settings: the pick is the master that takes reports from now on.
  const keeps = ask.kind === "target" || (report && !kept);
  const [query, setQuery] = useState("");
  // His line survives a retry whose thread is gone: he picks another and it is there.
  const [words, setWords] = useState(again?.words ?? "");
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // The master for reports is picked among masters alone.
  const mastersOnly = keeps;
  const rows = useMemo(() => forwardRows(order, sourceId, query, mastersOnly), [order, sourceId, query, mastersOnly, metas]);
  const flat = useMemo(() => [...rows.masters, ...rows.threads], [rows]);
  const at = Math.min(active, Math.max(0, flat.length - 1));
  const { workspaces, projects } = useWorkspaceCatalog();
  // Where a thread lives, by name: its workspace (through its project when it has one), then its computer when that is not this one.
  const whereOf = (meta: SessionMeta): string => {
    const workspaceId = meta.workspaceId ?? projects.find((p) => p.id === meta.projectId)?.workspaceId;
    return [workspaces.find((w) => w.id === workspaceId)?.name, threadPlace(meta)].filter(Boolean).join(", ");
  };

  const pick = (meta: SessionMeta) => {
    if (saving) return;
    if (!keeps) return setTarget(meta);
    // Kept for every computer before anything goes.
    setSaving(true);
    setFailed(false);
    void saveReportTarget(meta).then(
      () => {
        if (ask.kind === "target") return onClose();
        setSaving(false);
        setTarget(meta);
      },
      () => {
        setSaving(false);
        setFailed(true);
      },
    );
  };

  const send = () => {
    if (!target || ask.kind === "target") return;
    void forwardTold(target.id, ask.source, words, report);
    onClose();
  };

  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    // A word still being composed keeps its keys.
    if (e.nativeEvent.isComposing) return;
    if (target) {
      if (e.key === "Enter") {
        e.preventDefault();
        // A held key that picked the thread sends nothing: the send takes a press of its own.
        if (!e.repeat) send();
      } else if (e.key === "Backspace" && words === "" && !fixed) {
        e.preventDefault();
        setTarget(null);
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (flat.length > 0) setActive((at + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const meta = flat[at];
      if (meta) pick(meta);
    } else if (e.key === "Tab") e.preventDefault();
  };

  if (target && ask.kind !== "target") {
    return (
      <PickerDialog
        // The field is named by what it takes; who it goes to stands before it and is read as its description.
        label="Add a line"
        data-send-to-thread
        search={search}
        query={words}
        onQuery={setWords}
        onSearchKey={onKey}
        onClose={onClose}
        maxLength={FORWARD_WORDS_MAX}
        leading={<SendTo title={target.title} />}
        hint="Add a line"
        trailing={<SendEnd report={report} onSend={send} />}
      >
        <SendQuote text={ask.source.text} />
        <FilesLeft source={ask.source} target={target} />
      </PickerDialog>
    );
  }

  const label = keeps ? "Pick a master for reports" : report ? "Report to thread" : "Send to thread";
  const none = flat.length > 0 ? null : query.trim() ? (keeps ? "No master matches" : "No thread matches") : keeps ? "No master yet" : "No other thread to send to";
  return (
    <PickerDialog
      label={label}
      data-send-to-thread
      search={search}
      query={query}
      onQuery={(next) => {
        setQuery(next);
        setActive(0);
      }}
      onSearchKey={onKey}
      onClose={onClose}
      listId={none ? undefined : listId}
      activeId={flat[at] ? `${listId}-${flat[at].id}` : null}
      trailing={saving ? <Spinner className="me-1.5 size-3.5 text-muted-foreground" /> : undefined}
    >
      {failed ? (
        <p role="alert" className="flex h-7 items-center px-3 text-xs text-destructive">
          Couldn't keep that pick. Try again.
        </p>
      ) : null}
      {none ? <PickerNote>{none}</PickerNote> : <ThreadRows id={listId} rows={rows} active={at} whereOf={whereOf} onActive={setActive} onPick={pick} />}
    </PickerDialog>
  );
}

/** Who his line goes to, before it in the field: "To" muted, the thread in foreground, so the hint after it reads as the field's own. */
export function SendTo({ title }: { title: string }) {
  return (
    // At most half a narrow window, so his line keeps room beside a long title.
    <span className="inline-block max-w-[min(16rem,40vw)] truncate align-bottom">
      To <span className="text-foreground">{title}</span>
    </span>
  );
}

/** The field's end on step 2: the composer's own Send, at the field's size, with its key. */
export function SendEnd({ report, onSend }: { report: boolean; onSend: () => void }) {
  const label = report ? "Report" : "Send";
  return (
    <Tip label={label} shortcut={keyHint("enter")}>
      <Button size="icon-xs" rounded aria-label={label} onClick={onSend}>
        <ArrowUp className="size-3.5" />
      </Button>
    </Tip>
  );
}

/** The message that goes, under the rule: its first three lines, muted, in a row's inset. */
export function SendQuote({ text }: { text: string }) {
  return (
    <p data-send-quote className="line-clamp-3 px-3 pt-1 pb-2 text-[13px] leading-5 break-words whitespace-pre-wrap text-muted-foreground">
      {text.trim()}
    </p>
  );
}

/** The message's files that do not go with it to this thread, by name, under the quote: the receiving host's own
 *  verdict (lib/forward.ts filesLeftFor), drawn once it answers. */
export function FilesLeft({ source, target }: { source: SendToThreadSource; target: SessionMeta }) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    setNames([]);
    void filesLeftFor(source, target).then((left) => live && setNames(left));
    return () => void (live = false);
  }, [source, target]);
  if (names.length === 0) return null;
  return (
    <p data-files-left className="-mt-1 truncate px-3 pb-2 text-xs text-muted-foreground">
      Not sent: {names.join(", ")}
    </p>
  );
}

/**
 * The list: the masters, then the other threads, a heading over each kind
 * only where both stand. A row is the thread's type glyph, its title, and at
 * its end, muted, where it lives (`whereOf`: its workspace, then its
 * computer when that is not this one).
 */
export function ThreadRows({
  id,
  rows,
  active,
  whereOf,
  onActive,
  onPick,
}: {
  id: string;
  rows: { masters: SessionMeta[]; threads: SessionMeta[] };
  active: number;
  whereOf: (meta: SessionMeta) => string;
  onActive: (index: number) => void;
  onPick: (meta: SessionMeta) => void;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const flat = useMemo(() => [...rows.masters, ...rows.threads], [rows]);
  const { activeRef, onMouseMove, onRowEnter } = usePointerHighlight<HTMLDivElement>({ active, items: flat, onActive });
  const row = (meta: SessionMeta, index: number) => {
    const highlighted = index === active;
    const where = whereOf(meta);
    return (
      <div
        key={meta.id}
        id={`${id}-${meta.id}`}
        ref={highlighted ? activeRef : undefined}
        role="option"
        aria-selected={highlighted}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => onRowEnter(index)}
        onClick={() => onPick(meta)}
        className={pickerRowClass(highlighted)}
      >
        <span className="grid size-4 shrink-0 place-items-center">
          <TypeGlyph type={meta.threadType} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate">{meta.title}</span>
        {where ? <span className="max-w-[45%] min-w-0 truncate text-xs text-muted-foreground">{where}</span> : null}
      </div>
    );
  };
  const heading = (label: string, first: boolean) => (
    <div role="presentation" data-picker-group className={cn("px-3 pb-1 text-[11px] leading-4 font-medium text-muted-foreground", first ? "pt-1" : "pt-2")}>
      {label}
    </div>
  );
  // A heading parts the two kinds only where both stand.
  const both = rows.masters.length > 0 && rows.threads.length > 0;
  return (
    <div
      ref={lockOverscroll}
      id={id}
      role="listbox"
      aria-label="Threads"
      onMouseMove={onMouseMove}
      className="max-h-[min(380px,50vh)] overflow-x-hidden overflow-y-auto overscroll-none [--scrollbar-inset:var(--radius-xl)]"
    >
      {both ? heading("Masters", true) : null}
      {rows.masters.map((meta, index) => row(meta, index))}
      {both ? heading("Threads", false) : null}
      {rows.threads.map((meta, index) => row(meta, rows.masters.length + index))}
    </div>
  );
}
