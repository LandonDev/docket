import type { ComponentType } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog } from "../../../components/ui/dialog";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { useSelectAllWithin } from "../../../hooks/useSelectAllWithin";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table";
import { copyText } from "../../../lib/clipboard";
import { cn } from "../../../lib/cn";
import { MessageMenu } from "../../../surfaces/transcript/MessageMenu";
import { pageMarkdown } from "./copy";
import { cellWords as show, type PageCell, type SisterPage, type SisterPagePart } from "./page";

/**
 * A page in her answer, drawn by the app from her data (page.ts): words and numbers as text, never markup, never an
 * address, so it fetches nothing and links nowhere. In the page's flow it is capped at 360px and scrolls inside;
 * Open page shows it whole. Plain parts in the transcript's own type until the house kit lands: the kit binds its
 * drawing of the same parts here (`pageKitPort.set`), and this file then draws the frame alone.
 */
type PageBody = ComponentType<{ page: SisterPage }>;
let kit: PageBody | null = null;
export const pageKitPort = {
  get: (): PageBody | null => kit,
  set(next: PageBody | null) {
    kit = next;
  },
};

/** Her page is no message of a thread: its menu is Copy message alone (surfaces/transcript/MessageMenu.tsx). */
const NO_SOURCE = () => null;

export const PAGE_CAP = 360;

/**
 * Where the page's 360px cap ends: never just under a heading. When the cap would cut the page so that a heading
 * stands with nothing of its part under it (the heading itself cut, or less than 40px of what follows it shown),
 * the cap ends above that heading instead; the rest is a scroll or Open page away. Tops and bottoms are the parts'
 * offsets in the page, in px.
 */
export function capAt(parts: readonly { top: number; bottom: number; heading: boolean }[], cap = PAGE_CAP): number {
  // The first part that runs past the cap, whether the cap cuts it or it starts below the cap.
  const i = parts.findIndex((p) => p.bottom > cap);
  if (i < 0) return cap;
  const at = parts[i]!;
  const before = parts[i - 1];
  if (at.heading && at.top < cap) return at.top > 0 ? at.top : cap;
  // A heading just above it with under 40px of its part in view: end above the heading.
  if (before?.heading && cap - Math.max(at.top, before.bottom) < 40) return before.top > 0 ? before.top : cap;
  return cap;
}

export function SisterPageBlock({ page }: { page: SisterPage }) {
  const [whole, setWhole] = useState(false);
  // The page opened whole: select all takes its words, as it takes her page's behind it (SisterFace.tsx).
  const [wholeBody, setWholeBody] = useState<HTMLDivElement | null>(null);
  useSelectAllWithin(wholeBody);
  const Body = pageKitPort.get() ?? PlainPage;
  const edges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const box = useRef<HTMLDivElement | null>(null);
  const [cap, setCap] = useState(PAGE_CAP);
  // Measured where the parts land, and again whenever they move (a font arriving, the pane's width, a table settling),
  // so the cap is read from the page as he sees it, not from its first layout.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const origin = el.getBoundingClientRect().top - el.scrollTop;
      const parts = [...el.querySelectorAll<HTMLElement>("[data-part]")].map((p) => {
        const r = p.getBoundingClientRect();
        return { top: r.top - origin, bottom: r.bottom - origin, heading: p.dataset.part === "heading" };
      });
      setCap(capAt(parts));
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    let live = true;
    void document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [page]);
  return (
    <figure className="flex flex-col gap-3 border-y border-border py-4" data-sister-page>
      <div className="flex items-baseline justify-between gap-4">
        <figcaption className="min-w-0 text-[14px]/[22px] font-semibold text-pretty text-foreground">{page.title}</figcaption>
        <Button variant="ghost" size="xs" className="-mr-2 shrink-0" onClick={() => setWhole(true)}>
          Open page
        </Button>
      </div>
      <div
        ref={(el) => {
          box.current = el;
          edges(el);
        }}
        className={cn("overflow-x-hidden overflow-y-auto overscroll-contain", OVERFLOW_FADE_Y_EDGE)}
        style={{ maxHeight: cap }}
        tabIndex={0}
        aria-label={page.title}
      >
        <Body page={page} />
      </div>
      <Dialog open={whole} onOpenChange={setWhole}>
        {/* The dialog is drawn in a portal, but its events rise through this tree: a right-click anywhere on it
            (its title, its close, its backdrop) ends here and never opens the answer's menu behind the dialog,
            where a press would count as one outside it. */}
        <div className="contents" onContextMenu={(event) => event.stopPropagation()}>
          <ModalPanel title={page.title} size="lg">
            {/* Whole, it reads and copies as it does in the page's flow: a dialog is drawn outside her scroller.
                Its words have a menu of their own, inside the dialog: Copy message takes the page. */}
            <MessageMenu source={NO_SOURCE} onCopy={() => void copyText(pageMarkdown(page)).catch(() => {})}>
              <ModalBody ref={setWholeBody} className="select-text">
                <Body page={page} />
              </ModalBody>
            </MessageMenu>
          </ModalPanel>
        </div>
      </Dialog>
    </figure>
  );
}

