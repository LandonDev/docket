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
  useReactFlow,
  useViewport,
  type EdgeProps,
  type InternalNode,
  type NodeProps,
} from "@xyflow/react";
import Cursor01Icon from "@hugeicons/core-free-icons/Cursor01Icon";
import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import type { Board as BoardData, BoardOp } from "@shared/board";
import type { BoardAnswer } from "@shared/contract-board";
import type { ServerPush } from "@shared/contract";
import type { SessionMeta } from "@shared/events";
import { HarnessIcon } from "../../../../chrome/HarnessIcon";
import { Minus, Plus, Square, StickyNote, Undo2, X } from "../../../../chrome/icons";
import { wrap } from "../../../../chrome/iconWrap";
import { IconButton } from "../../../../chrome/TitleBar";
import { Region } from "../../../../components/bones";
import { Tip } from "../../../../components/tip";
import { Button } from "../../../../components/ui/button";
import { loadToast } from "../../../../components/ui/toaster";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { cn } from "../../../../lib/cn";
import { registry } from "../../../../lib/connection";
import { asHarness, useSessionMetas } from "../../../../lib/tcserver/store";
import { modelVendor } from "../../../../lib/threads/agents";
import { workErrorWords } from "../../../../lib/workErrorWords";
import { BoardBones } from "./BoardBones";
import { arrowPath, toEdges, toNodes, type ArrowEdge, type BoardNode, type BoxNode, type NoteNode, type Rect } from "./model";

