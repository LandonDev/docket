import { useEffect, useMemo, useRef, useState } from "react";
import { askTimeline, isOpenAsk, type Ask, type AskPlace } from "@shared/askList";
import { ChevronLeft } from "../../../chrome/icons";
import { JumpList, type JumpItem } from "../../../chrome/JumpList";
import { Region } from "../../../components/bones";
import { ChoiceSelect } from "../../../components/choice-select";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { cn } from "../../../lib/cn";
import { useNow } from "../../../lib/duration";
import { EmptyState } from "../../../surfaces/SurfaceSkeleton";
import { AskDetail } from "./Detail";
import { EditDialog, type AskEdit } from "./EditDialog";
import { backWords, DroppedRow, OpenRow, releaseId, SectionHead, ShippedRow, type AskParts } from "./Rows";
import type { AsksState } from "./store";
import { askMatches, sinceWords } from "./words";

const ALL = "";
const OPEN_ID = "asks-open";
const DROPPED_ID = "asks-dropped";

/** One line where the list cannot be read whole, or is not this window's to read. */
const STATE_WORDS: Partial<Record<AsksState, string>> = {
  offline: "This computer is not answering. Showing the asks last read.",
  old: "This computer needs an update to list asks.",
  denied: "Only your own computers list what you asked for.",
};

export type AsksActions = {
  close(): void;
  openThread(thread: NonNullable<Ask["thread"]>): void;
  /** Still wrong: reopens the ask and tells its thread. */
  wrong(ask: Ask): void;
  /** What is still wrong, typed after the press. */
  note(ask: Ask, said: string): Promise<void>;
  edit(ask: Ask, edit: AskEdit): Promise<void>;
  /** His yes (drop) or no (keep) to a thread's proposal to drop an ask. */
  proposal(ask: Ask, drop: boolean): void;
};

/** A sample of the list, for the bones a first read waits behind. */
const SAMPLE: Ask[] = ["Heard", "Building", "Building", "In review"].map((_, index) => ({
  id: "sample-" + index,
  words: ["Checkout says something went wrong with a full basket", "Search loses focus after one letter", "Show the sow-by month", "Price tags are unreadable in dark mode"][index]!,
  state: (["heard", "building", "building", "review"] as const)[index]!,
  times: 1,
  since: 0,
  saidAt: 0,
  updatedAt: 0,
  steps: [],
  thread: { host: "sample", sessionId: "sample", title: "Catalog polish" },
  place: { key: "sample", name: "Garden", project: { id: "sample", name: "Storefront" } },
}));

/**
 * The page: what he asked for, as a timeline by release. Not out yet first, each state in its order; then each
 * release, newest first, with what shipped in it; then what was dropped. One workspace or all of them, by the
 * picker in its head. An ask opens beside the list, or over it in a narrow window.
 */