/** Her page's parts in the app's own type: 14/22 words; every other part 13 and 12, two sizes at most. */
export function PlainPage({ page }: { page: SisterPage }) {
  return (
    <div className="flex flex-col gap-4">
      {page.parts.map((p, i) => (
        <div key={i} data-part={typeof p === "string" ? "text" : Object.keys(p)[0]}>
          <Part part={p} />
        </div>
      ))}
    </div>
  );
}

const numeric = (rows: PageCell[][], col: number) => rows.length > 0 && rows.every((r) => r[col] === undefined || typeof r[col] === "number" || /^[-+]?[\d.,]+\s?%?$/.test(String(r[col]).trim()));

function Part({ part }: { part: SisterPagePart }) {
  if (typeof part === "string") return <p className="text-[14px]/[22px] text-pretty text-foreground">{part}</p>;
  if ("heading" in part)
    return (
      <div className="flex flex-col gap-0.5 pt-2">
        <p className="text-[13px]/[20px] font-semibold text-foreground">{part.heading}</p>
        {part.detail ? <p className="text-xs text-muted-foreground">{part.detail}</p> : null}
      </div>
    );
  if ("table" in part) {
    const { columns, rows } = part.table;
    const end = columns.map((_, c) => numeric(rows, c));
    return (
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c, i) => (
              <TableHead key={i} className={cn(end[i] && "text-end")}>
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              {columns.map((_, c) => (
                <TableCell key={c} className={cn("h-8 whitespace-normal", c === 0 && "font-medium", end[c] && "text-end")}>
                  {show(r[c])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }
  if ("facts" in part)
    return (
      <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]/[20px]">
        {part.facts.map(([name, value], i) => (
          <div key={i} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="min-w-0 text-foreground tabular-nums">{show(value)}</dd>
          </div>
        ))}
      </dl>
    );
  if ("scores" in part)
    return (
      <dl className={cn("grid divide-x divide-border", ["grid-cols-1", "grid-cols-2", "grid-cols-3", "grid-cols-4"][part.scores.length - 1])}>
        {part.scores.map((s, i) => (
          <div key={i} className="flex min-w-0 flex-col px-4 first:pl-0">
            <dt className="order-2 text-xs text-muted-foreground">{s.label}</dt>
            <dd className="order-1 text-base/6 font-semibold tracking-[-0.01em] text-foreground tabular-nums">{show(s.value)}</dd>
            {s.note ? <dd className="order-3 text-xs text-muted-foreground">{s.note}</dd> : null}
          </div>
        ))}
      </dl>
    );
  if ("bars" in part) {
    const top = Math.max(...part.bars.map(([, n]) => n), 0) || 1;
    return (
      <ul className="flex flex-col gap-1">
        {part.bars.map(([name, n], i) => (
          <li key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-3 text-[13px]/[20px]">
            <span className="min-w-0 truncate text-foreground">{name}</span>
            <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-(--chart-1)" style={{ width: `${(n / top) * 100}%` }} />
            </span>
            <span className="text-end text-muted-foreground tabular-nums">
              {n.toLocaleString()}
              {part.unit ? ` ${part.unit}` : ""}
            </span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ol className="flex flex-col gap-2">
      {part.timeline.map(([time, title, detail], i) => (
        <li key={i} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3">
          <span className="text-end text-xs/5 text-muted-foreground tabular-nums">{time}</span>
          <span className="flex min-w-0 flex-col">
            <span className="text-[13px]/[20px] text-foreground">{title}</span>
            {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
