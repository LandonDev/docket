import "@xyflow/react/dist/base.css";
import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  Background,
  BackgroundVariant,
  EdgeLabelRenderer,
  Handle,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useInternalNode,
  useNodesState,
  useOptionsStore,
  useReactFlow,
  useViewport,
  ViewportPortal,
  type EdgeProps,
  type InternalNode,
  type NodeProps,
} from "@xyflow/react";
import Cursor01Icon from "@hugeicons/core-free-icons/Cursor01Icon";
import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import type { Board as BoardData, BoardOp } from "@shared/board";
import type { BoardAnswer, BoardVersion } from "@shared/contract-board";
import type { ServerPush } from "@shared/contract";
import type { SessionMeta } from "@shared/events";
import { clockWords } from "@shared/etaWords";
import { Modal, ModalBody } from "../../../../chrome/Modal";
import { Minus, Plus, Square, StickyNote } from "../../../../chrome/icons";
import { wrap } from "../../../../chrome/iconWrap";
import { Region } from "../../../../components/bones";
import { Tip } from "../../../../components/tip";
import { Avatar } from "../../../../components/ui/avatar";
import { BusyLabel, Button } from "../../../../components/ui/button";
import { loadToast } from "../../../../components/ui/toaster";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { cn } from "../../../../lib/cn";
import { registry } from "../../../../lib/connection";
import { DUR } from "../../../../lib/ease";
import { modOrCtrl } from "../../../../lib/keys";
import { useSessionMetas } from "../../../../lib/tcserver/store";
import { workErrorWords } from "../../../../lib/workErrorWords";
import { FailedHost, OpenFailed } from "../../../../work/canvas/FetchState";
import { BoardBones, bodyClass } from "./BoardBones";
import { BoardHeader, type ChatFold } from "./Header";
import { ThreadMark } from "./marks";
import { arrowPath, exit, fitOf, latestReads, recentThreads, SOMEONE, toEdges, toNodes, type ArrowEdge, type BoardNode, type BoxNode, type NoteNode, type Rect } from "./model";
import type { BoardLayout, OpenBoard } from "./store";

/**
 * A board (docs/agents/resources.md "Boards"): boxes, arrows and notes on a free canvas that he and a thread both
 * edit. Every change goes to the host as ops and the board comes back whole; a thread's change arrives as a push, and
 * what it touched carries the thread's mark and name for a few seconds. Every word is drawn as React text, never as
 * markup.
 */

const Pointer = wrap(Cursor01Icon, "Pointer");
const Arrow = wrap(ArrowUpRight01Icon, "Arrow");

type Tool = "select" | "box" | "arrow" | "note";
const TOOLS: { tool: Tool; label: string; key: string; Icon: typeof Square }[] = [
  { tool: "select", label: "Select", key: "V", Icon: Pointer },
  { tool: "box", label: "Box", key: "B", Icon: Square },
  { tool: "arrow", label: "Arrow", key: "A", Icon: Arrow },
  { tool: "note", label: "Note", key: "N", Icon: StickyNote },
];
const BOX = { w: 160, h: 48 };
/** How long a thread's name stays on what it changed. */
const WORKING_MS = 6000;

type Acts = {
  editing: string | null;
  setEditing: (id: string | null) => void;
  edit: (ops: BoardOp[]) => Promise<BoardAnswer | null>;
  /** Item id → the thread at work on it. A Map: an id is never read off an object's prototype. */
  working: ReadonlyMap<string, string>;
  from: string | null;
  readOnly: boolean;
  metaOf: (id: string) => SessionMeta | undefined;
};
const BoardActs = createContext<Acts | null>(null);
const useActs = (): Acts => useContext(BoardActs)!;

type Props = { board: OpenBoard; layout: BoardLayout; narrow: boolean; chat: ChatFold | null; onClose: () => void };

