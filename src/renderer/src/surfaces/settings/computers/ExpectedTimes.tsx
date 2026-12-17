import type { EtaReport, EtaReportResult } from "@shared/contract-eta";
import { reportTable, type ReportGroup, type ReportSection } from "@shared/etaReportTable";
import { HarnessIcon, HARNESS_ICONS, type MarkId } from "../../../chrome/HarnessIcon";
import { ChevronRight } from "../../../chrome/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../components/ui/collapsible";
import { Loaded } from "../../../components/bones";
import { cn } from "../../../lib/cn";
import { Table, TableBody, TableCell, TableHead, TableRow } from "../../../components/ui/table";
import type { Host } from "../parts/hostRpc";
import { SettingSection } from "../parts/SettingRow";
import { useComputerRead } from "./read";

/** The box's reading of 2026-12-07, the 7 days then the 30: the bones' sample, so they stand where the rows land. */
const box = (days: number): EtaReport => ({ days, own: [], board: { runs: 38, heldFirst: 0.3, heldLast: 1, ratio: 2.9 }, bootsPerDay: null });
export const SAMPLE_REPORTS: EtaReport[] = [box(7), box(30)];

/**
 * How good the computer's expected times have been (docs/agents/etas.md "The report"): `eta.report` asked once as the
 * page opens, drawn as one table by `reportTable`: a row a measure, a column a window, the 7 days then the 30. A
 * computer from before the report answers an error, and the section is not drawn.
 */
export function ExpectedTimes({ host }: { host: Host }) {
  const read = useComputerRead<EtaReportResult>(host, "eta.report");
  // An error, at first or after an answer, draws nothing: figures read before it would stand as this moment's.
  if (read.error) return null;
  const reports = read.value?.reports ?? null;
  // An answer with no window in it is nothing to say, heading and all.
  if (reports && !reports.length) return null;
  return <ExpectedTimesView reports={reports} />;
}

/** A row's figure for one window, on that window's right edge; "None" where the window kept nothing for the row. */
const FIGURE = "h-8 w-24 text-end";
/** A row's words: they wrap where the two figures leave them no room, and the figures never do. */
const WORDS = "h-8 py-1.5 whitespace-normal text-muted-foreground";

/** A model's name with its provider's mark, and the line under the name on the name's own edge. */
function Who({ who }: { who: NonNullable<ReportGroup["who"]> }) {
  if (!who.harness) return <span className="flex flex-col"><span>{who.name}</span>{who.note ? <span className="text-xs font-normal text-muted-foreground">{who.note}</span> : null}</span>;
  const mark = who.harness in HARNESS_ICONS ? <HarnessIcon harness={who.harness as MarkId} className="size-3.5 shrink-0" /> : null;
  return (
    <span className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1.5 [&>:first-child]:mt-[3px]">
      {/* A model the report names with no harness has no mark: its name starts on the marks' edge. */}
      {mark ?? <span />}
      {/* A long name wraps, whole: nothing here says it again. */}
      <span className="min-w-0 break-words">{who.name}</span>
      {who.note ? <span className="col-start-2 min-w-0 break-words text-xs text-muted-foreground">{who.note}</span> : null}
    </span>
  );
}

/** The rows of one group: each a measure, its words the row's header, its figures under their windows. */
function Rows({ group, windows }: { group: ReportGroup; windows: string[] }) {
  return group.rows.map((row) => (
    <TableRow key={row.label}>
      <TableHead scope="row" className={cn(WORDS, "text-[13px] font-normal")}>
        {row.label}
      </TableHead>
      {row.cells.map((cell, i) => (
        <TableCell key={windows[i]} className={cn(FIGURE, cell === null && "text-muted-foreground")}>
          {cell ?? "None"}
        </TableCell>
      ))}
    </TableRow>
  ));
}

/**
 * One section: its name over its rows with each window's name over that window's figures. A model's rows are a row
 * group of their own under its name, so a reader's figure is said with its own model and no other.
 */
function Section({ section, windows }: { section: ReportSection; windows: string[] }) {
  const span = windows.length + 1;
  /** A row group keeps its last row's hairline (the table's own rule drops it); a section's name has none under it. */
  const body = "[&_tr:last-child:not([data-report-head])]:border-b";
  const plain = section.groups.filter((group) => !group.who);
  return (
    <>
      <TableBody data-report-section={section.key} className={body}>
        <TableRow data-report-head className="border-0">
          {/* The section's name leads its rows in the rows' size, in medium: the page's own heading stands above it. */}
          <TableHead scope="col" className="h-9 pt-3 text-[13px] text-foreground">
            {section.title}
          </TableHead>
          {windows.map((name) => (
            <TableHead key={name} scope="col" className="h-9 w-24 pt-3 text-end font-normal tabular-nums">
              {section.groups.length ? name : null}
            </TableHead>
          ))}
        </TableRow>
        {section.groups.length === 0 ? (
          <TableRow>
            <TableCell colSpan={span} className={WORDS}>
              {section.none}
            </TableCell>
          </TableRow>
        ) : null}
        {plain.map((group) => (
          <Rows key={group.key} group={group} windows={windows} />
        ))}
      </TableBody>
      {section.groups.map((group) =>
        group.who ? (
          <TableBody key={group.key} data-report-section={section.key} data-report-model={group.key} className={body}>
            <TableRow className="border-0">
              <TableHead scope="rowgroup" colSpan={span} className="h-auto pt-2 pb-1 text-[13px] font-normal whitespace-normal text-foreground">
                <Who who={group.who} />
              </TableHead>
            </TableRow>
            <Rows group={group} windows={windows} />
          </TableBody>
        ) : null,
      )}
      {section.notes.length ? (
        <TableBody data-report-section={section.key} className={body}>
          {section.notes.map((note) => (
            <TableRow key={note}>
              <TableCell colSpan={span} className={WORDS}>
                {note}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      ) : null}
    </>
  );
}

/** The section with its reports passed in, null while they are read (the dom test and the preview draw this). */
export function ExpectedTimesView({ reports }: { reports: EtaReport[] | null }) {
  return (
    <SettingSection of="pc.times">
      <Loaded data={reports} sample={SAMPLE_REPORTS} label="">
        {(drawn) => {
          const table = reportTable(drawn);
          const draw = (sections: ReportSection[]) => (
            <Table>
              {sections.map((section) => <Section key={section.key} section={section} windows={section.key === "drift" ? ["Prior 7 days", "Last 7 days"] : table.windows} />)}
            </Table>
          );
          const summary = table.sections.filter((s) => s.key === "drift" || s.key === "accuracy");
          if (!summary.length) return draw(table.sections);
          const models = table.sections.filter((s) => s.key === "tiers");
          return (
            <div className="min-w-0">
              {draw(summary)}
              {models.length ? (
                <Collapsible>
                  <CollapsibleTrigger className="group/fold flex min-h-9 w-full items-center gap-1.5 rounded-sm text-left text-[13px] font-medium">
                    <ChevronRight aria-hidden className={cn("size-3 text-muted-foreground group-data-[panel-open]/fold:rotate-90", DISCLOSURE_CHEVRON)} />
                    By model and effort
                  </CollapsibleTrigger>
                  <CollapsibleContent>{draw(models)}</CollapsibleContent>
                </Collapsible>
              ) : null}
              {draw(table.sections.filter((s) => s.key !== "drift" && s.key !== "tiers" && s.key !== "accuracy"))}
            </div>
          );
        }}
      </Loaded>
    </SettingSection>
  );
}
