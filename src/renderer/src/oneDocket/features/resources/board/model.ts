import type { Edge, Node } from "@xyflow/react";
import type { Board, BoardArrow, BoardBox, BoardNote } from "@shared/board";

/**
 * The board as xyflow's nodes and edges, and where an arrow meets its ends. Pure, so the tests read it whole.
 * A box and a note are nodes; an arrow is an edge drawn from border to border, whatever side its ends face.
 */

export type BoxNode = Node<{ item: BoardBox }, "box">;
export type NoteNode = Node<{ item: BoardNote }, "note">;
export type BoardNode = BoxNode | NoteNode;
export type ArrowEdge = Edge<{ item: BoardArrow }, "arrow">;

export const NOTE_WIDTH = 220;

/** The board's nodes, keeping what he has selected and where a node he is dragging now stands. */
export function toNodes(board: Board, prev: readonly BoardNode[]): BoardNode[] {
  const was = new Map(prev.map((n) => [n.id, n]));
  const keep = (id: string, x: number, y: number) => {
    const old = was.get(id);
    return { selected: !!old?.selected, position: old?.dragging ? old.position : { x, y }, dragging: old?.dragging };
  };
  return [
    ...board.notes.map((note): NoteNode => ({ id: note.id, type: "note", width: note.w ?? NOTE_WIDTH, data: { item: note }, ...keep(note.id, note.x, note.y) })),
    ...board.boxes.map((box): BoxNode => ({ id: box.id, type: "box", width: box.w, height: box.h, data: { item: box }, ...keep(box.id, box.x, box.y) })),
  ];
}

export function toEdges(board: Board, prev: readonly ArrowEdge[]): ArrowEdge[] {
  const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
  return board.arrows.map((arrow) => ({ id: arrow.id, type: "arrow", source: arrow.from, target: arrow.to, data: { item: arrow }, selected: selected.has(arrow.id) }));
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Where the line from a rect's centre toward a point leaves the rect. */
export function exit(r: Rect, toward: { x: number; y: number }): { x: number; y: number } {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * s, y: cy + dy * s };
}

const HEAD = 9;
const HALF = 4.5;
const GAP = 3;

const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Where an arrow leaves and meets: straight across the band two facing sides share, else centre toward centre. */
function ends(from: Rect, to: Rect): [{ x: number; y: number }, { x: number; y: number }] {
  const top = Math.max(from.y, to.y);
  const bottom = Math.min(from.y + from.h, to.y + to.h);
  const left = Math.max(from.x, to.x);
  const right = Math.min(from.x + from.w, to.x + to.w);
  if (bottom > top && right <= left) {
    const y = (top + bottom) / 2;
    const ahead = from.x < to.x;
    return [{ x: ahead ? from.x + from.w : from.x, y }, { x: ahead ? to.x : to.x + to.w, y }];
  }
  if (right > left && bottom <= top) {
    const x = (left + right) / 2;
    const ahead = from.y < to.y;
    return [{ x, y: ahead ? from.y + from.h : from.y }, { x, y: ahead ? to.y : to.y + to.h }];
  }
  return [exit(from, centre(to)), exit(to, centre(from))];
}

/** An arrow from border to border: its line, stopped where its head begins, and the head. */
export function arrowPath(from: Rect, to: Rect): { line: string; head: string; mid: { x: number; y: number } } {
  const [a, tip0] = ends(from, to);
  const len = Math.hypot(tip0.x - a.x, tip0.y - a.y) || 1;
  const ux = (tip0.x - a.x) / len;
  const uy = (tip0.y - a.y) / len;
  const tip = { x: tip0.x - ux * GAP, y: tip0.y - uy * GAP };
  const base = { x: tip.x - ux * HEAD, y: tip.y - uy * HEAD };
  const n = (v: number) => Math.round(v * 10) / 10;
  return {
    line: `M ${n(a.x)} ${n(a.y)} L ${n(base.x)} ${n(base.y)}`,
    head: `M ${n(tip.x)} ${n(tip.y)} L ${n(base.x - uy * HALF)} ${n(base.y + ux * HALF)} L ${n(base.x + uy * HALF)} ${n(base.y - ux * HALF)} Z`,
    mid: { x: n((a.x + tip.x) / 2), y: n((a.y + tip.y) / 2) },
  };
}
