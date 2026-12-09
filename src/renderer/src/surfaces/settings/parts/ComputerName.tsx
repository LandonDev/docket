import { isValidElement, type ReactNode } from "react";
import { thisDesktopName } from "../../../lib/native";
import type { ComputerName as Name } from "../../../lib/settings/computerName";

/**
 * A list where computers stand side by side (Sync, Sharing, Work, Connections, a job's desktops): each row's title is
 * the computer's name alone, and this window's own says so on the line under it, on the name's edge (DESIGN "Grounded
 * text": the marker is a secondary fact, so it stacks under its primary, never trails it in a lighter face). A row
 * with a line leads it with the marker, a comma after ("This Mac, 212 agent settings files…"); a row with none takes
 * the marker as its line. A line that is more than words (a status mark, two lines) keeps its shape under the marker.
 * The marker is text in the row, so its accessible name says it.
 */
export function computerRow(computer: Name, line?: RowLine, marker: string = thisDesktopName()): { title: ReactNode; description: ReactNode } {
  const title = <span className="block truncate">{computer.name}</span>;
  if (computer.own) return { title, description: ownLine(marker, line) };
  return { title, description: isLines(line) ? <Lines first={line[0]} rest={line.slice(1)} /> : line };
}

/** A row's line: words, a part, or lines stacked under the name (`[words, ...parts]`), whose first the marker leads
 *  as it leads a line of words ("This Mac, allowed for this job", then the job's amber line). */
export type RowLine = ReactNode | readonly [string, ...ReactNode[]];
const isLines = (line: RowLine | undefined): line is readonly [string, ...ReactNode[]] => Array.isArray(line) && typeof line[0] === "string";

function Lines({ first, rest }: { first: ReactNode; rest: readonly ReactNode[] }) {
  return (
    <>
      <span className="block">{first}</span>
      {rest}
    </>
  );
}

/**
 * This window's own row's line: the marker ("This Mac", "This browser") leads what the line says. A sign-in list
 * passes its line without the kind word the marker stands in for ("This browser, manages the box, used just now").
 */
export function ownLine(marker: string, line?: RowLine): ReactNode {
  if (line === undefined || line === null || line === "") return <span data-own-marker="">{marker}</span>;
  if (isLines(line)) return <Lines first={ownLine(marker, line[0])} rest={line.slice(1)} />;
  if (typeof line === "string") {
    return (
      <>
        <span data-own-marker="">{marker}</span>
        {`, ${inSentence(line)}`}
      </>
    );
  }
  // A status mark or a line of parts: the marker its own line, the line under it on the same edge.
  return (
    <>
      <span data-own-marker="" className="block">
        {marker}
      </span>
      {isValidElement(line) ? line : <span className="block">{line}</span>}
    </>
  );
}

/** A line's first word as it reads after a comma: a plain word lowered ("Offline" → "offline"), a name or a figure
 *  kept ("Work is off", "PURDUE-LT", "212 files"). */
export function inSentence(line: string): string {
  const first = /^[A-Z][a-z]+\b/.exec(line)?.[0];
  if (!first || KEPT.has(first)) return line;
  return `${first.toLowerCase()}${line.slice(first.length)}`;
}

/** Words that keep their capital mid-sentence: a place's or a product's name. */
const KEPT = new Set(["Work", "Docket", "Claude", "Codex", "Cursor", "Muse", "Antigravity", "Google", "Office", "Linear", "LifeOS"]);
