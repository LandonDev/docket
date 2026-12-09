import { COPIED_MS } from "../../lib/clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLinkMay } from "../../lib/linkMayCore";
import { useHostHeld } from "../../lib/connection/degraded";
import { useEnvironments } from "../../lib/connection/status";
import { nameInLine } from "../../lib/hostWords";
import { HeldTip } from "../../components/heldTip";
import { emptyNotes, notesAsBrief, notesEmpty } from "@shared/notes";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@renderer/components/ui/empty";
import { Arrive, Region } from "@renderer/components/bones";
import { StatusMark } from "@renderer/components/ui/status";
import { Textarea } from "@renderer/components/ui/textarea";
import { TooltipProvider } from "@renderer/components/ui/tooltip";
import { Check, Copy, Pencil } from "../../chrome/icons";
import type { Session } from "../../lib/session";
import { retryNotes, saveNotes, useNotesFailure, useNotesRetrying, useThreadNotes } from "../../lib/threadNotes";
import { FailLine } from "../FailLine";
import { AgentMarkdown, MarkdownSourceHighlight } from "../AgentMarkdown";
import { timeAgo } from "../../lib/duration";
import { SwapIcon } from "../../motion/IconSwap";
import { IconAction } from "../transcript/IconAction";

const SAVE_DEBOUNCE_MS = 700;
/** How long the copy button shows its check. */

type SaveState = "idle" | "saving" | "saved" | "failed";

/** Why a save of the notes failed, as the link says it everywhere, a sentence with the host named ("The box did not
 *  answer", `dialogErrorWords`' first sentence), or null when the host said nothing he can act on (R1-O12) or the
 *  link is down, which the line over the composer already says (R3-O1). */
export function notesSaveWhy(error: unknown, host?: string): string | null {
  const raw = error instanceof Error ? error.message : String(error);
  const named = host ? nameInLine(host) : "its host";
  const Named = named.charAt(0).toUpperCase() + named.slice(1);
  // A link that is down is the line over the composer's to say (`linkWords`): worded once, never here too (R3-O1).
  if (/not connected|connection closed|socket closed|^closed\.?$/i.test(raw)) return null;
  if (/did not answer|timed out|no answer/i.test(raw)) return `${Named} did not answer`;
  if (/^forbidden\b|not allowed|may not/i.test(raw)) return `This computer's key may not do that on ${named}`;
  return null;
}

/**
 * The thread's working notes: the right panel's Notes section
 * (surfaces/RightPanel.tsx). What the thread keeps for its next window and
 * its successors (src/main/server/threadNotes.ts), rendered live from the
 * `notes` push. The person edits the whole text in place (the pencil, then
 * Done); each save lands in the file the harness reads on its next tool
 * call. "Copy as brief" turns the notes into the first message of a new
 * thread.
 */
export function NotesBody({ session }: { session: Session }) {
  const doc = useThreadNotes(session.environmentId, session.id);
  // A read that failed with nothing to show says so, with Retry, in the bones' place (R1-O1).
  const readWhy = useNotesFailure(session.id);
  const readFailed = doc === undefined && readWhy !== null;
  const retryingRead = useNotesRetrying(session.id);
  const mayEdit = useLinkMay(session.environmentId, "session.notes.set");
  // Round 2: an edit begun while the host is away could only end in a failed save; Edit waits, the link's words its tooltip.
  const held = useHostHeld(session.environmentId);
  const hostName = useEnvironments().find((e) => e.id === session.environmentId)?.name;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState<SaveState>("idle");
  const [why, setWhy] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  // The text the edit began from; a push past it means the thread wrote
  // while the person typed.
  const baseRef = useRef<string>("");
  const dirtyRef = useRef(false);
  const draftRef = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteChanged = editing && !!doc && doc.text !== baseRef.current;

  // A failed save keeps the draft in sight: the source stays open, his words in it, until a save lands.
  const persist = useCallback(
    async (text: string, again = false): Promise<void> => {
      if (again) setRetrying(true);
      else setSaving("saving");
      try {
        const saved = await saveNotes(session.environmentId, session.id, text);
        baseRef.current = saved.text;
        dirtyRef.current = false;
        setSaving("saved");
        setWhy(null);
      } catch (error) {
        setSaving("failed");
        setWhy(notesSaveWhy(error, hostName));
        setEditing(true);
      } finally {
        if (again) setRetrying(false);
      }
    },
    [session.environmentId, session.id, hostName],
  );

  const retry = (): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void persist(draftRef.current, true);
  };

  const beginEdit = (): void => {
    // A draft whose save failed comes back as it was, still to be saved.
    const retry = saving === "failed" && !!draft;
    const text = retry ? draft : doc?.text && doc.text.trim() ? doc.text : emptyNotes();
    baseRef.current = doc?.text ?? "";
    dirtyRef.current = retry;
    draftRef.current = text;
    setDraft(text);
    setSaving("idle");
    setEditing(true);
  };

  const onChange = (text: string): void => {
    setDraft(text);
    draftRef.current = text;
    dirtyRef.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(text), SAVE_DEBOUNCE_MS);
  };

  const finishEdit = (): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (dirtyRef.current) void persist(draft);
    setEditing(false);
  };

  const reload = (): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    baseRef.current = doc?.text ?? "";
    dirtyRef.current = false;
    draftRef.current = doc?.text ?? emptyNotes();
    setDraft(draftRef.current);
  };

  // Leaving the body (another section, the panel closing, a thread switch)
  // lands an unsaved draft at once instead of dropping its pending save.
  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (dirtyRef.current) void persist(draftRef.current);
    };
  }, [persist]);
  const [sawId, setSawId] = useState(session.id);
  if (sawId !== session.id) {
    setSawId(session.id);
    setEditing(false);
    setSaving("idle");
    setWhy(null);
  }

  return (
    <NotesView
      loading={doc === undefined && !readFailed}
      readFailed={readFailed}
      retryingRead={retryingRead}
      onRetryRead={() => void retryNotes(session.environmentId, session.id)}
      text={doc?.text ?? ""}
      updatedAt={doc?.updatedAt ?? null}
      saving={saving}
      why={why}
      retrying={retrying}
      onRetry={retry}
      editing={editing}
      draft={draft}
      remoteChanged={remoteChanged}
      title={session.title}
      cwd={session.cwd}
      onEdit={mayEdit ? beginEdit : undefined}
      held={held}
      onDone={finishEdit}
      onChange={onChange}
      onLoadTheirs={reload}
    />
  );
}