/**
 * A board (docs/agents/resources.md "Boards"): boxes, arrows and notes on a free canvas that he and a thread both
 * edit. Every change goes to the host as ops and the board comes back whole; a thread's change arrives as a push, and
 * what it touched carries the thread's name for a few seconds. Every word is drawn as React text, never as markup.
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
  working: Record<string, string>;
  from: string | null;
  metaOf: (id: string) => SessionMeta | undefined;
};
const BoardActs = createContext<Acts | null>(null);
const useActs = (): Acts => useContext(BoardActs)!;

export function Board({ environmentId, id, title, onClose }: { environmentId: string; id: string; title: string; onClose: () => void }) {
  return (
    <ReactFlowProvider>
      <Canvas environmentId={environmentId} id={id} title={title} onClose={onClose} />
    </ReactFlowProvider>
  );
}

function Canvas({ environmentId, id, title, onClose }: { environmentId: string; id: string; title: string; onClose: () => void }) {
  const link = registry.linkOf(environmentId);
  const flow = useReactFlow<BoardNode, ArrowEdge>();
  const metas = useSessionMetas();
  const [board, setBoard] = useState<BoardData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [from, setFrom] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [working, setWorking] = useState<Record<string, string>>({});
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ArrowEdge>([]);
  const rev = useRef(-1);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const take = (answer: BoardAnswer): BoardAnswer => {
    if (answer.board.rev >= rev.current) {
      rev.current = answer.board.rev;
      setBoard(answer.board);
      setNodes((prev) => toNodes(answer.board, prev));
      setEdges((prev) => toEdges(answer.board, prev));
    }
    if (answer.refused.length) void loadToast().then((toast) => toast(answer.refused.join(" ")));
    return answer;
  };
  const load = () =>
    link.request<BoardAnswer>("resources.board.open", { id }, { retry: false }).then(
      (answer) => {
        setError(null);
        take(answer);
      },
      (err: unknown) => (rev.current < 0 ? setError(err) : said(err)),
    );
  const said = (err: unknown): null => {
    void loadToast().then((toast) => toast.error(workErrorWords(err) || "The board did not change"));
    return null;
  };
  // A refused edit leaves what he dragged where he left it: the board as the host holds it puts it back.
  const edit = (ops: BoardOp[]) =>
    link.request<BoardAnswer>("resources.board.edit", { id, ops }, { retry: false }).then(take, (err: unknown) => (void load(), said(err)));
  const undo = () => void link.request<BoardAnswer>("resources.board.undo", { id }, { retry: false }).then(take, said);

  const opened = useEffectEvent(() => void load());
  const pushed = useEffectEvent((push: ServerPush) => {
    if (push.push !== "board-changed" || push.id !== id) return;
    if (push.by && push.changed.length) {
      const { by, changed } = push;
      setWorking((w) => ({ ...w, ...Object.fromEntries(changed.map((each) => [each, by])) }));
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setWorking((w) => Object.fromEntries(Object.entries(w).filter(([each, who]) => !(changed.includes(each) && who === by))));
      }, WORKING_MS);
      timers.current.add(timer);
    }
    if (push.rev > rev.current) void load();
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

  const acts: Acts = { editing, setEditing, edit, working, from, metaOf: (thread) => metas.find((m) => m.id === thread) };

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
    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.shiftKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    } else if (event.key === "Escape" && (tool !== "select" || from)) {
      event.preventDefault();
      pick("select");
    } else if (!mod && !event.altKey) {
      const hit = TOOLS.find((t) => t.key === event.key.toUpperCase());
      if (hit) pick(hit.tool);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="@container/board flex h-12 shrink-0 items-center gap-2 border-b border-border ps-5 pe-2 @max-[640px]/board:ps-3">
        <h1 className="min-w-0 flex-1 truncate text-[13px] font-medium">{board?.title ?? title}</h1>
        <ToggleGroup value={[tool]} onValueChange={(next: unknown[]) => next[0] && pick(next[0] as Tool)} aria-label="Tool" size="sm" disabled={!board}>
          {TOOLS.map(({ tool: each, label, key, Icon }) => (
            <Tip key={each} label={label} shortcut={key}>
              <ToggleGroupItem value={each} aria-label={label}>
                <Icon aria-hidden />
              </ToggleGroupItem>
            </Tip>
          ))}
        </ToggleGroup>
        <Zoom />
        <Tip label="Undo your last change" shortcut="⌘Z">
          <Button variant="ghost" size="icon-sm" aria-label="Undo" className="text-muted-foreground" disabled={!board} onClick={undo}>
            <Undo2 aria-hidden />
          </Button>
        </Tip>
        <IconButton label="Close board" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <BoardActs.Provider value={acts}>
        <div className="relative min-h-0 flex-1">
          {error ? (
            <div className="flex size-full flex-col items-center justify-center gap-3">
              <p className="text-[13px] text-muted-foreground">{workErrorWords(error) || "The board did not open."}</p>
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Try again
              </Button>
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
                zoomOnDoubleClick={false}
                deleteKeyCode={editing ? null : ["Backspace", "Delete"]}
                fitView
                fitViewOptions={FIT}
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
                onNodeDoubleClick={(_, node) => setEditing(node.id)}
                onEdgeDoubleClick={(_, edge) => setEditing(edge.id)}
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
              </ReactFlow>
            </Region>
          )}
        </div>
      </BoardActs.Provider>
    </div>
  );
}

/** xyflow reads a number here as pixels. A wide board on a narrow window opens readable, its middle in view. */
const FIT = { padding: 48, minZoom: 0.6, maxZoom: 1 };
const FLOW_STYLE = {
  "--xy-background-color": "transparent",
  "--xy-selection-background-color": "color-mix(in oklab, var(--ring) 8%, transparent)",
  "--xy-selection-border": "1px solid var(--ring)",
  "--xy-resize-background-color": "var(--background)",
} as CSSProperties;

