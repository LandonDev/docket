import { useMemo, useState } from "react";
import { cellName, type SheetHandle } from "work-kit/sheet";
import type { ExcelItem, ExcelKind } from "@shared/work/excelView/types";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Button, BusyLabel } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { previewSource } from "./ExcelLayer";

const PAGE = 20;
const categories: Record<ExcelKind, string> = {
  checkbox: "Controls", radio: "Controls", button: "Controls", control: "Controls",
  shape: "Drawings", text: "Drawings", image: "Drawings", sparkline: "Charts", chart: "Charts",
  pivot: "Data", slicer: "Data", query: "Data", connection: "Data", external: "Data", whatIf: "Data", macro: "Data",
  group: "Layout", split: "Layout", format: "Layout", link: "Links", warning: "Limits",
};

function at(item: ExcelItem) {
  return item.anchor ? cellName(item.anchor.row, item.anchor.column) : "";
}

function SavedPreview({ item }: { item: ExcelItem }) {
  const [show, setShow] = useState(item.kind !== "group");
  const [failed, setFailed] = useState(false);
  if (!item.src) return null;
  const src = previewSource(item.src);
  if (!src || failed) return <p>Preview unavailable. Check in Excel.</p>;
  if (!show) return <Button variant="link" size="xs" className="self-start px-0" onClick={() => setShow(true)}>Show group preview including hidden cells</Button>;
  return (
    <img
      loading="lazy"
      alt={item.label}
      src={src}
      onError={() => setFailed(true)}
      className={`mt-1 max-h-[55vh] w-auto max-w-full self-start object-contain ${item.kind === "chart" ? "rounded-lg border border-border bg-background" : "max-w-[min(100%,320px)]"}`}
    />
  );
}

interface Props {
  items: ExcelItem[];
  handle: SheetHandle | null;
  issue: string;
  changed: boolean;
  refresh?: () => Promise<void>;
  editor?: { label: string; open: () => Promise<void> };
  elsewhere?: string;
}

function Entries({ items, handle, issue, changed, onClose }: Props & { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [page, setPage] = useState(0);
  const close = useModalClose();
  const tabs = new Map(handle?.store.get().sheets.map((tab) => [tab.name, tab.id]));
  const groups = useMemo(() => {
    const found = new Set(items.map((item) => categories[item.kind]));
    if (items.some((item) => item.limited)) found.add("Limits");
    return ["All", ...found];
  }, [items]);
  const list = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== "All" && categories[item.kind] !== filter && !(filter === "Limits" && item.limited)) return false;
      return !term || [item.sheet, at(item), item.label, item.detail, item.caption, item.kind].some((part) => part?.toLowerCase().includes(term));
    });
  }, [items, query, filter]);
  const start = Math.min(page * PAGE, Math.max(0, Math.ceil(list.length / PAGE) - 1) * PAGE);
  return (
    <ModalBody className="min-h-0 gap-2 text-[13px] leading-5">
      <p className="text-muted-foreground">Saved Excel objects are read-only. Macros and data connections stay off.</p>
      {changed && <p role="status">These details predate changes in the grid. Check the saved file before using them.</p>}
      {issue && <p role="status">{issue}</p>}
      <Input aria-label="Search workbook details" placeholder="Search by sheet, cell or text" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
      <div className="flex flex-wrap items-center gap-1">
        {groups.map((group) => (
          <Button key={group} size="xs" variant="ghost" aria-pressed={filter === group} className="aria-pressed:bg-muted" onClick={() => { setFilter(group); setPage(0); }}>{group}</Button>
        ))}
      </div>
      <div key={`${filter}:${start}:${query}`} className="min-h-0 divide-y divide-border overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border" data-excel-results="">
        {!list.length && <p className="py-4 text-muted-foreground">No matching details</p>}
        {list.slice(start, start + PAGE).map((item, i) => {
          const sheet = item.sheet && tabs.get(item.sheet);
          const anchor = item.anchor;
          return (
            <div key={i} className="flex flex-col gap-1 py-3 pr-2 select-text [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{item.sheet ?? "Workbook"}</span>
                {sheet && anchor && handle && !changed ? (
                  <Button variant="link" size="xs" className="h-5 px-0 tabular-nums underline" aria-label={`Show ${item.sheet} ${at(item)}`} onClick={() => {
                    close?.(() => {
                      onClose();
                      handle.reveal({ sheet, startRow: anchor.row, endRow: anchor.row, startColumn: anchor.column, endColumn: anchor.column });
                      handle.focus();
                    });
                  }}>{at(item)}</Button>
                ) : anchor ? <span>{at(item)}</span> : null}
                {item.limited && <span>{item.kind === "warning" ? "Missing details" : "Partial view"}</span>}
              </div>
              <p className="font-medium whitespace-pre-wrap">{item.label}</p>
              {item.detail && <p className="whitespace-pre-wrap text-muted-foreground">{item.detail}</p>}
              {item.url && !item.detail?.includes(item.url) && <p>{item.url}</p>}
              <SavedPreview item={item} />
            </div>
          );
        })}
      </div>
      {list.length > PAGE && (
        <div className="flex items-center gap-1 border-t border-border pt-2">
          <span className="me-auto text-xs text-muted-foreground tabular-nums" aria-live="polite">{start + 1}–{Math.min(start + PAGE, list.length)} of {list.length}</span>
          <Button variant="ghost" size="xs" disabled={!start} onClick={() => setPage(start / PAGE - 1)}>Previous</Button>
          <Button variant="ghost" size="xs" disabled={start + PAGE >= list.length} onClick={() => setPage(start / PAGE + 1)}>Next</Button>
        </div>
      )}
    </ModalBody>
  );
}

export function ExcelDetails(props: Props) {
  const { items, issue, changed, refresh, editor, elsewhere } = props;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const limits = useMemo(() => items.some((i) => i.limited || i.kind === "warning"), [items]);
  const onClose = () => setOpen(false);
  const run = (label: string, act: () => Promise<void>) => {
    if (busy) return;
    setBusy(label);
    void act().finally(() => setBusy(""));
  };
  return (
    <div data-excel-details="" className="flex shrink-0 flex-wrap items-center gap-x-3 border-b border-border px-3 py-1 text-xs text-muted-foreground">
      <span>{issue || (changed ? "The grid has changed. Some saved objects are hidden." : limits ? "Some Excel details are partial or missing." : "Saved Excel objects are read-only.")}</span>
      <Button variant="link" size="xs" className="px-0" onClick={() => setOpen(true)}>Workbook details</Button>
      {changed && refresh && <Button variant="link" size="xs" className="px-0" disabled={!!busy} onClick={() => run("Refresh", refresh)}><BusyLabel busy={busy === "Refresh"} label="Refresh" /></Button>}
      {editor && <Button variant="link" size="xs" className="ms-auto px-0" disabled={!!busy} onClick={() => run(editor.label, editor.open)}><BusyLabel busy={busy === editor.label} label={editor.label} /></Button>}
      {elsewhere && <span>{elsewhere}</span>}
      {open && (
        <Modal title="Workbook details" size="lg" onClose={onClose} className="h-[min(80vh,720px)]">
          <Entries {...props} onClose={onClose} />
        </Modal>
      )}
    </div>
  );
}
