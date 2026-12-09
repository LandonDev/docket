import type { ReactNode } from "react";
import { changeWords, inlineSegments, type InlineSegment } from "work-kit/formats/diff";
import { Facts } from "../../surfaces/settings/hosts/Facts";
import { paraOf } from "work-kit/editor/para";
import type { BlockDiff, DiffBlock, DiffLine, DiffRow, DiffRun } from "@shared/contract-work-history";
import { cn } from "../../lib/cn";

/**
 * A compare drawn from the block diff (docs/agents/work-history.md, the
 * approved history prototype): one column, where each change stands in its
 * sentence as a suggestion is drawn (taken words struck on `del-bg`, new
 * words on `add-bg`), or side by side, the older version left and the newer
 * right in one scroll, a blank holding the place where a side has nothing.
 * Read only: nothing here edits. A line's change carries `data-row` so the
 * stepper can bring it into view; the current one is outlined.
 */

export type Layout = "one" | "sxs";

/** Which side a block is drawn for: both (one column), or one side of a pair. */
type Side = "both" | "left" | "right";

const CUR = "rounded-[2px] outline-1 outline-offset-2 outline-[color-mix(in_srgb,var(--foreground)_40%,transparent)]";
/** The current change in a line of words: the outline on the tint's own edge, so the spaces round it still read. */
const CUR_WORDS = "outline-1 outline-offset-0 outline-[color-mix(in_srgb,var(--foreground)_40%,transparent)]";
const INS = "rounded-[2px] bg-(--add-bg) box-decoration-clone";
// Removed words keep 70% of the ink, so they read on the tint in both themes.
const DEL = "rounded-[2px] bg-(--del-bg) box-decoration-clone text-(--soft-foreground) line-through decoration-[color-mix(in_srgb,var(--destructive)_70%,transparent)]";

function styled(run: Pick<DiffRun, "styles" | "href" | "kind">, text: ReactNode, key: number): ReactNode {
  if (run.kind) return <sup key={key} className="text-muted-foreground">*</sup>;
  const s = run.styles ?? {};
  const cls = cn(!!s.bold && "font-semibold", !!s.italic && "italic", !!s.underline && "underline underline-offset-2", !!s.strike && "line-through", !!s.code && "rounded-[4px] bg-muted px-1 font-mono text-[0.9em]", run.href && "text-link underline underline-offset-2");
  return cls ? (
    <span key={key} className={cls}>
      {text}
    </span>
  ) : (
    <span key={key}>{text}</span>
  );
}

/** Words as they are: one block's runs, unchanged. */
const plain = (runs: readonly DiffRun[]): ReactNode => runs.map((r, i) => styled(r, r.text, i));

/** A changed block's words: on a side, only that side's runs; in one column, both, the taken first. */
function changed(segments: readonly InlineSegment[], side: Side, cur: boolean): ReactNode {
  return segments
    .filter((s) => side === "both" || (side === "left" ? s.op !== "+" : s.op !== "-"))
    .map((s, i, all) => {
      const inner = styled(s, s.text, i);
      if (s.op === "=") return inner;
      // Taken words then new ones read as two: a space's width between them, as the prototype draws it, with no space in the text.
      const after = s.op === "+" && all[i - 1]?.op === "-";
      return (
        <span key={i} className={cn(s.op === "+" ? INS : DEL, after && "ms-1.5", cur && CUR_WORDS)}>
          {inner}
        </span>
      );
    });
}