export function Board(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function Canvas({ board: open, layout, narrow, chat, onClose }: Props) {
  const { environmentId, id } = open;
  const link = registry.linkOf(environmentId);
  const flow = useReactFlow<BoardNode, ArrowEdge>();
  const metas = useSessionMetas();
  const [board, setBoard] = useState<BoardData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [readOnly, setReadOnly] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [from, setFrom] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [working, setWorking] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [versions, setVersions] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ArrowEdge>([]);
  const rev = useRef(-1);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const take = (answer: BoardAnswer): BoardAnswer => {
    if (answer.board.rev >= rev.current) {
      rev.current = answer.board.rev;
      setBoard(answer.board);
      setReadOnly(answer.readOnly || null);
      setNodes((prev) => toNodes(answer.board, prev));
      setEdges((prev) => toEdges(answer.board, prev));
    }
    if (answer.refused.length) void loadToast().then((toast) => toast(answer.refused.join(" ")));
    return answer;
  };
  const said = (err: unknown): null => {
    void loadToast().then((toast) => toast.error(workErrorWords(err) || "The board did not change"));
    return null;
  };
  const read = useEffectEvent(() =>
    registry
      .linkOf(environmentId)
      .request<BoardAnswer>("resources.board.open", { id }, { retry: false })
      .then(
        (answer) => {
          setError(null);
          take(answer);
          return rev.current;
        },
        (err: unknown) => {
          if (rev.current < 0) setError(err);
          else said(err);
          return null;
        },
      ),
  );
  // One read out at a time, however many pushes come while it is out (model.ts `latestReads`).
  const [load] = useState(() => latestReads(() => read()));
  const reload = () => load(-Infinity);
  // A refused edit leaves what he dragged where he left it: the board as the host holds it puts it back.
  const edit = (ops: BoardOp[]) =>
    readOnly ? Promise.resolve(null) : link.request<BoardAnswer>("resources.board.edit", { id, ops }, { retry: false }).then(take, (err: unknown) => (void reload(), said(err)));
  const undo = () => void (readOnly || link.request<BoardAnswer>("resources.board.undo", { id }, { retry: false }).then(take, said));

  const opened = useEffectEvent(() => void reload());
  const pushed = useEffectEvent((push: ServerPush) => {
    if (push.push !== "board-changed" || push.id !== id) return;
    if (push.by && push.changed.length) {
      const { by, changed } = push;
      setWorking((w) => new Map([...w, ...changed.map((each): [string, string] => [each, by])]));
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setWorking((w) => new Map([...w].filter(([each, who]) => !(changed.includes(each) && who === by))));
      }, WORKING_MS);
      timers.current.add(timer);
    }
    if (push.rev > rev.current) void load(push.rev);
  });
  useEffect(() => {
    opened();
    const off = registry.linkOf(environmentId).onPush((push) => pushed(push));
    const pending = timers.current;
    return () => {
      off();
      pending.forEach(clearTimeout);
    };
  }, [environmentId, id]);

  // The pane changed shape (beside its thread, alone, narrow): the board fits it again.
  const refit = useEffectEvent(() => {
    if (rev.current >= 0) void flow.fitView({ ...fitOf(narrow), duration: DUR.base * 1000 });
  });
  useEffect(() => {
    if (layout !== "over") refit();
  }, [layout, narrow]);

  const acts: Acts = { editing, setEditing, edit, working, from, readOnly: !!readOnly, metaOf: (thread) => metas.find((m) => m.id === thread) };

  const place = (x: number, y: number) => {
    const at = flow.screenToFlowPosition({ x, y });
    const op: BoardOp =
      tool === "box"
        ? { op: "add", x: Math.round(at.x - BOX.w / 2), y: Math.round(at.y - BOX.h / 2), w: BOX.w, h: BOX.h, name: "" }
        : { op: "note", x: Math.round(at.x - 24), y: Math.round(at.y - 20), text: "" };
    setTool("select");
    void edit([op]).then((answer) => answer?.ids[0] && setEditing(answer.ids[0]));
  };
  const pick = (next: Tool) => {
    setTool(next);
    setFrom(null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, [contenteditable=true]")) return;
    const mod = modOrCtrl(event);
    if (mod && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (event.key === "Escape" && (tool !== "select" || from)) {
      event.preventDefault();
      pick("select");
    } else if (!mod && !event.altKey && !readOnly) {
      const hit = TOOLS.find((t) => t.key === event.key.toUpperCase());
      if (hit) pick(hit.tool);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <BoardHeader board={open} acts={{ undo, versions: () => setVersions(true), readOnly: !!readOnly }} chat={chat} onClose={onClose} />
      <div className={bodyClass(layout)}>
        <div className="@container/bar flex h-8 shrink-0 items-center gap-2 border-b border-border ps-3 pe-2">
          <ToggleGroup value={[tool]} onValueChange={(next: unknown[]) => next[0] && pick(next[0] as Tool)} aria-label="Tool" size="sm" disabled={!board || !!readOnly}>
            {TOOLS.map(({ tool: each, label, key, Icon }) => (
              <Tip key={each} label={label} shortcut={key}>
                <ToggleGroupItem value={each} aria-label={label}>
                  <Icon aria-hidden />
                  <span className="@max-[560px]/bar:hidden">{label}</span>
                </ToggleGroupItem>
              </Tip>
            ))}
          </ToggleGroup>
          <div className="ms-auto flex shrink-0 items-center gap-3">
            {board && <OnBoard board={board} working={working} metaOf={acts.metaOf} />}
            <Zoom narrow={narrow} />
          </div>
        </div>
        {readOnly && <p className="shrink-0 border-b border-border px-3 py-1.5 text-xs leading-4 text-muted-foreground">{readOnly}</p>}
        <BoardActs.Provider value={acts}>
          <div className="relative min-h-0 flex-1">
            {error ? (
              <div className="flex size-full flex-col">
                <FailedHost.Provider value={environmentId}>
                  <OpenFailed kind="file" name="this board" why={error instanceof Error ? error.message : String(error)} onRetry={reload} />
                </FailedHost.Provider>
              </div>
            ) : (
              <Region loading={!board} label="Loading board" className="size-full" bones={<BoardBones />}>
                <ReactFlow<BoardNode, ArrowEdge>
                  nodes={nodes}
                  edges={edges}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  nodeTypes={NODE_TYPES}
                  edgeTypes={EDGE_TYPES}
                  nodesConnectable={false}
                  nodesDraggable={!readOnly}
                  zoomOnDoubleClick={false}
                  deleteKeyCode={editing || readOnly ? null : ["Backspace", "Delete"]}
                  fitView
                  fitViewOptions={fitOf(narrow)}
                  minZoom={0.2}
                  maxZoom={2}
                  proOptions={{ hideAttribution: true }}
                  className={cn(tool !== "select" && "[&_.react-flow__pane]:cursor-crosshair")}
                  style={FLOW_STYLE}
                  onPaneClick={(event) => {
                    if (tool === "box" || tool === "note") place(event.clientX, event.clientY);
                    else setFrom(null);
                  }}
                  onNodeClick={(_, node) => {
                    if (tool !== "arrow") return;
                    if (!from) return setFrom(node.id);
                    if (from !== node.id) void edit([{ op: "connect", from, to: node.id }]);
                    pick("select");
                  }}
                  onNodeDoubleClick={(_, node) => !readOnly && setEditing(node.id)}
                  onEdgeDoubleClick={(_, edge) => !readOnly && setEditing(edge.id)}
                  onNodeDragStop={(_, __, dragged) => {
                    const ops = dragged.map((n): BoardOp => ({ op: "move", id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) }));
                    if (ops.length) void edit(ops);
                  }}
                  onBeforeDelete={async ({ nodes: gone, edges: cut }) => {
                    const ids = new Set(gone.map((n) => n.id));
                    // A box's own arrows go with it on the host; only arrows between boxes that stay are named.
                    const ops = [...gone.map((n) => n.id), ...cut.filter((e) => !ids.has(e.source) && !ids.has(e.target)).map((e) => e.id)].map((each): BoardOp => ({ op: "remove", id: each }));
                    if (ops.length) void edit(ops);
                    return false;
                  }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="color-mix(in oklab, var(--muted-foreground) 30%, transparent)" />
                  {tool === "arrow" && from && <PendingArrow from={from} />}
                </ReactFlow>
              </Region>
            )}
          </div>
        </BoardActs.Provider>
      </div>
      {versions && <Versions environmentId={environmentId} id={id} take={take} onClose={() => setVersions(false)} />}
    </div>
  );
}

const FLOW_STYLE = {
  "--xy-background-color": "transparent",
  "--xy-selection-background-color": "color-mix(in oklab, var(--ring) 8%, transparent)",
  "--xy-selection-border": "1px solid var(--ring)",
  "--xy-resize-background-color": "var(--background)",
} as CSSProperties;

/** Who is on the board: him, then the threads at work on it or that touched it within the hour. */
function OnBoard({ board, working, metaOf }: { board: BoardData; working: ReadonlyMap<string, string>; metaOf: (id: string) => SessionMeta | undefined }) {
  const threads = recentThreads(board, working, Date.now()).slice(0, 3);
  return (
    <div className="flex items-center [&>*+*]:-ms-1.5">
      <Tip label="You">
        <span className="inline-flex rounded-full ring-2 ring-background">
          <Avatar name="You" size={20} />
        </span>
      </Tip>
      {threads.map((thread) => {
        const meta = metaOf(thread);
        return (
          <Tip key={thread} label={meta?.title || "A thread"}>
            <span className="inline-flex rounded-full ring-2 ring-background">
              <Avatar name={meta?.title || "A thread"} size={20}>
                {meta ? <ThreadMark provider={meta.provider} model={meta.model ?? ""} /> : null}
              </Avatar>
            </span>
          </Tip>
        );
      })}
    </div>
  );
}

function Zoom({ narrow }: { narrow: boolean }) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="flex items-center">
      <Tip label="Zoom out">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" className="text-muted-foreground" onClick={() => void flow.zoomOut({ duration: DUR.base * 1000 })}>
          <Minus aria-hidden />
        </Button>
      </Tip>
      <Tip label="Fit the board">
        <Button variant="ghost" size="sm" className="w-12 px-0 text-xs text-muted-foreground tabular-nums" onClick={() => void flow.fitView({ ...fitOf(narrow), duration: DUR.base * 1000 })}>
          {Math.round(zoom * 100)}%
        </Button>
      </Tip>
      <Tip label="Zoom in">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" className="text-muted-foreground" onClick={() => void flow.zoomIn({ duration: DUR.base * 1000 })}>
          <Plus aria-hidden />
        </Button>
      </Tip>
    </div>
  );
}

