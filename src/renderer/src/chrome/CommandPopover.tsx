import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { addonTitle } from "@shared/addonNames";
import { SECTION_LABELS } from "../lib/composerTriggers";
import type { ProjectFile } from "../lib/fs";
import type { ServerName } from "../lib/serverNames";
import type { ProjectMeta, SessionMeta, SlashCommand } from "../lib/tcserver/types";
import type { WorkMentionRow } from "../work/canvas/mentions";
import { StatusMark, threadStateOf } from "../components/ui/status";
import { MENU_ROW } from "../components/ui/menu-row";
import { timeAgo } from "../lib/duration";
import { DUR } from "../lib/ease";
import { marksAtRest } from "../lib/threadStripModel";
import { registerToastSeat } from "../lib/toastAnchor";
import { AddonMark, hasOwnMark } from "./AddonMark";
import { FileText, MessageSquare, StickyNote, Terminal } from "./icons";
import { TruncateTip } from "../components/tip";
import { cn } from "../lib/cn";

/** A command as its row names it: an add-on's by its title, the rest as typed. */
const commandName = (c: SlashCommand): string => (c.source === "plugin" || c.source === "mcp" ? addonTitle(c.name) : `/${c.name}`);
/**
 * The `/` list is one grid: the mark's 14px slot, the names' column as wide as the longest name shown (14rem at
 * most), the descriptions' column taking the rest, and the scope's. Each row is a subgrid of it, so every
 * description starts on one edge however short the names are, and none is cut to make room for an empty column.
 */
const COMMAND_GRID = "grid grid-cols-[14px_minmax(0,max-content)_minmax(0,1fr)_auto] gap-x-2";
const COMMAND_NAME = "max-w-56 truncate font-medium";
/**
 * A mention's name and what says more of it (a folder, a project, a detail) share the room before the row's
 * time. The name keeps its whole width while there is room for it; the fact takes what is left, on the row's
 * right side in its own smaller face, and is the one cut. The name cuts only once it alone is wider than the
 * room, the fact gone.
 */
const MENTION_PAIR = "flex min-w-0 flex-1 items-center gap-2";
const MENTION_NAME = "max-w-full shrink-0 truncate";
const MENTION_FACT = "min-w-0 flex-1 truncate text-end text-xs text-muted-foreground";
/**
 * A folder cuts at its start ("…/vm/migrations"): its end is where two files of one name differ, so the highlighted
 * row, and every other, keeps that part. Right to left only for the cut; the path inside reads as written.
 */
const MENTION_FOLDER = "min-w-0 flex-1 truncate text-right text-xs text-muted-foreground";

/**
 * The composer's autocomplete, ported from temp-code's PromptBar: one flat
 * keyboard list rising above the box. `/` rows are the provider's commands
 * sectioned by source; `@` rows are project files, then threads, then notes,
 * and in a thread that may mention Work's things, those grouped by kind (first
 * in a Work thread): mail, tasks, events and the rest, each a chip once picked.
 * It is open while a `/` or `@` is being typed: with nothing to pick it holds
 * one muted row, "No matches", or "Loading…" while the project's files are
 * still on their way, so it never vanishes under the typing. It moves as every popup
 * does, on transitions (POPUP_MOTION): it rises 4px from the box's edge and
 * fades in, and on close keeps its last rows, inert, while it fades back
 * down, so typing past it turns it around from where it is. A row keeps its
 * element as the filter narrows; the frame's height follows the list on
 * the same transition.
 */

/** The popup recipe, risen from the box's edge below it: fade + 4px, `--dur-base` in, `--dur-fast` back a quarter of the way out; opacity alone under reduced motion. */
export const POPUP_MOTION =
  "origin-bottom transition-[opacity,translate,height] duration-(--dur-base) ease-(--ease-out) starting:opacity-0 starting:translate-y-1 data-ending-style:opacity-0 data-ending-style:translate-y-px data-ending-style:duration-(--dur-fast) data-ending-style:ease-(--ease-exit) motion-reduce:transition-opacity";

export type AtMatch =
  | { kind: "file"; file: ProjectFile }
  | { kind: "thread"; session: SessionMeta }
  | { kind: "note"; file: ProjectFile }
  /** One of his servers (lib/servers.ts): picked, it opens beside the thread. */
  | { kind: "server"; server: ServerName }
  /** A Work thing (work/canvas/mentions.ts): its group, glyph and muted facts come with it. */
  | { kind: "work"; row: WorkMentionRow };