/** A table, cell by cell: a changed cell shows its words' change. */
function Table({ block, other, row, side, compact, cur }: { block: DiffBlock; other: DiffBlock | null; row: DiffRow | null; side: Side; compact: boolean; cur: boolean }) {
  const cells = block.table ?? [];
  return (
    <table className={cn("mt-2 w-full border-collapse", compact ? "text-[13px] leading-5" : "text-sm leading-5")}>
      <tbody>
        {cells.map((cellsOfRow, r) => (
          <tr key={r}>
            {cellsOfRow.map((cell, c) => {
              const ops = row?.cells?.[r]?.[c] ?? null;
              // `block` is the newer side unless this is the left column of a pair.
              const theirs = other?.table?.[r]?.[c] ?? cell;
              const left = side === "left" ? cell : theirs;
              const right = side === "left" ? theirs : cell;
              const content = ops ? changed(inlineSegments(left, right, ops), side, cur) : plain(cell);
              const Cell = r === 0 ? "th" : "td";
              return (
                <Cell key={c} className={cn("border border-border text-start align-top", compact ? "px-2 py-1" : "px-3 py-1.5", r === 0 && "bg-muted font-semibold")}>
                  {content}
                </Cell>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Text size and space for a block, on the document scale (one column) or a step down (side by side): its type, its
 * named style when that is the Title (the ladder's title step, as the document draws it), and its alignment. So the
 * newer side of "Heading 1 becomes Title" or "Aligned left becomes centred" looks as the line under it says.
 */
function shapeOf(block: DiffBlock, compact: boolean): string {
  const type = block.type;
  const level = Number(block.props.level ?? 1);
  return cn(typeShape(type, level, paraOf(block).style ?? null, compact), ALIGN[String(block.props.textAlignment ?? "")]);
}

const ALIGN: Record<string, string> = { center: "text-center", right: "text-end", justify: "text-justify" };

function typeShape(type: string, level: number, style: string | null, compact: boolean): string {
  if (style === "Title" && type !== "heading") return cn("mt-5 font-semibold tracking-[-0.01em]", compact ? "text-base leading-6" : "text-lg leading-[26px]");
  if (type === "heading")
    return level <= 1
      ? cn("mt-5 font-semibold tracking-[-0.01em]", compact ? "text-[15px] leading-[22px]" : "text-base leading-6")
      : cn("mt-5 font-medium", compact ? "text-sm leading-[22px]" : "text-[15px] leading-6", level >= 3 && "text-muted-foreground");
  return "mt-1";
}

interface BlockProps {
  block: DiffBlock;
  /** the same block on the other side, for a changed one */
  other: DiffBlock | null;
  row: DiffRow | null;
  /** whole-block tint: added or taken away */
  mark: "add" | "del" | null;
  side: Side;
  compact: boolean;
  /** the number a numbered item shows */
  number: number;
  /** the stepper is on this block's change: its changed words are outlined (the block, when no word changed) */
  cur: boolean;
}

function Block({ block, other, row, mark, side, compact, number, cur }: BlockProps) {
  const indent = { paddingInlineStart: `${block.depth * 24}px` };
  if (block.type === "table")
    return (
      <div style={indent} className={cn(mark === "add" && INS, mark === "del" && DEL, cur && (mark || !row?.cells) && CUR)}>
        <Table block={block} other={other} row={row} side={side} compact={compact} cur={cur && !mark} />
      </div>
    );
  if (block.type === "pageBreak") return <hr style={indent} className="my-4 border-border" />;
  // A changed block draws its words' change: the older side's runs against the newer's.
  const ops = !mark && other ? row?.inline : undefined;
  const words = ops ? changed(side === "left" ? inlineSegments(block.runs, other!.runs, ops) : inlineSegments(other!.runs, block.runs, ops), side, cur) : plain(block.runs);
  const text = mark ? <span className={cn(mark === "add" ? INS : DEL, cur && CUR_WORDS)}>{words}</span> : words;
  const media = ["image", "video", "audio", "file"].includes(block.type);
  const lead =
    block.type === "bulletListItem" ? (
      <span aria-hidden className={cn("absolute start-2 size-[5px] rounded-full", compact ? "top-[9px]" : "top-[10px]", mark === "add" ? "bg-success" : "bg-muted-foreground")} />
    ) : block.type === "numberedListItem" ? (
      <span aria-hidden className="absolute start-0 w-[18px] text-end text-muted-foreground tabular-nums">
        {number}.
      </span>
    ) : block.type === "checkListItem" ? (
      <span aria-hidden className={cn("absolute start-0.5 size-3.5 rounded-[4px] border border-border", compact ? "top-1" : "top-[5px]", block.props.checked === true && "bg-foreground")} />
    ) : null;
  return (
    <div style={indent}>
      <div
        className={cn(
          "relative",
          shapeOf(block, compact),
          lead && "ps-[22px]",
          block.type === "quote" && "ps-4 text-muted-foreground italic",
          block.type === "codeBlock" && "rounded-md bg-muted px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap",
          media && "text-muted-foreground",
          // A change with no words of its own (a type, a colour, a move): the block is what is outlined.
          cur && !mark && !ops && CUR,
        )}
      >
        {lead}
        {media ? (block.props.caption || block.props.name || block.props.url ? String(block.props.caption || block.props.name || block.props.url) : block.type) : text}
        {block.text === "" && !media ? <br /> : null}
      </div>
    </div>
  );
}

/** A numbered item's number: its place in the run of numbered items before it at its depth, on its side. */
function numbering(lines: readonly DiffLine[], pick: (line: DiffLine) => DiffBlock | null): number[] {
  const out: number[] = [];
  let run = 0;
  let depth = -1;
  for (const line of lines) {
    const b = pick(line);
    if (!b) {
      out.push(0);
      continue;
    }
    if (b.type === "numberedListItem") {
      run = depth === b.depth ? run + 1 : Number(b.props.start ?? 1);
      depth = b.depth;
    } else {
      run = 0;
      depth = -1;
    }
    out.push(run);
  }
  return out;
}

/** One line of the compare in one column: the newer side's block, or the side that has it. */
function OneLine({ line, rows, current, number }: { line: DiffLine; rows: readonly DiffRow[]; current: number; number: number }) {
  const row = line.row === null ? null : rows[line.row]!;
  const block = line.right ?? line.left!;
  const mark = line.right && line.left ? null : line.row === null ? null : line.right ? "add" : "del";
  return (
    <div data-row={line.row ?? undefined}>
      <Block block={block} other={line.right && line.left ? line.left : null} row={row} mark={mark} side="both" compact={false} number={number} cur={line.row !== null && line.row === current} />
      {line.right ? <FormatWords row={row} /> : null}
    </div>
  );
}

/**
 * What a change did beside the words, under its block, as one comma sentence (`Facts`; never a middle dot): "Heading 1
 * becomes Normal text, 11 pt becomes 14 pt". Each note after the first starts lower case, as words inside a sentence
 * do, but where its first word is an acronym ("PDF").
 */
function FormatWords({ row }: { row: DiffRow | null }) {
  const words = row ? changeWords(row) : [];
  if (words.length === 0) return null;
  return (
    <div data-format-words className="-mt-0.5 mb-1 text-xs leading-4 text-muted-foreground">
      <Facts parts={words.map((note, i) => (i === 0 ? note : inSentence(note)))} />
    </div>
  );
}

/** A note as it reads after a comma: its first letter lower case, unless the word is an acronym. */
const inSentence = (note: string): string => (/^[A-Z][a-z]/.test(note) ? note.charAt(0).toLowerCase() + note.slice(1) : note);

const Gap = () => <div aria-hidden className="mt-1 h-[calc(100%-4px)] min-h-[22px] rounded-[4px] bg-(--diff-gap)" />;

export function PageChangeSummary({ words, current, row }: { words: readonly string[]; current: boolean; row?: number }) {
  return (
    <div data-row={row} data-page-change={current || undefined} className="my-4 text-[13px] leading-5 [overflow-wrap:anywhere]">
      <div className={cn("rounded-[2px] px-2 py-1", current && CUR)}>
        <div className="font-semibold">Page formatting</div>
        <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
          {words.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
      </div>
    </div>
  );
}

export function CompareDoc({ diff, layout, current, title }: { diff: BlockDiff; layout: Layout; current: number; title: string }) {
  const { lines, rows } = diff;
  if (layout === "one") {
    const numbers = numbering(lines, (l) => l.right ?? l.left);
    return (
      <div className="px-6 pt-6 pb-12">
        <div className="mx-auto max-w-[672px] text-[15px] leading-6 [overflow-wrap:anywhere] select-text">
          <div className="text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance">{title}</div>
          <div className="mt-4">
            {lines.map((line, i) => (
              <OneLine key={`${line.id}:${i}`} line={line} rows={rows} current={current} number={numbers[i]!} />
            ))}
          </div>
          {diff.page?.length ? <PageChangeSummary words={diff.page} current={current === rows.length} row={rows.length} /> : null}
        </div>
      </div>
    );
  }
  const left = numbering(lines, (l) => l.left);
  const right = numbering(lines, (l) => l.right);
  const cell = (line: DiffLine, i: number, side: "left" | "right") => {
    const block = line[side];
    const other = line[side === "left" ? "right" : "left"];
    if (!block) return <Gap />;
    const row = line.row === null ? null : rows[line.row]!;
    const mark = other ? null : line.row === null ? null : side === "left" ? "del" : "add";
    return (
      <>
        <Block block={block} other={other} row={row} mark={mark} side={side} compact number={(side === "left" ? left : right)[i]!} cur={line.row !== null && line.row === current} />
        {side === "right" ? <FormatWords row={row} /> : null}
      </>
    );
  };
  return (
    // The rule between the columns runs the body's whole height, however short a side is. No title over the columns: the
    // tab names the item, and the picker over each column names its version (DESIGN "Compare and History").
    <div className="relative grid grow grid-cols-[minmax(0,1fr)_minmax(0,1fr)] content-start pt-5 pb-12 text-sm leading-[22px] [overflow-wrap:anywhere] select-text before:absolute before:inset-y-0 before:start-1/2 before:w-px before:bg-border">
      {lines.map((line, i) => (
        <div key={`${line.id}:${i}`} className="contents">
          <div data-row={line.row ?? undefined} className="px-4">
            {cell(line, i, "left")}
          </div>
          <div data-row={line.row ?? undefined} className="px-4">
            {cell(line, i, "right")}
          </div>
        </div>
      ))}
      {diff.page?.length ? <div className="relative col-span-2 bg-background px-4"><PageChangeSummary words={diff.page} current={current === rows.length} row={rows.length} /></div> : null}
    </div>
  );
}

/** A sample block: one run of words, at the top level. */
const sampleBlock = (id: string, text: string, type = "paragraph", props: Record<string, unknown> = {}): DiffBlock => ({ id, type, props, text, runs: [{ text }], depth: 0, parent: null, index: 0 });

/**
 * A compare's sample, for its bones while the diff loads (`CompareDoc` given this, in a `Region`): a heading and three
 * paragraphs, the same on both sides, so no change is tinted. Nobody reads the words; their lengths give the shape.
 */
export const SAMPLE_DIFF: BlockDiff = {
  stats: { same: 4, added: 0, removed: 0, changed: 0, moved: 0 },
  rows: [],
  lines: [
    sampleBlock("sample:1", "The plan for the spring term, with the dates we set and the rooms we booked for each event.", "paragraph"),
    sampleBlock("sample:2", "What changed", "heading", { level: 1 }),
    sampleBlock("sample:3", "Two events moved to the week after the break, and the budget for the second one went up after the venue raised its price."),
    sampleBlock("sample:4", "The open questions are kept at the end, each with who owns it and when it is due back."),
  ].map((block) => ({ id: block.id, left: block, right: block, row: null })),
};
export const SAMPLE_COMPARE_TITLE = "Notes from the planning call";
