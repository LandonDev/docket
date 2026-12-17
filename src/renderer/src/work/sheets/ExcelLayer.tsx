import { memo, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cellName, type SheetHandle } from "work-kit/sheet";
import type { Injector, Univer } from "@univerjs/core";
import type { ExcelAnchor, ExcelItem } from "@shared/work/excelView/types";
import type { Surface, SurfaceWatch } from "../../../../../node_modules/work-kit/src/sheet/objects/surface";
import { inPane, type SheetGeometry } from "../../../../../node_modules/work-kit/src/sheet/objects/geometry";

// Same pane watcher as work-kit's own ObjectsLayer. It needs Univer's UI, so
// fetch it only after SheetCanvas hands out a live handle.
async function watchGrid(handle: SheetHandle, frame: HTMLElement) {
  const { watchSurface } = await import("../../../../../node_modules/work-kit/src/sheet/objects/surface");
  const { _injector } = handle.api as unknown as { _injector: Injector };
  return watchSurface({ __getInjector: () => _injector } as Univer, frame);
}

export function excelBox(a: ExcelAnchor, g: SheetGeometry) {
  const { row, column, endRow, endColumn } = a;
  const x = g.column(column);
  const y = g.row(row);
  const w = g.column(column + 1) - x;
  const h = g.row(row + 1) - y;
  if (!(w > 0 && h > 0)) return null;
  const left = x + (a.x ?? 0);
  const top = y + (a.y ?? 0);
  const width = endColumn === undefined ? a.width ?? w : g.column(endColumn) + (a.endX ?? 0) - left;
  const height = endRow === undefined ? a.height ?? h : g.row(endRow) + (a.endY ?? 0) - top;
  if (!(width > 0 && height > 0 && Number.isFinite(left + top + width + height))) return null;
  return { left, top, width, height };
}

export const previewSource = (src?: string) => src && /^data:image\/(?:(?:png|jpeg|gif|webp|bmp);base64|svg\+xml(?:;charset=utf-8|;base64)?),/i.test(src) ? src : undefined;

type Placed = { item: ExcelItem; index: number; box: NonNullable<ReturnType<typeof excelBox>> };
const MAX_VISIBLE = 400;

export function visibleExcel(surface: Surface, placed: Placed[]) {
  let count = 0;
  const panes = surface.panes.map((pane) => {
    const shown: Placed[] = [];
    for (const one of placed) {
      if (!inPane(one.box, pane)) continue;
      if (++count > MAX_VISIBLE) break;
      shown.push(one);
    }
    return { pane, shown };
  });
  return { panes, limited: count > MAX_VISIBLE };
}

function Mark({ state, radio, size }: { state: ExcelItem["state"]; radio: boolean; size: number }) {
  const filled = state === "checked" || state === "mixed";
  return (
    <span
      className={`flex shrink-0 items-center justify-center border-[1.5px] font-semibold leading-none ${radio ? "rounded-full" : "rounded-[3px]"} ${filled ? "border-primary bg-primary text-primary-foreground" : "border-foreground/70 bg-background text-foreground"}`}
      style={{ width: size, height: size, fontSize: size * 0.8 }}
    >
      {state === "unknown" || !state ? "?" : state === "mixed" ? <span className="h-[2px] w-2/3 bg-current" /> : state === "checked" ? (
        radio ? <span className="size-1/2 rounded-full bg-current" /> : (
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M2 6.3 4.7 9 10 3.1" />
          </svg>
        )
      ) : null}
    </span>
  );
}

// tick invalidates memoized cell guards after each edit, even while details are stale.
const SavedObject = memo(function SavedObject({ one, handle, sheet }: { one: Placed; handle: SheetHandle; sheet: string; tick: number }) {
  const { item, box } = one;
  const { kind, label, caption, state } = item;
  const a = item.anchor!;
  const source = previewSource(item.src);
  const check = kind === "checkbox" || kind === "radio";
  const single = a.endColumn === undefined && a.width === undefined && a.endRow === undefined && a.height === undefined;
  let fill: string | undefined;
  if ((check || kind === "image") && single) {
    // A Boolean formatted as a checkbox is still a real editable value.
    // Never hide a proposed change, a cleared cell or new text with its old tick.
    const range = handle.api.getActiveWorkbook()?.getSheetBySheetId(sheet)?.getRange(a.row, a.column);
    const cell = range?.getCellData();
    if (check && !matchesCheckbox(state, cell?.v, cell?.t ?? undefined)) return null;
    if (kind === "image" && cell?.v != null && cell.v !== "#VALUE!") return null;
    fill = range?.getCellStyleData()?.bg?.rgb ?? undefined;
  }
  const size = Math.min(single ? 16 : 14, box.width, box.height - (single ? 4 : 1));
  const at = cellName(a.row, a.column);
  return (
    <div role="img" aria-label={`${at} · ${label}`} data-excel-kind={kind} data-at={at} data-state={state} className="absolute overflow-clip text-xs text-foreground" style={box}>
      {check ? (
        <div className={`absolute flex items-center gap-0.5 ${single ? "inset-[1.5px] justify-center bg-background" : "inset-0"}`} style={{ backgroundColor: fill }}>
          <Mark state={state} radio={kind === "radio"} size={Math.max(1, size)} />
          {caption && <span className="truncate" style={{ fontSize: Math.min(12, box.height * 0.68) }}>{caption}</span>}
        </div>
      ) : source ? (
        <img alt="" src={source} draggable={false} style={{ backgroundColor: fill }} className={`size-full ${kind === "chart" ? "rounded-lg border border-border bg-background object-contain" : kind === "image" ? "bg-background object-contain p-px" : "object-fill"}`} />
      ) : (
        <div className={`flex size-full items-center justify-center overflow-hidden px-1 ${kind === "button" || kind === "control" ? "rounded border border-border bg-muted" : ""}`}>
          <span className="line-clamp-3 whitespace-pre-wrap">{caption || label}</span>
        </div>
      )}
    </div>
  );
});