/** While the arrow tool waits for its second end: a dashed line from the chosen box to the pointer. */
function PendingArrow({ from }: { from: string }) {
  const flow = useReactFlow();
  const dom = useOptionsStore((s) => s.domNode);
  const a = useInternalNode<BoardNode>(from);
  const [to, setTo] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!dom) return;
    const move = (event: PointerEvent) => setTo(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    dom.addEventListener("pointermove", move);
    return () => dom.removeEventListener("pointermove", move);
  }, [dom, flow]);
  if (!a || !to) return null;
  const start = exit(rectOf(a), to);
  return (
    <ViewportPortal>
      <svg aria-hidden className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
        <path d={`M ${start.x} ${start.y} L ${to.x} ${to.y}`} fill="none" stroke="var(--muted-foreground)" strokeWidth={1.25} strokeDasharray="5 4" />
      </svg>
    </ViewportPortal>
  );
}

/** Ends an arrow can hang on. They are never seen or dragged: arrows are drawn border to border (ArrowLine). */
const HIDDEN: CSSProperties = { opacity: 0, pointerEvents: "none" };
function Ends() {
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} style={HIDDEN} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} style={HIDDEN} />
    </>
  );
}

/** The thread at work on an item, kept through the mark's fade out: who to draw, and the call that lets it go. */
function useLinger(by: string | undefined): [string | undefined, () => void] {
  const [last, setLast] = useState(by);
  if (by && by !== last) setLast(by);
  return [last, () => !by && setLast(undefined)];
}