export type PopoverMatches =
  | {
      mode: "command";
      rows: SlashCommand[];
      /** The host has not answered with its commands yet. */
      loading?: boolean;
      /** The host's last answer was no list: said, never "No matches". */
      failed?: boolean;
      /** What follows the "/": empty, nothing was typed to match, so an empty list is "No commands". */
      query?: string;
    }
  | {
      mode: "file";
      rows: AtMatch[];
      /** The project's files, or the first Work answer, are still on their way. */
      loading?: boolean;
      /** One line under the rows, or in place of "No matches": Work's answer still coming ("Loading…"), or the kinds it could not search. */
      note?: string;
      /** The note says a read failed (the files, or Work): it takes the red the `/` menu's failed list does. */
      failed?: boolean;
    };

/** A row's group: a Work thing's kind, else its own kind. */
const groupOf = (m: AtMatch): string => (m.kind === "work" ? m.row.group : m.kind);
const GROUP_LABEL: Record<string, string> = { file: "Files", thread: "Threads", note: "Notes", server: "Servers" };

/** A menu's row (MENU_ROW), its 8px radius concentric in the 12px popover's 4px inset. */
const ROW = `${MENU_ROW} flex w-full cursor-default items-center rounded-lg text-left`;
/** A command's row: the same box, laid on the list's grid (COMMAND_GRID). */
const COMMAND_ROW = `${MENU_ROW} col-span-full grid grid-cols-subgrid cursor-default items-center rounded-lg text-left`;
/** A thread row's glyph: its status mark when it has one at rest, else the thread glyph. */
function ThreadGlyph({ status }: { status: SessionMeta["status"] }) {
  const state = threadStateOf(status);
  return marksAtRest(state) ? <StatusMark state={state} word={false} /> : <MessageSquare className="size-3.5 text-muted-foreground" />;
}

/** What sets the list's height: its mode, its one-line rows by kind and key, and its muted row's words. */
function shapeOf(matches: PopoverMatches | null): string {
  if (!matches) return "";
  const head = `${matches.mode}\t${matches.loading ? 1 : 0}\t${matches.mode === "command" ? (matches.failed ? 1 : 0) : (matches.note ?? "")}`;
  const rows =
    matches.mode === "command"
      ? matches.rows.map((c) => `${c.source}:${c.scope}:${c.name}`)
      : matches.rows.map((m) =>
          m.kind === "work" ? `work:${m.row.group}:${m.row.hit.chip.kind}:${JSON.stringify(m.row.hit.chip.ref)}` : m.kind === "thread" ? `thread:${m.session.id}` : m.kind === "server" ? `server:${m.server.id}` : `${m.kind}:${m.file.path}`,
        );
  return `${head}\n${rows.join("\n")}`;
}

