import { HostMarkIcon } from "../../chrome/HostGlyph";
import { useId } from "react";
import { ItemButton } from "@renderer/components/ui/item";
import { Tip, useTruncated } from "@renderer/components/tip";
import { StatusMark } from "@renderer/components/ui/status";
import { Bones } from "@renderer/components/bones";
import { cn } from "../../lib/cn";
import { hostKind, useHostPlatform } from "../../lib/hostPlatform";
import type { ScreenGroup, ScreenRow } from "../../lib/computers";
import { GLYPHS, glyphOf } from "../threads/computer/ComputerBar";

/**
 * Screens' list (docs/DESIGN.md "Computers", "The list"): the computers he may watch in his order with the Windows VM
 * where its box stands, then under "Being driven" each thing an agent drives, the one that acted last first. A row is
 * one press on one line: the computer's glyph, its name, and one muted word at its end only when it is not simply up.
 * The row on the stage wears the selected fill and says no word: the stage says it. No picture, no stream: a row opens
 * nothing. A press is at once and nothing moves; the arrow keys do not pick, so no keypress opens a stream.
 */

export interface ScreenListProps {
  groups: readonly ScreenGroup[];
  /** the row on the stage, by its key */
  current: string | null;
  onPick: (key: string) => void;
}

/** The row's glyph: a Mac's laptop or a PC's desktop for a screen, the VM's screen, a driven thing as its bar wears it. */
function RowGlyph({ row }: { row: ScreenRow }) {
  const machine = row.tile?.entry.row.macPeer ?? row.host;
  const platform = useHostPlatform(machine);
  const kind = row.kind === "vm" ? "screen" : row.kind === "screen" ? (hostKind(platform) === "pc" ? "pc" : "mac") : glyphOf(row.tile, hostKind(platform));
  // A Mac's or PC's screen or window wears that computer's mark; the VM's screen and a page their own glyphs.
  if ((kind === "mac" || kind === "pc") && machine) {
    return (
      <span data-glyph={kind} className="flex shrink-0 text-muted-foreground">
        <HostMarkIcon environmentId={machine} kind={hostKind(platform)} className="size-3.5" />
      </span>
    );
  }
  const Icon = GLYPHS[kind];
  return <Icon aria-hidden data-glyph={kind} className="size-3.5 shrink-0 text-muted-foreground" />;
}

function Row({ row, current, onPick }: { row: ScreenRow; current: boolean; onPick: (key: string) => void }) {
  const { ref, cut } = useTruncated(row.name);
  // the stage says the staged one's state; a session's row says only whether a card waits
  const word = current ? null : row.word;
  return (
    <div role="listitem" className="min-w-0">
      <Tip label={row.name} disabled={!cut} side="left">
        <ItemButton
          size="xs"
          data-screen-row={row.key}
          aria-current={current ? "true" : undefined}
          aria-label={word ? `${row.name}, ${word}` : row.name}
          onClick={() => onPick(row.key)}
          className={cn("h-8 flex-nowrap rounded-md py-0 transition-none", current ? "bg-muted" : "hover:bg-foreground/5")}
        >
          <RowGlyph row={row} />
          {row.asking ? <StatusMark state="waiting" word={false} /> : null}
          <span ref={ref} className="min-w-0 flex-1 truncate text-[13px] leading-5 font-medium text-foreground">
            {row.name}
          </span>
          {word ? <span className="shrink-0 text-xs leading-4 text-muted-foreground">{word}</span> : null}
        </ItemButton>
      </Tip>
    </div>
  );
}

/** One group: the computers, which need no label, or what is driven under its own, which names the list. */
function Group({ group, current, onPick }: { group: ScreenGroup; current: string | null; onPick: (key: string) => void }) {
  const id = useId();
  return (
    <div role="list" {...(group.label ? { "aria-labelledby": id } : { "aria-label": "Computers" })} className="flex min-w-0 flex-col">
      {group.label ? (
        <div id={id} className="px-2 pb-1 text-xs leading-4 text-muted-foreground">
          {group.label}
        </div>
      ) : null}
      {group.rows.map((row) => (
        <Row key={row.key} row={row} current={row.key === current} onPick={onPick} />
      ))}
    </div>
  );
}

export function ScreenList({ groups, current, onPick }: ScreenListProps) {
  return (
    <nav aria-label="Screens" data-slot="screen-list" className="flex min-w-0 flex-col gap-4">
      {groups.map((group) => (
        <Group key={group.label ?? ""} group={group} current={current} onPick={onPick} />
      ))}
    </nav>
  );
}

/** Three rows of the list, for its bones while the box has not answered. */
const SAMPLE: ScreenGroup[] = [
  {
    label: null,
    rows: ["MacBook Pro", "Mac mini", "Windows VM"].map((name, i) => ({ key: String(i), kind: "screen" as const, host: "", name, word: null, asking: false, lastCallAt: null, tile: null })),
  },
];

/** The list in bones, from its sample: three rows in its place. */
export function ScreenListBones() {
  return (
    <Bones label="">
      <ScreenList groups={SAMPLE} current={null} onPick={() => undefined} />
    </Bones>
  );
}
