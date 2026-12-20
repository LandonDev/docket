import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AimTarget, Capture } from "@shared/aim";
import type { AimThread, ProposedTarget } from "@shared/aimTarget";
import type { MirrorEnvironment } from "@shared/launchMirror";
import { deliver, failureOf, HERE, type SendDeps, type Sent } from "./send";
import { SheetView, type ListRow } from "./SheetView";
import { failWords } from "./words";

/** One aim as main holds it (src/main/aim/session.ts `SheetState`). */
export interface SheetState {
  phase: "idle" | "aiming" | "ready" | "sending" | "failed" | "refused";
  aim: number;
  marks: { n: number; kind: "thing" | "area"; what: string; note?: string }[];
  moved?: [number, number][];
  window?: { app: string; title: string; note?: string };
  captureId?: string;
  why?: string;
  /** a picture of more than one window, small */
  picture?: string;
  /** his last click fell on a never-captured app */
  skipped?: string;
  /** false: nothing came back to send, Send is held */
  sendable?: boolean;
}

/** Where a capture may go, as main lists it (src/main/aim/targets.ts `TargetList`). */
export interface TargetList {
  targets: ProposedTarget[];
  threads: AimThread[];
  computers: Record<string, string>;
  environments: MirrorEnvironment[];
}

export type SendAnswer = { ok: true; capture: Capture } | { ok: false; why: string };

/** What the page asks of main (src/preload/aim.ts). */
export interface AimBridge {
  state(): Promise<SheetState | null>;
  targets(): Promise<TargetList | null>;
  send(req: { notes: Record<number, string>; note?: string; target?: AimTarget }): Promise<SendAnswer>;
  sent(id: string, place: Sent, target: AimTarget): void;
  failed(id: string, why: string): void;
  cancel(): void;
  size(height: number): void;
  pane(why: string): void;
  onState(fn: (state: SheetState) => void): () => void;
  onShown(fn: () => void): () => void;
  onHidden(fn: () => void): () => void;
  /** the room from the sheet's top to its display's bottom */
  onRoom?(fn: (px: number) => void): () => void;
}

/** The search field and the list's frame over its rows: what the list takes besides its rows. */
const LIST_FRAME = 52;

const IDLE: SheetState = { phase: "idle", aim: 0, marks: [] };
/** The most rows a search shows: the list scrolls past eight. */
const FOUND_MAX = 30;

/** His notes after a mark was removed: each follows its mark to its new number, and the removed mark's go. */
export function movedNotes(notes: Readonly<Record<number, string>>, marks: readonly { n: number }[], moved: readonly [number, number][]): Record<number, string> {
  const from = new Map(moved.map(([old, now]) => [now, old]));
  const out: Record<number, string> = {};
  for (const m of marks) {
    const text = notes[from.get(m.n) ?? m.n];
    if (text) out[m.n] = text;
  }
  return out;
}

/** The threads his words find: masters first, then the rest, each newest first. */
export function found(threads: readonly AimThread[], query: string): ProposedTarget[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits = threads.filter((t) => t.title.toLowerCase().includes(q));
  return [...hits.filter((t) => t.master), ...hits.filter((t) => !t.master)]
    .slice(0, FOUND_MAX)
    .map((t) => ({ kind: "thread", environmentId: t.environmentId, sessionId: t.sessionId, title: t.title, ...(t.type ? { type: t.type } : {}), ...(t.status ? { status: t.status } : {}) }));
}

const rowId = (t: AimTarget): string => (t.kind === "thread" ? `aim-to-${t.environmentId}-${t.sessionId}` : t.kind === "new-thread" ? `aim-to-new-${t.workspaceId}` : "aim-to-chat");

/**
 * The marks sheet's page (docs/agents/capture.md "The sheet"). Main pushes
 * each mark as it lands; this page holds his words for each and where the
 * capture goes. Return sends: main hides the window at once and hands back
 * the draft, and the upload and the message go on from here behind it. A
 * send that fails comes back with its reason and his words in place.
 * Nothing here sends by itself: `send` runs from his Return or the Send
 * press alone.
 */