/** The state line's words: a save in flight or failed wins over the age. */
export function notesStateLine(saving: SaveState, updatedAt: number | null): string | null {
  if (saving === "saving") return "Saving…";
  if (saving === "failed") return "Save failed";
  if (!updatedAt) return null;
  const ago = timeAgo(updatedAt);
  return ago === "now" ? "Updated just now" : `Updated ${ago} ago`;
}

/** The Notes section given its data (NotesBody; tests; ui:preview fixtures). */
export function NotesView({
  loading,
  readFailed = false,
  retryingRead = false,
  onRetryRead,
  text,
  updatedAt,
  saving,
  why = null,
  retrying = false,
  onRetry,
  editing,
  draft,
  remoteChanged,
  title,
  cwd,
  onEdit,
  held = null,
  onDone,
  onChange,
  onLoadTheirs,
}: {
  loading: boolean;
  /** The first read failed and nothing came: one red line with Retry where the notes go. */
  readFailed?: boolean;
  /** His Retry's read is out: the line stays, its Retry spinning, until the answer replaces it. */
  retryingRead?: boolean;
  onRetryRead?: () => void;
  text: string;
  updatedAt: number | null;
  saving: SaveState;
  /** Why the last save failed, in his words (`notesSaveWhy`); null when the host said nothing plain. */
  why?: string | null;
  /** A Retry is in flight: the failed line stays, its Retry spinning, until the answer. */
  retrying?: boolean;
  onRetry?: () => void;
  editing: boolean;
  draft: string;
  remoteChanged: boolean;
  title: string;
  cwd?: string;
  /** Absent for a key that may not write the notes (D5): read only, no Edit. */
  onEdit?: () => void;
  /** The host away (D5): Edit and Start the notes are held, this their tooltip. */
  held?: string | null;
  onDone: () => void;
  onChange: (text: string) => void;
  onLoadTheirs: () => void;
}) {
  const has = text.trim().length > 0 && !notesEmpty(text);
  const state = loading ? null : notesStateLine(saving, updatedAt);

  if (!loading && !readFailed && !has && !editing && saving !== "failed") {
    // Where the notes' bones stood a moment ago, the empty state comes in over them.
    return (
      <Arrive className="flex min-h-0 flex-1 flex-col">
      <Empty className="p-6">
        <EmptyHeader>
          <EmptyTitle>No notes yet</EmptyTitle>
        </EmptyHeader>
        {onEdit ? (
          <EmptyContent>
            <HeldTip held={held}>
              <Button variant="secondary" size="sm" disabled={!!held} onClick={onEdit}>
                Start the notes
              </Button>
            </HeldTip>
          </EmptyContent>
        ) : null}
      </Empty>
      </Arrive>
    );
  }

  // The provider holds the top row alone, never the scroller: the lazy
  // provider remounts what it wraps when the tooltips warm.
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="notes-section">
      <TooltipProvider>
        {/* A 16px line 10px from each edge keeps the 36px row; a failed save's reason stacks under it, across the row. */}
        <div data-slot="section-top" className="flex shrink-0 flex-col px-3 py-2.5">
          <div className="flex h-4 items-center justify-between gap-2">
            {saving === "failed" ? (
              // A failed save in the one status vocabulary, as a file pane's header says it, with Retry.
              <span className="flex min-w-0 items-center gap-2" data-save-failed>
                <StatusMark state="failed" word="Save failed" className="shrink-0 text-xs" />
                {onRetry ? (
                  // The host away: a Retry could only fail again, so it is held with the link's words, as Edit is.
                  <HeldTip held={held}>
                    <Button variant="ghost" size="xs" className="shrink-0" disabled={retrying || !!held} onClick={onRetry}>
                      <BusyLabel busy={retrying} label="Retry" />
                    </Button>
                  </HeldTip>
                ) : null}
              </span>
            ) : (
              <span className="block min-w-0 truncate text-xs leading-4 tabular-nums text-muted-foreground">{state}</span>
            )}
            {loading || readFailed ? null : (
              <div className="flex shrink-0 items-center gap-0.5">
                {has || editing ? <CopyBrief text={editing ? draft : text} title={title} /> : null}
                {editing ? (
                  <Button variant="ghost" size="sm" onClick={onDone}>
                    Done
                  </Button>
                ) : onEdit ? (
                  <HeldTip held={held}>
                    <IconAction label="Edit notes" disabled={!!held} onClick={onEdit}>
                      <Pencil className="size-3.5" />
                    </IconAction>
                  </HeldTip>
                ) : null}
              </div>
            )}
          </div>
          {/* Its reason stacks 2px under the word, on the word's edge, and wraps across the row: never cut (R3-O1). */}
          {saving === "failed" && why ? (
            <p data-save-why className="mt-0.5 ps-5.5 text-xs text-pretty text-muted-foreground">
              {why}
            </p>
          ) : null}
        </div>
      </TooltipProvider>
      {editing ? (
        <>
          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            <div className="px-3 py-2">
              <NotesSource value={draft} onChange={onChange} onDone={onDone} />
            </div>
          </div>
          {remoteChanged ? (
            <div className="flex shrink-0 items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">The thread updated the notes</span>
              <Button variant="link" size="sm" className="h-auto shrink-0 px-0 text-xs" onClick={onLoadTheirs}>
                Load theirs
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <Region fill loading={loading} label="Loading notes" bones={<SampleNotes />}>
          {loading ? null : readFailed ? (
            // The host away: Retry could only fail again, so it is held with the link's words, as Edit is.
            <FailLine words="Couldn't read the notes" onRetry={onRetryRead} retrying={retryingRead} held={held} className="px-3 py-2" />
          ) : (
            <div tabIndex={0} data-slot="notes-scroller" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto focus-ring">
              <div className="px-3 py-2 select-text">
                <AgentMarkdown text={text} cwd={cwd} size="compact" />
              </div>
            </div>
          )}
        </Region>
      )}
    </div>
  );
}

/** The notes' bones: a heading and two lines on the compact markdown's 14/22 pitch (AgentMarkdown `compact`),
 *  drawn as plain words, since the markdown's own renderer reads in a worker. */
function SampleNotes() {
  return (
    <div className="px-3 py-2 text-sm leading-[22px]">
      <p className="text-base leading-6 font-semibold">Goal</p>
      <p>Make the right panel's sections read as one surface.</p>
      <p>Slice one landed; the next is in flight.</p>
    </div>
  );
}

/** Copies the notes as the first message of a new thread; the icon swaps to a check for a beat. */
function CopyBrief({ text, title }: { text: string; title: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <IconAction
      label={done ? "Copied" : "Copy as brief"}
      onClick={() => {
        void navigator.clipboard.writeText(notesAsBrief(text, title)).then(
          () => setDone(true),
          () => setDone(false),
        );
      }}
    >
      <SwapIcon swapped={done} from={<Copy className="size-3.5" />} to={<Check className="size-3.5" />} />
    </IconAction>
  );
}

/** The source editor: a textarea over a highlighted mirror of the same
 *  lines, so headings read as headings while typing (the notebook's recipe,
 *  without its gutter). Escape is Done. */
function NotesSource({ value, onChange, onDone }: { value: string; onChange: (value: string) => void; onDone: () => void }) {
  const lines = value.split("\n");
  return (
    <div className="relative min-h-full">
      <div aria-hidden className="pointer-events-none font-mono text-[13px] leading-5 text-foreground">
        {lines.map((line, index) => (
          <div key={index} className="min-h-5 whitespace-pre-wrap wrap-break-word">
            {line ? <MarkdownSourceHighlight text={line} /> : " "}
          </div>
        ))}
      </div>
      <Textarea
        value={value}
        autoFocus
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onDone();
        }}
        spellCheck={false}
        aria-label="Notes source"
        className="markdown-source-field absolute inset-0 block h-full min-h-0 w-full resize-none overflow-hidden rounded-none border-0 p-0 font-mono leading-5 whitespace-pre-wrap wrap-break-word shadow-none! field-sizing-fixed"
      />
    </div>
  );
}