function WorkingMark({ by }: { by: string | undefined }) {
  const [who, gone] = useLinger(by);
  return who ? <Working who={who} on={!!by} onGone={gone} /> : null;
}

/**
 * Whose change this was, over the item for a few seconds after a thread made it: the thread's mark and title, faded
 * in and out over 150 ms, opacity alone.
 */
function Working({ who, on, onGone }: { who: string; on: boolean; onGone: () => void }) {
  const meta = useActs().metaOf(who);
  return (
    <span
      data-on={on ? "" : undefined}
      onTransitionEnd={onGone}
      className="pointer-events-none absolute -top-7 -left-1 flex max-w-60 items-center gap-1.5 rounded-sm bg-background px-1 text-xs whitespace-nowrap text-muted-foreground opacity-0 transition-opacity duration-(--dur-base) ease-(--ease-out) data-on:opacity-100 data-on:starting:opacity-0"
    >
      {meta && <ThreadMark provider={meta.provider} model={meta.model ?? ""} />}
      <span className="truncate">{nameOf(who, meta)}</span>
    </span>
  );
}

/** Who wrote an item, in words: "You" for him (""), "Someone" for a writer no window can name ("~"), else the thread's title. */
const nameOf = (by: string, meta: SessionMeta | undefined): string => (by === "" ? "You" : by === SOMEONE ? "Someone" : meta?.title || "A thread");

/** A chosen first end is drawn dashed: it is not a selection, and reads as waiting for its other end. */
const ringOf = (selected: boolean, first: boolean, rest: string) => (first ? "border-dashed border-ring" : selected ? "border-ring" : rest);