export function AsksPage({ asks, state, front, parts, actions, mayPress, initial }: {
  asks: readonly Ask[];
  state: AsksState;
  /** The key of the workspace in front when the page opened: its asks first, where it has any. */
  front?: string;
  parts: AskParts;
  actions: AsksActions;
  mayPress: boolean;
  /** A preview's starting point. */
  initial?: { open?: string; scope?: string; edit?: boolean };
}) {
  const now = useNow(true);
  const places = useMemo(() => {
    const seen = new Map<string, AskPlace>();
    for (const ask of asks) if (ask.place && !seen.has(ask.place.key)) seen.set(ask.place.key, ask.place);
    return [...seen.values()].sort((a, b) => parts.nameOf(a).localeCompare(parts.nameOf(b)));
  }, [asks, parts]);
  const [picked, setScope] = useState<string | null>(initial?.scope ?? null);
  // Until he picks: the workspace in front where it has asks, else every workspace.
  const scope = picked ?? (front && places.some((place) => place.key === front) ? front : ALL);
  const [again, setAgain] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(initial?.open ?? null);
  const [editing, setEditing] = useState<string | null>(initial?.edit ? (initial.open ?? null) : null);
  const [section, setSection] = useState(OPEN_ID);
  const list = useRef<HTMLDivElement>(null);
  const all = scope === ALL;

  const scoped = useMemo(() => asks.filter((ask) => all || ask.place?.key === scope), [asks, all, scope]);
  const repeated = scoped.filter((ask) => ask.times > 1).length;
  const shown = useMemo(() => scoped.filter((ask) => (!again || ask.times > 1) && askMatches(ask, query)), [scoped, again, query]);
  const page = useMemo(() => askTimeline(shown), [shown]);
  const opened = open ? asks.find((ask) => ask.id === open) : undefined;
  const edited = editing ? asks.find((ask) => ask.id === editing) : undefined;
  // An ask that left the list (deleted, merged) closes its pane.
  useEffect(() => {
    if (open && !opened) setOpen(null);
  }, [open, opened]);

  const sections: { id: string; item: JumpItem }[] = [
    ...(page.open.length ? [{ id: OPEN_ID, item: { key: OPEN_ID, label: "Not out yet", trailing: page.open.length } }] : []),
    ...page.releases
      .filter((release) => release.asks.length || release.back)
      .map((release) => ({
        id: releaseId(release),
        item: {
          key: releaseId(release),
          name: release.name || "Shipped",
          label: (
            <span className="flex min-w-0 items-center gap-1.5 tabular-nums">
              {all && release.place ? parts.mark(release.place) : null}
              <span className="truncate">{release.name || "Shipped"}</span>
            </span>
          ),
        },
      })),
    ...(page.dropped.length ? [{ id: DROPPED_ID, item: { key: DROPPED_ID, label: "Dropped", trailing: page.dropped.length } }] : []),
  ];
  const first = sections[0]?.id;
  const jump = (key: string) => {
    setSection(key);
    document.getElementById(key)?.scrollIntoView({ block: "start" });
  };
  const onScroll = () => {
    const box = list.current;
    if (!box) return;
    const top = box.getBoundingClientRect().top + 24;
    let at = sections[0]?.id;
    for (const each of sections) {
      const head = document.getElementById(each.id);
      if (head && head.getBoundingClientRect().top <= top) at = each.id;
    }
    if (at && at !== section) setSection(at);
  };
  const row = { all, now, parts, onOpen: setOpen };
  const still = { all, parts, onOpen: setOpen };
  // One press reopens it, and its pane opens with the field for what is wrong.
  const wrong = (ask: Ask) => {
    setOpen(ask.id);
    actions.wrong(ask);
  };
  const loading = state === "loading" && asks.length === 0;
  const others = edited ? asks.filter((ask) => ask.id !== edited.id && ask.place?.key === edited.place?.key && (isOpenAsk(ask.state) || ask.state === "shipped")) : [];

  return (
    <section aria-label="Asks" data-asks-page="" data-open={opened ? "" : undefined} className="z-20 col-span-full row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col bg-background text-[13px]/5">
      <header className={cn("flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5", opened && "max-[760px]:hidden")}>
        <Button size="icon-sm" variant="ghost" aria-label="Back from Asks" onClick={actions.close}>
          <ChevronLeft />
        </Button>
        <h2 className="me-1 font-medium">Asks</h2>
        {places.length > 1 && (
          <ChoiceSelect
            label="Workspace"
            size="sm"
            className="max-w-52 min-w-0"
            value={scope}
            onChange={setScope}
            options={[{ value: ALL, label: "All workspaces" }, ...places.map((place) => ({ value: place.key, label: parts.nameOf(place) }))]}
          />
        )}
        {asks.length > 0 && (
          <div className="ms-auto flex w-[min(40%,480px)] min-w-0 items-center gap-2 max-sm:order-last max-sm:w-full">
            {repeated > 0 && (
              <Button size="sm" variant="ghost" aria-pressed={again} className="shrink-0 text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground" onClick={() => setAgain(!again)}>
                Said more than once
              </Button>
            )}
            <Input type="search" aria-label="Find an ask" placeholder="Find an ask" className="h-7 min-w-0 flex-1" value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
        )}
      </header>
      {STATE_WORDS[state] ? (
        <p role="status" className={cn("shrink-0 border-b border-border px-3 py-2 text-muted-foreground", opened && "max-[760px]:hidden")}>
          {STATE_WORDS[state]}
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        {sections.length > 1 && (
          <JumpList
            label="Releases"
            active={section}
            onJump={jump}
            className={cn("w-44 shrink-0 overflow-x-hidden overflow-y-auto border-e border-border p-2 max-[960px]:hidden", opened && "max-[1200px]:hidden")}
            groups={[{ label: null, items: sections.map((each) => each.item) }]}
          />
        )}
        <div ref={list} data-all={all ? "" : undefined} onScroll={onScroll} className={cn("asks-list flex min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-3 py-3", opened && "max-[760px]:hidden")}>
          <Region loading={loading} label="Loading asks" snap bones={() => (
            <section className="flex flex-col gap-1">
              <SectionHead id="asks-bones" name="Not out yet" end="Since" columns all={all} />
              <ul className="flex flex-col">{SAMPLE.map((ask) => <OpenRow key={ask.id} ask={ask} current={false} {...row} onOpen={() => {}} />)}</ul>
            </section>
          )}>
            {!loading && scoped.length === 0 ? (
              state === "ready" ? <EmptyState title="No asks yet" line="What you tell a thread to change is listed here, with where it stands." /> : null
            ) : shown.length === 0 ? (
              <p role="status" className="px-2 py-4 text-muted-foreground">No matching asks.</p>
            ) : (
              <div className="flex flex-col gap-5">
                {page.open.length > 0 && (
                  <section className="flex flex-col gap-1">
                    <SectionHead id={OPEN_ID} name="Not out yet" end="Since" columns={first === OPEN_ID} all={all} />
                    <ul className="flex flex-col">{page.open.map((ask) => <OpenRow key={ask.id} ask={ask} current={ask.id === open} {...row} />)}</ul>
                  </section>
                )}
                {page.releases.map((release, index) => {
                  const id = releaseId(release);
                  // The newest release of its workspace: the first of that workspace down the page.
                  const newest = page.releases.findIndex((each) => each.place?.key === release.place?.key) === index;
                  if (!release.asks.length && !release.back) return null;
                  return (
                    <section key={id} className="flex flex-col gap-1">
                      <SectionHead
                        id={id}
                        name={release.name || "Shipped"}
                        note={backWords(release.back)}
                        lead={all && release.place ? parts.mark(release.place) : undefined}
                        end={sinceWords(release.at, now)}
                        columns={first === id}
                        all={all}
                      />
                      <ul className="flex flex-col">{release.asks.map((ask) => <ShippedRow key={ask.id} ask={ask} current={ask.id === open} {...still} newest={newest} onWrong={mayPress ? wrong : undefined} />)}</ul>
                    </section>
                  );
                })}
                {page.dropped.length > 0 && (
                  <section className="flex flex-col gap-1">
                    <SectionHead id={DROPPED_ID} name="Dropped" end="Since" columns={first === DROPPED_ID} all={all} />
                    <ul className="flex flex-col">{page.dropped.map((ask) => <DroppedRow key={ask.id} ask={ask} current={ask.id === open} {...row} />)}</ul>
                  </section>
                )}
              </div>
            )}
          </Region>
        </div>
        {opened && (
          <aside aria-label="Ask" className="flex w-[400px] shrink-0 flex-col overflow-x-hidden overflow-y-auto border-s border-border max-[1360px]:w-[360px] max-[760px]:w-auto max-[760px]:flex-1 max-[760px]:border-0">
            <div className="flex h-9 shrink-0 items-center border-b border-border px-1 min-[761px]:hidden">
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setOpen(null)}>
                <ChevronLeft />
                Asks
              </Button>
            </div>
            <div className="p-4">
              <AskDetail key={opened.id} ask={opened} all={all} now={now} parts={parts} mayPress={mayPress} onThread={actions.openThread} onWrong={wrong} onNote={actions.note} onEdit={(ask) => setEditing(ask.id)} onClose={() => setOpen(null)} onProposal={actions.proposal} />
            </div>
          </aside>
        )}
      </div>
      {edited && (
        <EditDialog
          ask={edited}
          others={others}
          onClose={() => setEditing(null)}
          onSave={(edit) => actions.edit(edited, edit).then(() => setEditing(null))}
        />
      )}
    </section>
  );
}
