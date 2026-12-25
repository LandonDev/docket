import { useState } from "react";
import type { Fact } from "@shared/playbook/facts";
import { floorOf, type Floor, type PlaybookLine, type PlaybookPage } from "@shared/playbook/page";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { BookOpen, ChevronLeft, MoreHorizontal } from "../../../chrome/icons";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { Region } from "../../../components/bones";
import { ChoiceSelect } from "../../../components/choice-select";
import { PageEmpty, PageError, PageRow, PageSection } from "../../../components/page";
import { PAGE_SCROLLER } from "../../../components/pageLayout";
import { Button } from "../../../components/ui/button";
import { reveal } from "../../../components/ui/reveal";
import { loadToast } from "../../../components/ui/toaster";
import { cn } from "../../../lib/cn";
import { effortWord } from "../../../lib/models";
import { useSessionMetaValue, useWanted } from "../../../lib/tcserver/store";
import { SaveMark } from "../../../surfaces/settings/parts/SaveMark";
import { OpenCue } from "../../../surfaces/settings/parts/SettingRow";
import { useSaved } from "../../../surfaces/settings/parts/useSaved";
import type { Offered } from "./learnedPort";
import { LineDialog, type Editing } from "./LineDialog";
import type { Ways } from "./useWays";
import { EVERYWHERE, FLOORS, carryOf, cutIn, lineRefusal, restored, saved as writesOf, shifted, sizeWords, without, type Carry, type Level, type LineEdit } from "./ways";

/**
 * "Your ways": his playbook page (docs/agents/master-playbook.md "His page in the window"; look A of
 * reports/r7-playbook-looks.md, with look C's side column from 1,200px). One list: everywhere's lines, then each
 * part of the workspace in front, then the one setting the app holds. Beside it, or under it in a narrow window:
 * what a new master reads of the page with its size, the lines the app offers from past batches, and the counted
 * facts. A line is added and edited in its dialog, never in place. Every write is his press in this window.
 */

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** A row that is words alone, in a list of `PageRow`s: the hairline between neighbours is the rows' own. */
const WORDS_ROW = "border-t border-transparent [[data-slot=page-row]+&]:border-border";

/* ---------------------------------------------------------------- a line */