function BoxCard({ id, data, selected }: NodeProps<BoxNode>) {
  const acts = useActs();
  const box = data.item;
  const editing = acts.editing === id;
  return (
    <div className={cn("relative flex size-full flex-col justify-center rounded-md border bg-card px-3 text-card-foreground", ringOf(!!selected, acts.from === id, "border-border"))}>
      <NodeResizer
        isVisible={!!selected && !editing && !acts.readOnly}
        minWidth={80}
        minHeight={40}
        color="var(--ring)"
        handleClassName="size-2! rounded-[2px]!"
        onResizeEnd={(_, p) => void acts.edit([{ op: "move", id, x: Math.round(p.x), y: Math.round(p.y) }, { op: "size", id, w: Math.round(p.width), h: Math.round(p.height) }])}
      />
      <Ends />
      <WorkingMark by={acts.working.get(id)} />
      {editing ? (
        <Editor
          id={id}
          fields={[
            { key: "name", value: box.name, placeholder: "Name" },
            { key: "line", value: box.line ?? "", placeholder: "Add a line" },
          ]}
        />
      ) : (
        <>
          <span title={box.name || undefined} className={cn("line-clamp-2 text-[13px] leading-[18px] font-medium break-words", !box.name && "text-muted-foreground")}>
            {box.name || "Untitled"}
          </span>
          {box.line && <span className="truncate text-xs text-muted-foreground">{box.line}</span>}
        </>
      )}
    </div>
  );
}

function NoteCard({ id, data, selected }: NodeProps<NoteNode>) {
  const acts = useActs();
  const note = data.item;
  const editing = acts.editing === id;
  const meta = note.by && note.by !== SOMEONE ? acts.metaOf(note.by) : undefined;
  const at = acts.working.get(id);
  return (
    <div className={cn("relative flex min-h-16 w-full flex-col gap-1.5 rounded-md border bg-muted px-3 py-2.5", ringOf(!!selected, acts.from === id, "border-transparent"))}>
      <NodeResizer isVisible={!!selected && !editing && !acts.readOnly} minWidth={120} minHeight={40} color="var(--ring)" handleClassName="size-2! rounded-[2px]!" onResizeEnd={(_, p) => void acts.edit([{ op: "move", id, x: Math.round(p.x), y: Math.round(p.y) }, { op: "size", id, w: Math.round(p.width) }])} />
      <Ends />
      {/* A thread's own note already says whose it is: no mark over it says it again. */}
      <WorkingMark by={at && at !== note.by ? at : undefined} />
      {editing ? (
        <Editor id={id} fields={[{ key: "text", value: note.text, placeholder: "Write a note", long: true }]} />
      ) : (
        <p className={cn("text-[13px] break-words whitespace-pre-wrap", !note.text && "text-muted-foreground")}>{note.text || "Empty note"}</p>
      )}
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {meta && <ThreadMark provider={meta.provider} model={meta.model ?? ""} />}
        <span className="truncate">{nameOf(note.by, meta)}</span>
      </span>
    </div>
  );
}