export function AimPage({ bridge, links }: { bridge: AimBridge; links: SendDeps & { busy(on: boolean): void; idle(): void } }) {
  const [state, setState] = useState<SheetState>(IDLE);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [windowNote, setWindowNote] = useState("");
  const [list, setList] = useState<TargetList | null>(null);
  const [picked, setPicked] = useState<AimTarget | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const fields = useRef(new Map<number, HTMLTextAreaElement>());
  const seen = useRef({ aim: -1, marks: 0, phase: "idle" });
  const sending = useRef(false);
  const [room, setRoom] = useState<number | null>(null);
  /** the sheet's height with the list closed */
  const [closed, setClosed] = useState(0);

  const refreshTargets = useCallback(() => {
    void bridge.targets().then((next) => {
      if (next) setList(next);
    });
  }, [bridge]);

  const apply = useCallback(
    (next: SheetState) => {
      const was = seen.current;
      const fresh = next.aim !== was.aim;
      setState(next);
      if (fresh) {
        setPicked(null);
        setListOpen(false);
        setQuery("");
        setWindowNote(next.window?.note ?? "");
      }
      // A draft back from a failed send carries his words; a live aim's are here already.
      const kept: Record<number, string> = {};
      for (const m of next.marks) if (m.note) kept[m.n] = m.note;
      const moved = next.moved;
      if (fresh || Object.keys(kept).length) setNotes(kept);
      else if (moved) setNotes((now) => movedNotes(now, next.marks, moved));
      if (next.phase !== "idle" && (fresh || next.marks.length !== was.marks || next.phase !== was.phase)) refreshTargets();
      seen.current = { aim: next.aim, marks: next.marks.length, phase: next.phase };
    },
    [refreshTargets],
  );

  useEffect(() => {
    void bridge.state().then((s) => {
      if (s) apply(s);
    });
    const offState = bridge.onState(apply);
    const offShown = bridge.onShown(() => fields.current.get(Math.max(0, ...fields.current.keys()))?.focus());
    const offHidden = bridge.onHidden(() => links.idle());
    const offRoom = bridge.onRoom?.(setRoom);
    return () => {
      offState();
      offShown();
      offHidden();
      offRoom?.();
    };
  }, [bridge, apply, links]);

  // The window is as tall as the page: main sets its height, with no motion.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const report = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (!el.querySelector("[data-aim-list]")) setClosed(height);
      bridge.size(height);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bridge]);

  // A new mark takes the caret: his words go to the thing he just pointed at.
  const newest = state.marks.length ? Math.max(...state.marks.map((m) => m.n)) : 0;
  useLayoutEffect(() => {
    if (!listOpen) fields.current.get(newest)?.focus();
  }, [newest, state.aim, listOpen]);

  const target: ProposedTarget | null = picked ?? list?.targets[0] ?? null;
  const searching = query.trim().length > 0;
  const shown: ProposedTarget[] = searching ? found(list?.threads ?? [], query) : (list?.targets ?? []);
  const rows: ListRow[] = shown.map((t) => ({ target: t, id: rowId(t) }));
  const firstRecent = shown.findIndex((t) => t.why === "recent");

  const sendNow = async (chosen: AimTarget) => {
    const answer = await bridge.send({ notes, note: windowNote, target: chosen });
    // No draft came back: the aim ended in main (Esc, a refused app, no picture) and the sheet is gone with it.
    if (!answer.ok) return;
    try {
      bridge.sent(answer.capture.id, await deliver(answer.capture, links), chosen);
    } catch (error) {
      bridge.failed(answer.capture.id, failureOf(error));
    }
  };

  const send = () => {
    if (!target || sending.current || state.sendable === false) return;
    sending.current = true;
    links.busy(true);
    const { why: _why, ...chosen } = target;
    // a promise's finally, not a try's: the React Compiler takes no try without a catch
    return sendNow(chosen as AimTarget).finally(() => {
      sending.current = false;
      links.busy(false);
    });
  };

  const openList = (open: boolean) => {
    setListOpen(open);
    setQuery("");
    setActive(0);
    if (open) requestAnimationFrame(() => search.current?.focus());
  };

  const pick = (next: AimTarget) => {
    setPicked(next);
    openList(false);
  };

  const onNoteKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const row = rows[Math.min(active, rows.length - 1)];
      if (row) pick(row.target);
    } else if (e.key === "Escape") {
      e.preventDefault();
      openList(false);
    }
  };

  // Escape anywhere on the sheet: the list closes first (the search field's own), then the aim.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      if (listOpen) {
        setListOpen(false);
        setQuery("");
        setActive(0);
      } else bridge.cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listOpen, bridge]);

  const computer = target && target.kind !== "new-chat" ? list?.computers[target.environmentId] : list?.computers[HERE];

  return (
    <div ref={root}>
      {state.phase === "idle" ? null : (
        <SheetView
          phase={state.phase === "sending" ? "ready" : state.phase}
          marks={state.marks}
          notes={notes}
          window={state.window}
          windowNote={windowNote}
          target={target}
          error={state.phase === "failed" && state.why ? failWords(state.why, computer) : null}
          refused={state.why}
          picture={state.picture}
          skipped={state.skipped}
          sendable={state.sendable}
          listMax={room === null ? undefined : room - closed - LIST_FRAME}
          listOpen={listOpen}
          rows={rows}
          leads={searching || firstRecent < 0 ? undefined : firstRecent}
          query={query}
          active={Math.min(active, Math.max(0, rows.length - 1))}
          search={search}
          fields={(n, el) => {
            if (el) fields.current.set(n, el);
            else fields.current.delete(n);
          }}
          onNote={(n, text) => (n === 0 ? setWindowNote(text) : setNotes((now) => ({ ...now, [n]: text })))}
          onNoteKey={onNoteKey}
          onSend={() => void send()}
          onCancel={() => bridge.cancel()}
          onList={openList}
          onQuery={(q) => {
            setQuery(q);
            setActive(0);
          }}
          onSearchKey={onSearchKey}
          onActive={setActive}
          onPick={pick}
          onPane={() => bridge.pane(state.why ?? "")}
        />
      )}
    </div>
  );
}
