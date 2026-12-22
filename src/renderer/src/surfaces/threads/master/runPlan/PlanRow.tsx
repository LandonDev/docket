import type { RolePick } from "@server/shared/standingRules";
import { HarnessIcon } from "../../../../chrome/HarnessIcon";
import { HOST_ICON } from "../../../../chrome/HostGlyph";
import { ChevronRight } from "../../../../chrome/icons";
import { Tip } from "../../../../components/tip";
import { Button } from "../../../../components/ui/button";
import { DISCLOSURE_CHEVRON } from "../../../../components/ui/disclosure";
import { TableCell, TableRow } from "../../../../components/ui/table";
import { cn } from "../../../../lib/cn";
import { effortWord } from "../../../../lib/models";
import { asHarness } from "../../../../lib/tcserver/store";
import { modelVendor } from "../../../../lib/threads/agents";
import { Facts } from "../../../settings/hosts/Facts";
import { modelMarkName } from "../../ModelMark";
import { TypeGlyph } from "../../TypeGlyph";
import type { Computer, GroupRow, ThreadRow } from "./planModel";
import { kindWord, reviewInSentence } from "./planWords";

/**
 * One line of the run plan's table (look A): a thread, or a group of threads that run the same way, with its model,
 * review and computer each in its own column; in a narrow card, the name over its facts as one sentence. Every value
 * is words in slice P2; slice P4 makes each one the quiet picker the look draws, cell by cell.
 */

/** The model as the app writes it (ModelLine's run): the provider's mark, the short name, the effort. */
export function ModelWords({ pick }: { pick: RolePick | null }) {
  if (!pick) return <span className="text-muted-foreground">The master's pick</span>;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 align-middle whitespace-nowrap" data-model>
      <HarnessIcon harness={modelVendor(pick.provider ?? null, pick.model) ?? asHarness(pick.provider ?? "claude")} className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{modelMarkName(pick.provider ?? "claude", pick.model)}</span>
      {pick.reasoning ? <span className="shrink-0">{effortWord(pick.reasoning)}</span> : null}
    </span>
  );
}