export function CommandPopover({
  id,
  matches,
  active,
  projectId,
  projects,
  onActive,
  onAccept,
}: {
  /** The listbox's id; each row's is `${id}-${index}`, which the field names as its active descendant. */
  id?: string;
  matches: PopoverMatches | null;
  active: number;
  /** The composer's own project, so foreign threads show where they live. */
  projectId: string | null;
  projects: readonly ProjectMeta[];
  onActive: (index: number) => void;
  onAccept: (index: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const open = !!matches;
  // The rows on screen: the live ones while open, the last ones while it leaves.
  const [held, setHeld] = useState<PopoverMatches | null>(open ? matches : null);
  if (open && held !== matches) setHeld(matches);
  const ending = !open && !!held;
  const shown = open ? matches : held;
  // Open, the menu is a seat of the toast stack (lib/toastAnchor.ts): a toast rises above its rows, never over them.
  const frameSeat = useCallback(
    (el: HTMLDivElement | null) => {
      frameRef.current = el;
      const off = ending ? undefined : registerToastSeat(el);
      return () => {
        frameRef.current = null;
        off?.();
      };
    },
    [ending],
  );

  // The frame's height is the list's, so a narrowing filter glides it. Read once
  // for each new set of rows: an answer that lands the same rows (one line each)
  // leaves the height as it was, so a key costs one layout read at most.
  const measured = useRef<string | null>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const list = listRef.current;
    if (!frame || !list || !open) {
      measured.current = null;
      return;
    }
    const shape = shapeOf(matches);
    if (shape === measured.current) return;
    measured.current = shape;
    // Unmeasured (a pane not laid out), it keeps its natural height.
    const height = list.offsetHeight;
    frame.style.height = height > 0 ? `${height}px` : "";
  }, [open, matches]);

  // Gone once the fade ends; a pane that never paints it is gone after twice its time.
  useEffect(() => {
    if (!ending) return;
    const timer = setTimeout(() => setHeld(null), DUR.fast * 2000);
    return () => clearTimeout(timer);
  }, [ending]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>("[data-active=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [active, matches]);

  const rowProps = (n: number, box: string = ROW) => ({
    id: id ? `${id}-${n}` : undefined,
    "data-active": n === active,
    role: "option",
    "aria-selected": n === active,
    onMouseEnter: () => onActive(n),
    onMouseDown: (e: React.MouseEvent) => {
      e.preventDefault();
      onAccept(n);
    },
    className: `${box} ${n === active ? "bg-muted" : ""}`,
  });

  if (!shown) return null;
  const rows = shown;
  return (
    <div
      ref={frameSeat}
      data-toast-seat={ending ? undefined : ""}
      data-command-popover
      data-ending-style={ending ? "" : undefined}
      inert={ending}
      aria-hidden={ending || undefined}
      onTransitionEnd={(e) => {
        if (ending && e.target === e.currentTarget && e.propertyName === "opacity") setHeld(null);
      }}
      className={`absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-overlay ring-1 ring-border [--scrollbar-inset:var(--radius-xl)] ${POPUP_MOTION} ${ending ? "pointer-events-none" : ""}`}
    >
      <div
        ref={listRef}
        id={id}
        role="listbox"
        aria-label={rows.mode === "command" ? "Skills and commands" : "Mentions"}
        className={cn("max-h-72 overflow-x-hidden overflow-y-auto overscroll-none rounded-xl p-1 [--scrollbar-inset:var(--radius-xl)]", rows.mode === "command" && rows.rows.length > 0 && COMMAND_GRID)}
      >
        {rows.rows.length === 0 ? (
          // A picker's no match is one muted row (DESIGN.md "Loading and empty states").
          <div
            data-command-empty
            role="option"
            aria-selected={false}
            aria-disabled
            className={`${ROW} ${!rows.loading && rows.failed && (rows.mode === "command" || rows.note) ? "text-destructive" : "text-muted-foreground"}`}
          >
            {rows.loading ? "Loading…" : rows.mode === "command" && rows.failed ? "Couldn't load commands" : rows.mode === "command" && rows.query === "" ? "No commands" : (rows.mode === "file" && rows.note) || "No matches"}
          </div>
        ) : rows.mode === "command"
          ? rows.rows.map((c, n) => (
              <Fragment key={`${c.scope}:${c.name}`}>
                {SECTION_LABELS[c.source] !==
                SECTION_LABELS[rows.rows[n - 1]?.source as SlashCommand["source"]] ? (
                  <p className="col-span-full px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground first:pt-1">
                    {SECTION_LABELS[c.source]}
                  </p>
                ) : null}
                <div {...rowProps(n, COMMAND_ROW)}>
                  {/* A plain command keeps the 14px slot empty, so every name starts on one edge. */}
                  {hasOwnMark(c) ? <AddonMark command={c} size={14} /> : <span data-mark-slot aria-hidden className="size-3.5 shrink-0" />}
                  {/* Grounded: the name in a column of its own, the same on every row, so each description starts on one
                      edge under the last (a smaller face never trails a name wherever it ends). A name or a description
                      too long for its column cuts, whole on hover. */}
                  <TruncateTip text={commandName(c)}>
                    <span data-command-name className={COMMAND_NAME}>
                      {commandName(c)}
                    </span>
                  </TruncateTip>
                  {c.description ? (
                    <TruncateTip text={c.description}>
                      <span data-command-description className="min-w-0 truncate text-xs text-muted-foreground">
                        {c.description}
                      </span>
                    </TruncateTip>
                  ) : null}
                  <span className="col-start-4 text-xs text-muted-foreground">
                    {c.scope === "project" ? "project" : ""}
                  </span>
                </div>
              </Fragment>
            ))
          : rows.rows.map((m, n) => {
              // Grouped render over one flat keyboard list: a quiet
              // label where one group ends and the next begins. Files
              // that lead the list need none.
              const group = groupOf(m);
              const prev = rows.rows[n - 1];
              const mixed = rows.rows.some((x) => groupOf(x) !== group);
              const label =
                mixed && (!prev || groupOf(prev) !== group) && !(n === 0 && m.kind === "file") ? (
                  <div className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                    {m.kind === "work" ? m.row.group : GROUP_LABEL[m.kind]}
                  </div>
                ) : null;
              if (m.kind === "work") {
                const { hit, Glyph, when } = m.row;
                return (
                  <div key={`${hit.chip.kind}:${JSON.stringify(hit.chip.ref)}`}>
                    {label}
                    <div {...rowProps(n)} data-mention={hit.chip.kind}>
                      <Glyph className="size-3.5 shrink-0 text-muted-foreground" />
                      {/* Cut, the name and its detail read whole on hover, as one line. */}
                      <TruncateTip text={hit.detail ? `${hit.chip.label}, ${hit.detail}` : hit.chip.label}>
                        <span className={MENTION_PAIR}>
                          <span className={MENTION_NAME}>{hit.chip.label}</span>
                          {hit.detail ? <span className={MENTION_FACT}>{hit.detail}</span> : null}
                        </span>
                      </TruncateTip>
                      {when ? <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">{when}</span> : null}
                    </div>
                  </div>
                );
              }
              if (m.kind === "file" || m.kind === "note") {
                const p = m.file.relative;
                const base = m.kind === "note" ? m.file.name : p.split("/").pop();
                const dir =
                  m.kind === "file" && p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
                const Icon = m.kind === "note" ? StickyNote : FileText;
                return (
                  <div key={m.file.path}>
                    {label}
                    <div {...rowProps(n)}>
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      {/* Cut, the whole path reads on hover. */}
                      <TruncateTip text={m.kind === "file" ? p : (base ?? "")}>
                        <span className={MENTION_PAIR}>
                          <span data-mention-name className={MENTION_NAME}>{base}</span>
                          {/* The folder gives way first; the name is cut, with its ellipsis, only once the folder is gone. */}
                          {dir ? (
                            <span data-mention-fact dir="rtl" className={MENTION_FOLDER}>
                              <bdi dir="ltr">{dir}</bdi>
                            </span>
                          ) : null}
                        </span>
                      </TruncateTip>
                    </div>
                  </div>
                );
              }
              if (m.kind === "server")
                return (
                  <div key={m.server.id}>
                    {label}
                    <div {...rowProps(n)} data-mention="server">
                      <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                      <TruncateTip text={`${m.server.name}, ${m.server.login}`}>
                        <span className={MENTION_PAIR}>
                          <span className={MENTION_NAME}>{m.server.name}</span>
                          <span className={MENTION_FACT}>{m.server.login}</span>
                        </span>
                      </TruncateTip>
                    </div>
                  </div>
                );
              const t = m.session;
              const foreign = t.projectId !== projectId;
              const projectName = foreign
                ? projects.find((p) => p.id === t.projectId)?.name
                : undefined;
              return (
                <div key={t.id}>
                  {label}
                  <div {...rowProps(n)}>
                    <span className="flex size-3.5 shrink-0 items-center justify-center">
                      <ThreadGlyph status={t.status} />
                    </span>
                    <TruncateTip text={projectName ? `${t.title}, ${projectName}` : t.title}>
                      <span className={MENTION_PAIR}>
                        <span className={MENTION_NAME}>{t.title}</span>
                        {projectName ? <span className={MENTION_FACT}>{projectName}</span> : null}
                      </span>
                    </TruncateTip>
                    <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">
                      {timeAgo(t.updatedAt)}
                    </span>
                  </div>
                </div>
              );
            })}
        {rows.mode === "file" && rows.rows.length > 0 && rows.note ? (
          // What is still coming says so in one muted row under what is here; what could not be searched, in red.
          <div data-command-note role="option" aria-selected={false} aria-disabled className={`${ROW} ${rows.failed ? "text-destructive" : "text-muted-foreground"}`}>
            {rows.note}
          </div>
        ) : null}
      </div>
    </div>
  );
}