/** Under a line, only what differs from a plain one: who reads it when not its threads too, and the thread it was kept from. */
function useLineWords(line: PlaybookLine): string | null {
  useWanted([line.from?.sessionId]);
  const from = useSessionMetaValue(line.from?.sessionId, (meta) => meta.title);
  const words = [line.reach === "master" ? "Masters only" : null, from ? `from ${from}` : null].filter(Boolean).join(", ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}

type LineActs = {
  edit: (level: Level, line: PlaybookLine) => void;
  shift: (level: Level, line: PlaybookLine, by: -1 | 1) => Promise<void>;
  move: (level: Level, line: PlaybookLine, to: Level) => Promise<void>;
  remove: (level: Level, line: PlaybookLine, at: number) => Promise<void>;
};

function LineRow({ line, at, of, level, others, acts, run }: { line: PlaybookLine; at: number; of: number; level: Level; others: Level[]; acts: LineActs | null; run: (change: () => Promise<void>) => void }) {
  const words = useLineWords(line);
  // A line reads whole: his words are the page, so the title wraps where a setting's name would be cut.
  const title = <span className="min-w-0 [overflow-wrap:anywhere] whitespace-normal">{line.text}</span>;
  if (!acts) return <PageRow title={title} description={words} className="[&_[data-slot=item-title]]:line-clamp-none" />;
  const rows: MenuRow[] = [
    { kind: "item", id: "edit", label: "Edit…" },
    { kind: "item", id: "up", label: "Move up", disabled: at === 0 },
    { kind: "item", id: "down", label: "Move down", disabled: at === of - 1 },
    ...others.map((other): MenuRow => ({ kind: "item", id: `to:${other.id}`, label: `Move to ${other.title}` })),
    { kind: "sep" },
    { kind: "item", id: "remove", label: "Remove" },
  ];
  const pick = (id: string): void => {
    if (id === "edit") return acts.edit(level, line);
    if (id === "up" || id === "down") return run(() => acts.shift(level, line, id === "up" ? -1 : 1));
    if (id === "remove") return run(() => acts.remove(level, line, at));
    const to = others.find((other) => `to:${other.id}` === id);
    if (to) run(() => acts.move(level, line, to));
  };
  return (
    <PageRow title={title} description={words} onOpen={() => acts.edit(level, line)} openLabel={`Edit “${line.text}”`} className="group/item [&_[data-slot=item-title]]:line-clamp-none">
      <RowsMenu
        label="Line actions"
        rows={rows}
        align="end"
        onPick={pick}
        trigger={
          <Button variant="ghost" size="icon-xs" aria-label="Line actions" className={cn("text-muted-foreground", reveal("item"))}>
            <MoreHorizontal />
          </Button>
        }
      />
    </PageRow>
  );
}

const SAMPLE_PAGE: PlaybookPage = {
  lines: ["Show me the run plan before anything starts.", "Screens get a look before they are built.", "The master ships at the end."].map((text, i) => ({ id: `sample-${i}`, text, reach: "batch", addedAt: 0 })),
};

/**
 * One part's lines, in his order. `cut` is how many of them a new master reads whole when the page is over its share:
 * the line that says so sits where the cut falls, so he orders what is always read.
 */
function LinesSection({ level, page, others, cut, acts }: { level: Level; page: PlaybookPage | null | undefined; others: Level[]; cut: number | null; acts: LineActs | null }) {
  const saved = useSaved();
  const run = (change: () => Promise<void>): void => void saved.run(change);
  const rows = (lines: PlaybookLine[], live: LineActs | null) =>
    lines.flatMap((line, at) => [
      cut === at ? (
        <p key="cut" data-slot="page-row" data-cut="" className={cn(WORDS_ROW, "py-2 text-xs text-muted-foreground")}>
          A new master reads the lines below as a count
        </p>
      ) : null,
      <LineRow key={line.id} line={line} at={at} of={lines.length} level={level} others={others} acts={live} run={run} />,
    ]);
  return (
    <PageSection title={level.title}>
      {/* The heading stands while its lines load: the parts are known before any is read. */}
      <Region loading={page === undefined} label={`Loading ${level.title}`} id={`ways:lines:${level.id}`} bones={() => <div className="flex flex-col">{rows(SAMPLE_PAGE.lines, null)}</div>}>
        <div className="flex flex-col">{page?.lines.length ? rows(page.lines, acts) : <PageEmpty>No lines yet</PageEmpty>}</div>
      </Region>
      {saved.error ? <PageError>{saved.error}</PageError> : null}
    </PageSection>
  );
}

/* ---------------------------------------------------------------- the setting that is not words */

function FloorRow({ value, onChange }: { value: Floor; onChange: ((next: Floor) => Promise<void>) | null }) {
  const saved = useSaved();
  const options = FLOORS.some((one) => one.value === value) ? FLOORS : [...FLOORS, { value, label: effortWord(value) }];
  const label = options.find((one) => one.value === value)!.label;
  return (
    <PageRow title="Lowest effort" description="A thread started below it runs at it." error={saved.error}>
      {onChange ? (
        <>
          <SaveMark state={saved.state} />
          <ChoiceSelect label="Lowest effort" value={value} options={options} onChange={(next) => void saved.run(() => onChange(next))} size="sm" className="w-32" />
        </>
      ) : (
        <span className="text-muted-foreground">{label}</span>
      )}
    </PageRow>
  );
}

/* ---------------------------------------------------------------- what a new master reads */

type Reading = { level: Level; carry: Carry };

const carryWords = (carry: Carry): string =>
  `${carry.kept < carry.lines ? `${carry.kept} of ${count(carry.lines, "line")} whole` : count(carry.lines, "line")}, ${sizeWords(carry)}`;

const SAMPLE_READING: Reading[] = [{ level: { id: "sample", title: "This workspace", environmentId: "", workspaceId: null, work: false }, carry: { text: "-", bytes: 628, cap: 2048, lines: 9, kept: 9 } }];

function CarrySection({ readings, onRead }: { readings: Reading[] | undefined; onRead: (reading: Reading) => void }) {
  const rows = (shown: Reading[]) =>
    shown.map((one) => (
      <PageRow key={one.level.id} title={one.level.title} description={<span className="tabular-nums">{carryWords(one.carry)}</span>} onOpen={() => onRead(one)} openLabel={`What a new master reads in ${one.level.title}`}>
        <OpenCue />
      </PageRow>
    ));
  const shown = readings?.filter((one) => one.carry.text) ?? [];
  return (
    <PageSection title="A new master reads">
      <Region loading={!readings} label="Loading what a new master reads" id="ways:carry" bones={() => <div className="flex flex-col">{rows(SAMPLE_READING)}</div>}>
        <div className="flex flex-col">{shown.length ? rows(shown) : <PageEmpty>Nothing of yours yet</PageEmpty>}</div>
      </Region>
    </PageSection>
  );
}

/** The block itself, as the master's first request holds it: his own words in the order and form it reads them. */
function CarryDialog({ reading, onClose }: { reading: Reading; onClose: () => void }) {
  return (
    <Modal title="What a new master reads" description={reading.level.id === EVERYWHERE ? undefined : `In ${reading.level.title}`} size="md" onClose={onClose}>
      <ModalBody>
        <pre className="font-mono text-xs leading-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{reading.carry.text}</pre>
      </ModalBody>
      <DialogFooter note={<span className="tabular-nums">{sizeWords(reading.carry)}</span>} confirmLabel="Done" onConfirm={() => {}} closeOnConfirm />
    </Modal>
  );
}

/* ---------------------------------------------------------------- what the app noticed */

/**
 * An offered line: the line it would add, the count that earned it and, where the workspace has several parts, the
 * part it is for; Dismiss and Add. One press each; nothing is added by itself, and Add writes that part alone.
 */
function OfferedRow({ offered, part, decide }: { offered: Offered; part: string | null; decide: ((offered: Offered, decision: "add" | "dismiss") => Promise<void>) | null }) {
  const saved = useSaved();
  const busy = saved.state === "saving" || saved.state === "slow";
  return (
    <div data-slot="page-row" className={cn(WORDS_ROW, "flex flex-col gap-2 py-3 @min-[30rem]/aside:flex-row @min-[30rem]/aside:items-center @min-[30rem]/aside:gap-3")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-[13px] leading-5 font-medium [overflow-wrap:anywhere]">{offered.text}</p>
        <p className="text-xs leading-4 text-muted-foreground">{part ? `${offered.why}, for ${part}` : offered.why}</p>
        {saved.error ? <p className="text-xs leading-4 text-destructive">{saved.error}</p> : null}
      </div>
      {decide ? (
        // The ghost's 8px of padding hangs outside the words' edge when the pair sits under them.
        <span className="-ms-2 flex shrink-0 items-center gap-1 @min-[30rem]/aside:ms-0">
          <Button variant="ghost" size="xs" disabled={busy} className="text-muted-foreground" onClick={() => void saved.run(() => decide(offered, "dismiss"))}>
            Dismiss
          </Button>
          <Button variant="secondary" size="xs" disabled={busy} onClick={() => void saved.run(() => decide(offered, "add"))}>
            Add
          </Button>
        </span>
      ) : null}
    </div>
  );
}

const SAMPLE_OFFERED: Offered[] = [
  { id: "a", text: "Start all that can start and queue the rest.", why: "In 5 masters here", reach: "batch", workspaceId: "" },
  { id: "b", text: "Batches here end: land as they finish, gate, release.", why: "The last 3 batches here ended this way", reach: "master", workspaceId: "" },
];
const SAMPLE_FACTS: Fact[] = [
  { id: "first-landing", text: "With a look before them: 41 of 58 builds landed at their first try.", cases: 58, days: 60 },
  { id: "reviews", text: "142 reviewed jobs took a median 2 rounds and 4 minutes a round.", cases: 142, days: 60 },
  { id: "size", text: "The last five batches had 12, 14, 30, 41 and 54 threads.", cases: 5, days: 60 },
];

function NoticedRows({ offered, parts, decide }: { offered: Offered[]; parts: Level[]; decide: ((offered: Offered, decision: "add" | "dismiss") => Promise<void>) | null }) {
  if (!offered.length) return <PageEmpty>Nothing yet</PageEmpty>;
  // With one part the section's place says where a line goes; with several, each row names its own.
  const partOf = (one: Offered): string | null => (parts.length > 1 ? (parts.find((part) => part.workspaceId === one.workspaceId)?.title ?? null) : null);
  return offered.map((one) => <OfferedRow key={one.id} offered={one} part={partOf(one)} decide={decide} />);
}

/** The counted facts of past batches here, as the sentences a master reads: never advice. */
function FactRows({ facts }: { facts: Fact[] }) {
  if (!facts.length) return <PageEmpty>Facts show once eight threads have run here</PageEmpty>;
  return facts.map((fact) => (
    <p key={fact.id + fact.text} data-slot="page-row" className={cn(WORDS_ROW, "py-2.5 text-[13px] leading-5 [overflow-wrap:anywhere]")}>
      {fact.text}
    </p>
  ));
}

/* ---------------------------------------------------------------- the page */

const levelWith = (levels: Level[], id: string): Level => levels.find((level) => level.id === id) ?? levels[0];

export function WaysPage({ ways, adding, onAdded, computer, onOpenMessage }: {
  ways: Ways;
  /** The title line's Add… was pressed: the dialog opens on a new line. */
  adding: boolean;
  onAdded: () => void;
  /** The name of the computer the facts were counted on. */
  computer: string;
  onOpenMessage: (from: NonNullable<PlaybookLine["from"]>, level: Level) => void;
}) {
  const { levels, pages, learned, mayWrite } = ways;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);

  const value = pages.value;
  const everywhere = value?.[EVERYWHERE] ?? null;
  const parts = levels.filter((level) => level.id !== EVERYWHERE);
  const readings: Reading[] = value ? (parts.length ? parts : levels).map((level) => ({ level, carry: carryOf(everywhere, level.id === EVERYWHERE ? null : (value[level.id] ?? null), level.work) })) : [];
  const everywhereLines = everywhere?.lines.length ?? 0;
  const cutOf = (level: Level): number | null => {
    const reading = level.id === EVERYWHERE ? readings[0] : readings.find((one) => one.level.id === level.id);
    return reading ? cutIn(reading.carry, everywhereLines, level.id === EVERYWHERE ? "everywhere" : "here") : null;
  };

  const acts: LineActs | null = mayWrite
    ? {
        edit: (level, line) => setEditing({ level: level.id, line }),
        shift: async (level, line, by) => {
          const page = ways.now()?.[level.id];
          if (page) await ways.write(level, shifted(page, line.id, by));
        },
        move: async (level, line, to) => {
          const now = ways.now() ?? {};
          const refusal = lineRefusal(now[to.id], line.text);
          if (refusal) throw new Error(refusal);
          for (const one of writesOf(now, { text: line.text, reach: line.reach, level: to.id }, { line, level: level.id })) await ways.write(levelWith(levels, one.level), one.page);
        },
        remove: async (level, line, at) => {
          const page = ways.now()?.[level.id];
          if (!page) return;
          await ways.write(level, without(page, line.id));
          const toast = await loadToast();
          toast("Line removed", {
            action: {
              label: "Undo",
              onClick: () => void ways.write(level, restored(ways.now()?.[level.id], line, at)).catch((err: unknown) => toast.error(err instanceof Error ? err.message : String(err))),
            },
          });
        },
      }
    : null;

  const save = async (edit: LineEdit, was?: { line: PlaybookLine; level: string }): Promise<void> => {
    const now = ways.now() ?? {};
    if (!was) return ways.add(levelWith(levels, edit.level), edit.text, edit.reach);
    for (const one of writesOf(now, edit, was)) await ways.write(levelWith(levels, one.level), one.page);
  };
  // A new line starts in the workspace's first part. An offered line names its own part (useWays `decide`).
  const newIn = parts[0] ?? levels[0];
  const decide = mayWrite ? ways.decide : null;
  const facts = learned?.value?.facts.filter((fact) => fact.id !== "now") ?? [];
  const days = facts[0]?.days;
  const dialog: Editing | null = editing ?? (adding ? { level: newIn.id } : null);

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6 p-6 @min-[75rem]/ways:max-w-[68rem] @min-[75rem]/ways:grid-cols-[minmax(0,1fr)_20rem] @min-[75rem]/ways:gap-x-12">
      <div className="@container/page flex min-w-0 flex-col gap-6">
        {pages.error && !value ? (
          <PageError
            action={
              <Button variant="ghost" size="sm" onClick={() => void pages.retry()}>
                Retry
              </Button>
            }
          >
            {pages.error}
          </PageError>
        ) : (
          <>
            {levels.map((level) => (
              <LinesSection key={level.id} level={level} page={value ? (value[level.id] ?? null) : undefined} others={levels.filter((other) => other.id !== level.id)} cut={cutOf(level)} acts={acts} />
            ))}
            <PageSection title="Settings">
              <Region loading={!value} label="Loading settings" id="ways:settings" bones={() => <FloorRow value="high" onChange={null} />}>
                <FloorRow
                  value={floorOf(everywhere)}
                  onChange={mayWrite ? async (next) => void (await ways.write(levels[0], { ...(ways.now()?.[EVERYWHERE] ?? { lines: [] }), floor: next })) : null}
                />
              </Region>
            </PageSection>
          </>
        )}
      </div>
      <aside className="@container/aside flex min-w-0 flex-col gap-6">
        {pages.error && !value ? null : <CarrySection readings={value ? readings : undefined} onRead={setReading} />}
        {learned ? (
          <>
            <PageSection
              title="Noticed here"
              action={
                learned.error && !learned.value ? (
                  <Button variant="ghost" size="sm" onClick={() => void learned.retry()}>
                    Retry
                  </Button>
                ) : undefined
              }
            >
              {learned.error && !learned.value ? (
                <PageError>{learned.error}</PageError>
              ) : (
                <Region loading={!learned.value} label="Loading what was noticed" id="ways:noticed" bones={() => <NoticedRows offered={SAMPLE_OFFERED} parts={[]} decide={null} />}>
                  <NoticedRows offered={learned.value?.offered ?? []} parts={parts} decide={decide} />
                </Region>
              )}
            </PageSection>
            {learned.error && !learned.value ? null : (
              <PageSection title="Before here" description={days ? `The last ${days} days on ${computer}` : undefined}>
                <Region loading={!learned.value} label="Loading what happened here" id="ways:facts" bones={() => <FactRows facts={SAMPLE_FACTS} />}>
                  <FactRows facts={facts} />
                </Region>
              </PageSection>
            )}
          </>
        ) : null}
      </aside>
      {dialog && value ? (
        <LineDialog
          key={dialog.line?.id ?? "new"}
          levels={levels}
          pages={value}
          editing={dialog}
          save={save}
          onClose={() => {
            setEditing(null);
            onAdded();
          }}
          onOpenMessage={onOpenMessage}
        />
      ) : null}
      {reading ? <CarryDialog reading={reading} onClose={() => setReading(null)} /> : null}
    </div>
  );
}

/**
 * The page with its 40px line: Back, its name, and the page's one verb, Add…, for a window that may write. The cover
 * (YourWays.tsx) mounts it over the frame; a preview draws it as it stands.
 */
export function WaysFrame({ ways, computer, close, onOpenMessage }: { ways: Ways; computer: string; close: () => void; onOpenMessage: (from: NonNullable<PlaybookLine["from"]>, level: Level) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label="Your ways" data-your-ways="" className="z-20 col-span-full row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col bg-background text-[13px]">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button autoFocus size="icon-sm" variant="ghost" aria-label="Back from Your ways" onClick={close}>
          <ChevronLeft />
        </Button>
        <BookOpen aria-hidden className="size-3.5 text-muted-foreground" />
        <h2 className="font-medium">Your ways</h2>
        {ways.mayWrite && ways.pages.value ? (
          <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setAdding(true)}>
            Add…
          </Button>
        ) : null}
      </header>
      <div className={cn(PAGE_SCROLLER, "@container/ways")}>
        <WaysPage ways={ways} adding={adding} onAdded={() => setAdding(false)} computer={computer} onOpenMessage={onOpenMessage} />
      </div>
    </section>
  );
}