function Zoom() {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="flex items-center @max-[640px]/board:hidden">
      <Tip label="Zoom out">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" className="text-muted-foreground" onClick={() => void flow.zoomOut({ duration: 150 })}>
          <Minus aria-hidden />
        </Button>
      </Tip>
      <Tip label="Fit the board">
        <button type="button" className="h-7 w-11 rounded-md text-center text-xs text-muted-foreground tabular-nums hover:bg-accent hover:text-accent-foreground" onClick={() => void flow.fitView({ ...FIT, duration: 150 })}>
          {Math.round(zoom * 100)}%
        </button>
      </Tip>
      <Tip label="Zoom in">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" className="text-muted-foreground" onClick={() => void flow.zoomIn({ duration: 150 })}>
          <Plus aria-hidden />
        </Button>
      </Tip>
    </div>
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

/** Whose change this was, over the item for a few seconds after a thread made it. */
function Working({ by }: { by: string }) {
  const meta = useActs().metaOf(by);
  const harness = meta ? (modelVendor(meta.provider, meta.model) ?? asHarness(meta.provider)) : null;
  return (
    <span className="pointer-events-none absolute -top-7 -left-1 flex max-w-60 items-center gap-1.5 rounded-sm bg-background px-1 text-xs whitespace-nowrap text-muted-foreground">
      {harness && <HarnessIcon harness={harness} className="size-3 shrink-0" />}
      <span className="truncate">{meta?.title || "A thread"}</span>
    </span>
  );
}

function BoxCard({ id, data, selected }: NodeProps<BoxNode>) {
  const acts = useActs();
  const box = data.item;
  const editing = acts.editing === id;
  return (
    <div className={cn("relative flex size-full flex-col justify-center rounded-md border bg-card px-3 text-card-foreground shadow-xs", selected || acts.from === id ? "border-ring" : "border-border")}>
      <NodeResizer
        isVisible={!!selected && !editing}
        minWidth={80}
        minHeight={40}
        color="var(--ring)"
        handleClassName="size-2! rounded-[2px]!"
        onResizeEnd={(_, p) => void acts.edit([{ op: "move", id, x: Math.round(p.x), y: Math.round(p.y) }, { op: "size", id, w: Math.round(p.width), h: Math.round(p.height) }])}
      />
      <Ends />
      {acts.working[id] && <Working by={acts.working[id]} />}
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
          <span className={cn("truncate text-[13px] font-medium", !box.name && "text-muted-foreground")}>{box.name || "Untitled"}</span>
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
  const author = note.by ? acts.metaOf(note.by)?.title || "A thread" : "You";
  return (
    <div className={cn("relative flex min-h-16 w-full flex-col gap-1.5 rounded-md border bg-muted px-3 py-2.5", selected || acts.from === id ? "border-ring" : "border-transparent")}>
      <NodeResizer isVisible={!!selected && !editing} minWidth={120} minHeight={40} color="var(--ring)" handleClassName="size-2! rounded-[2px]!" onResizeEnd={(_, p) => void acts.edit([{ op: "move", id, x: Math.round(p.x), y: Math.round(p.y) }, { op: "size", id, w: Math.round(p.width) }])} />
      <Ends />
      {acts.working[id] && <Working by={acts.working[id]} />}
      {editing ? (
        <Editor id={id} fields={[{ key: "text", value: note.text, placeholder: "Write a note", long: true }]} />
      ) : (
        <p className={cn("text-[13px] break-words whitespace-pre-wrap", !note.text && "text-muted-foreground")}>{note.text || "Empty note"}</p>
      )}
      <span className="truncate text-xs text-muted-foreground">{author}</span>
    </div>
  );
}

function ArrowLine({ id, source, target, data, selected }: EdgeProps<ArrowEdge>) {
  const acts = useActs();
  const a = useInternalNode<BoardNode>(source);
  const b = useInternalNode<BoardNode>(target);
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
      {(arrow.label || editing || acts.working[id]) && (
        <EdgeLabelRenderer>
          <div className="nodrag nopan absolute" style={{ transform: `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)`, pointerEvents: "all" }}>
            {acts.working[id] && <Working by={acts.working[id]} />}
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
    } else if (event.key === "Enter" && (!long || event.metaKey || event.ctrlKey)) {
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

const NODE_TYPES = { box: BoxCard, note: NoteCard };
const EDGE_TYPES = { arrow: ArrowLine };