export function ComputerWords({ computer, inLine }: { computer: Computer; inLine?: boolean }) {
  const Glyph = computer.glyph ? HOST_ICON[computer.glyph] : null;
  const name = inLine && /^The /.test(computer.name) ? `the ${computer.name.slice(4)}` : computer.name;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 align-middle">
      {Glyph ? <Glyph aria-hidden className="size-3 shrink-0" /> : null}
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

/** A thread's kind as its glyph, the word in its tip. */
function KindGlyph({ row }: { row: Pick<ThreadRow, "kind" | "type"> }) {
  return (
    <Tip label={kindWord(row.kind)}>
      <span className="flex shrink-0">
        <TypeGlyph type={row.type} className="size-3.5" />
      </span>
    </Tip>
  );
}

/** The name, then what it waits for in a quieter ink; a thread the host could not start says why in its tip. */
function ThreadName({ row, glyph }: { row: ThreadRow; glyph: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {glyph ? <KindGlyph row={row} /> : null}
      <Tip label={row.held} disabled={!row.held}>
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="min-w-0 truncate">{row.title}</span>
          {row.notes.length ? <span className="min-w-0 shrink-[2] truncate text-muted-foreground">{row.notes.join(", ")}</span> : null}
        </span>
      </Tip>
    </span>
  );
}

/**
 * Where the row differs from his ways (his answer 8), under its name on the name's own edge. A row that runs his way
 * has none, so the line is rare and means something. `indent`: past the kind glyph, where the name starts.
 */
function WaysNote({ row, indent }: { row: ThreadRow; indent: string }) {
  if (!row.ways.length && !row.changed.length) return null;
  return (
    <>
      {row.changed.length ? (
        // What the master moved since his Start, with the value he approved: the new one sits in its column.
        // Both lines wrap: each field moved, and each of his ways, is read whole, at any width.
        <span data-plan-changed className={cn("block text-xs leading-4 whitespace-normal text-pretty text-foreground", indent)}>
          Changed: {row.changed.join(", ")}
        </span>
      ) : null}
      {row.ways.length ? (
        <span data-plan-ways className={cn("block text-xs leading-4 whitespace-normal text-pretty text-muted-foreground", indent)}>
          {row.ways.join(" ")}
        </span>
      ) : null}
    </>
  );
}

/** A group's label: its chevron, its kind and its count, one press that opens it to its threads. */
function GroupLabel({ group, open, onToggle }: { group: GroupRow; open: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="xs" aria-expanded={open} onClick={onToggle} className="-mx-1.5 min-w-0 justify-start gap-2 px-1.5 text-[13px] font-normal">
      <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      <TypeGlyph type={group.type} className="size-3.5" />
      <span className="flex min-w-0 items-baseline gap-1">
        <span className="font-medium">{kindWord(group.kind, group.threads.length)}</span>
        <span className="text-muted-foreground tabular-nums">{group.threads.length}</span>
      </span>
    </Button>
  );
}

/** A value's cell: a long value ("GPT-6.3 Astra Extra high") ends in its own column, its name cut, never in the next. */
const CELL = "h-8 overflow-hidden px-2 text-muted-foreground";
const LEAD = "h-8 pr-2 pl-4 first:pl-4";

/** The three values of a row in their columns. */
function ValueCells({ model, review, computer }: { model: RolePick | null; review: string; computer: Computer }) {
  return (
    <>
      <TableCell className={CELL}>
        <ModelWords pick={model} />
      </TableCell>
      <TableCell className={CELL}>
        <span className="block truncate">{review}</span>
      </TableCell>
      <TableCell className={cn(CELL, "pr-4 last:pr-4")}>
        <ComputerWords computer={computer} />
      </TableCell>
    </>
  );
}

/** A thread's row. `inGroup`: under its open group, no glyph. `aligned`: alone in a round that lists groups, its glyph
 *  on the groups' glyphs, past the chevrons' column. */
export function ThreadLine({ row, inGroup, aligned }: { row: ThreadRow; inGroup?: boolean; aligned?: boolean }) {
  return (
    <TableRow data-plan-thread={row.id}>
      <TableCell className={cn(LEAD, (row.ways.length > 0 || row.changed.length > 0) && "h-auto py-1.5")}>
        <span className={cn("flex min-w-0", (inGroup || aligned) && "pl-5")}>
          <ThreadName row={row} glyph={!inGroup} />
        </span>
        <WaysNote row={row} indent={cn(!inGroup && "ps-5.5", (inGroup || aligned) && "ms-5")} />
      </TableCell>
      <ValueCells model={row.model} review={row.review} computer={row.computer} />
    </TableRow>
  );
}

export function GroupLine({ group, open, onToggle }: { group: GroupRow; open: boolean; onToggle: () => void }) {
  return (
    <TableRow data-plan-group={group.key}>
      <TableCell className={LEAD}>
        <GroupLabel group={group} open={open} onToggle={onToggle} />
      </TableCell>
      <ValueCells model={group.model} review={group.review} computer={group.computer} />
    </TableRow>
  );
}

/** The three values as one sentence, for the narrow card: "Fable 5.2 High, Opus at 9, the box". */
function FactWords({ model, review, computer, className }: { model: RolePick | null; review: string; computer: Computer; className?: string }) {
  return <Facts className={cn("items-center gap-x-1.5 text-xs leading-5 text-muted-foreground", className)} parts={[<ModelWords key="m" pick={model} />, <span key="r" className="inline-flex items-center align-middle">{reviewInSentence(review)}</span>, <ComputerWords key="c" computer={computer} inLine />]} />;
}

export function ThreadItem({ row, inGroup, aligned }: { row: ThreadRow; inGroup?: boolean; aligned?: boolean }) {
  return (
    <div data-plan-thread={row.id} className={cn("flex flex-col gap-0.5 py-1.5 pr-4 pl-4", (inGroup || aligned) && "pl-9")}>
      <span className="flex min-h-6 min-w-0 items-center">
        <ThreadName row={row} glyph={!inGroup} />
      </span>
      {inGroup ? null : <FactWords model={row.model} review={row.review} computer={row.computer} className="pl-5.5" />}
      <WaysNote row={row} indent={inGroup ? "" : "ps-5.5"} />
    </div>
  );
}

export function GroupItem({ group, open, onToggle }: { group: GroupRow; open: boolean; onToggle: () => void }) {
  return (
    <div data-plan-group={group.key} className="flex flex-col gap-0.5 py-1.5 pr-4 pl-4">
      <span className="flex min-h-6 items-center">
        <GroupLabel group={group} open={open} onToggle={onToggle} />
      </span>
      <FactWords model={group.model} review={group.review} computer={group.computer} className="pl-10.5" />
    </div>
  );
}