function ArrowLine({ id, source, target, data, selected }: EdgeProps<ArrowEdge>) {
  const acts = useActs();
  const a = useInternalNode<BoardNode>(source);
  const b = useInternalNode<BoardNode>(target);
  const [who, gone] = useLinger(acts.working.get(id));
  if (!a || !b || !data) return null;
  const { line, head, mid } = arrowPath(rectOf(a), rectOf(b));
  const arrow = data.item;
  const editing = acts.editing === id;
  const ink = selected ? "var(--foreground)" : "var(--muted-foreground)";
  return (
    <>
      <path d={line} fill="none" stroke="transparent" strokeWidth={16} className="react-flow__edge-interaction" />
      <path d={line} fill="none" stroke={ink} strokeWidth={1.25} strokeDasharray={arrow.dashed ? "5 4" : undefined} />
      <path d={head} fill={ink} />
      {(arrow.label || editing || who) && (
        <EdgeLabelRenderer>
          <div className="nodrag nopan absolute" style={{ transform: `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)`, pointerEvents: "all" }}>
            {who && <Working who={who} on={!!acts.working.get(id)} onGone={gone} />}
            {editing ? (
              <Editor id={id} fields={[{ key: "label", value: arrow.label ?? "", placeholder: "Label" }]} />
            ) : (
              arrow.label && <span className="block max-w-48 truncate rounded-sm bg-background px-1 text-xs text-muted-foreground">{arrow.label}</span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const rectOf = (n: InternalNode<BoardNode>): Rect => ({
  x: n.internals.positionAbsolute.x,
  y: n.internals.positionAbsolute.y,
  w: n.measured.width ?? n.width ?? 0,
  h: n.measured.height ?? n.height ?? 0,
});

type Field = { key: "name" | "line" | "text" | "label"; value: string; placeholder: string; long?: boolean };

/** In-place words: Enter (⌘Enter in a note) or a click away keeps them, Escape puts them back. */
function Editor({ id, fields }: { id: string; fields: Field[] }) {
  const acts = useActs();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.value])));
  const done = useRef(false);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    acts.setEditing(null);
    const changed = fields.filter((f) => values[f.key] !== f.value);
    if (keep && changed.length) void acts.edit([{ op: "rename", id, ...Object.fromEntries(changed.map((f) => [f.key, values[f.key]])) }]);
  };
  const onKeyDown = (event: KeyboardEvent, long?: boolean) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    } else if (event.key === "Enter" && (!long || modOrCtrl(event))) {
      event.preventDefault();
      finish(true);
    }
  };
  const input = "nodrag nopan w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground";
  return (
    <div
      className="flex min-w-0 flex-col"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) finish(true);
      }}
    >
      {fields.map((f, i): ReactNode => {
        const common = {
          "aria-label": f.placeholder,
          placeholder: f.placeholder,
          value: values[f.key],
          autoFocus: i === 0,
          onChange: (event: { target: { value: string } }) => setValues((v) => ({ ...v, [f.key]: event.target.value })),
        };
        if (f.long) return <textarea key={f.key} {...common} rows={3} onKeyDown={(e) => onKeyDown(e, true)} className={cn(input, "resize-none text-[13px]")} />;
        return <input key={f.key} {...common} onKeyDown={(e) => onKeyDown(e)} className={cn(input, f.key === "name" ? "text-[13px] font-medium" : f.key === "label" ? "rounded-sm bg-background px-1 text-xs" : "text-xs text-muted-foreground")} />;
      })}
    </div>
  );
}

/** "Restore an earlier version…": the board as it stood before each thread's save, newest first, each with Restore. */
function Versions({ environmentId, id, take, onClose }: { environmentId: string; id: string; take: (answer: BoardAnswer) => BoardAnswer; onClose: () => void }) {
  const [list, setList] = useState<BoardVersion[] | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    registry
      .linkOf(environmentId)
      .request<{ versions: BoardVersion[] }>("resources.board.versions", { id }, { retry: false })
      .then(
        (answer) => alive && setList(answer.versions),
        (err: unknown) => alive && setWhy(workErrorWords(err) || "The earlier versions did not load."),
      );
    return () => {
      alive = false;
    };
  }, [environmentId, id]);
  const restore = async (n: number) => {
    setBusy(n);
    await registry
      .linkOf(environmentId)
      .request<BoardAnswer>("resources.board.restore", { id, n }, { retry: false })
      .then(
        (answer) => {
          take(answer);
          onClose();
        },
        (err: unknown) => void loadToast().then((toast) => toast.error(workErrorWords(err) || "The board was not restored")),
      );
    setBusy(null);
  };
  const now = Date.now();
  return (
    <Modal title="Restore an earlier version" onClose={onClose} busy={busy !== null}>
      <ModalBody className="gap-1">
        {why ? (
          <p className="text-sm text-muted-foreground">{why}</p>
        ) : (
          <Region loading={!list} label="Loading versions" bones={<VersionRow title="Before a thread's change" when="11:05 AM" />}>
            {list?.length ? (
              list.map((v) => (
                <VersionRow key={v.n} title={`Before ${v.byTitle}'s change`} when={clockWords(v.at, now)}>
                  <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void restore(v.n)}>
                    <BusyLabel busy={busy === v.n} label="Restore" />
                  </Button>
                </VersionRow>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">No thread has changed this board yet.</p>
            )}
          </Region>
        )}
      </ModalBody>
    </Modal>
  );
}

function VersionRow({ title, when, children }: { title: string; when: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm leading-5">{title}</span>
        <span className="text-xs leading-4 text-muted-foreground tabular-nums">{when}</span>
      </div>
      {children}
    </div>
  );
}

const NODE_TYPES = { box: BoxCard, note: NoteCard };
const EDGE_TYPES = { arrow: ArrowLine };