export function matchesCheckbox(state: ExcelItem["state"], value: unknown, type?: number) {
  // Univer's CellValueType.BOOLEAN is 3. Ordinary numbers are never checkboxes.
  if (state === "unknown") return value == null;
  if (type !== 3 && typeof value !== "boolean") return false;
  return state === "checked" ? value === true || value === 1 : state === "unchecked" && (value === false || value === 0);
}

type Drawing = ReturnType<typeof visibleExcel> & { sheet: string };

export function ExcelLayer({ handle, frame, items, onIssue, tick = 0 }: {
  tick?: number;
  handle: SheetHandle;
  frame: HTMLElement;
  items: ExcelItem[];
  onIssue: (reason: string) => void;
}) {
  const [draw, setDraw] = useState<Drawing | null>(null);
  const target = frame.querySelector<HTMLElement>('[data-slot="sheet-grid"]');
  useLayoutEffect(() => {
    if (!target) {
      onIssue("Could not place saved objects. Check workbook details.");
      return;
    }
    let gone = false;
    let watch: SurfaceWatch | undefined;
    let off: (() => void) | undefined;
    let active: string | undefined;
    let placed: Placed[] = [];
    const update = (layout: boolean) => {
      if (gone) return;
      const surface = watch?.read();
      const grid = handle.store.get();
      if (!surface || surface.sheet !== grid.active) {
        setDraw(null);
        return;
      }
      if (layout || active !== surface.sheet) {
        active = surface.sheet;
        const name = grid.sheets.find((s) => s.id === active)?.name;
        placed = [];
        items.forEach((item, index) => {
          if (!item.overlay || item.sheet !== name || !item.anchor) return;
          const box = excelBox(item.anchor, surface.geometry);
          if (!box) return;
          const { row, column, endRow, endColumn } = item.anchor;
          // A narrow VML frame can be smaller than the caption in the app font.
          // Use spare space inside its own cell only. A shorter row clips the mark.
          if (item.kind === "checkbox" || item.kind === "radio") {
            if (endColumn === column && item.caption) {
              const available = surface.geometry.column(column + 1) - box.left;
              box.width = Math.min(available, Math.max(box.width, 18 + item.caption.length * 8));
            }
            if (endRow === row) box.height = Math.min(box.height, surface.geometry.row(row + 1) - box.top);
          }
          if (box.width > 0 && box.height > 0) placed.push({ item, index, box });
        });
      }
      const next = visibleExcel(surface, placed);
      setDraw({ sheet: surface.sheet, ...next });
      onIssue(next.limited ? "Some objects in view are hidden. Zoom in or check workbook details." : "");
    };
    void watchGrid(handle, target).then((made) => {
      if (gone) return made.dispose();
      watch = made;
      off = made.onMove(update);
      update(true);
    }).catch(() => {
      if (!gone) onIssue("Could not place saved objects. Check workbook details.");
    });
    return () => {
      gone = true;
      off?.();
      watch?.dispose();
    };
  }, [handle, target, items, onIssue]);

  if (!draw || !target) return null;
  return createPortal(
    <div data-excel-layer="" className="pointer-events-none absolute inset-0 z-[11] overflow-clip select-none">
      {draw.panes.map(({ pane, shown }) => shown.length > 0 && (
        <div key={pane.key} data-excel-pane={pane.key} className="absolute overflow-clip" style={pane.clip}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${pane.left - pane.clip.left}px, ${pane.top - pane.clip.top}px) scale(${pane.scale})` }}>
            {shown.map((one) => <SavedObject key={one.index} one={one} tick={tick} sheet={draw.sheet} handle={handle} />)}
          </div>
        </div>
      ))}
    </div>,
    target,
  );
}
