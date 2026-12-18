import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { makeFunctionReference } from "convex/server";
import type { ContextChip } from "@shared/work";
import { formatDue, formatStamp, formatTaskDue, formatTime } from "work-kit/views/lib/format";
import { Search, X } from "../../chrome/icons";
import { useTruncated } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { GroupInput, InputGroup } from "../../components/ui/input";
import { ItemButton } from "../../components/ui/item";
import { ROW_PRESS } from "../../components/ui/press";
import { Bones, Region } from "../../components/bones";
import { cn } from "../../lib/cn";
import { registry } from "../../lib/connection";
import { nameInLine } from "../../lib/hostWords";
import { workErrorWords } from "../../lib/workErrorWords";
import { BackTitle } from "../shell/BackTitle";
import { moveBetweenRows } from "../rowKeys";
import { chordKey } from "../../lib/keys";
import { openWorkView, useWorkView, workSwitch } from "../../lib/workSwitch";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { guestsCall, type GuestLinkRow } from "../guests/api";
import { openDocInFiles, openInFiles } from "../files/openFrom";
import { sayError } from "../canvas/frame";
import { readAnswered, type AnsweredForm } from "../msforms/answered";
import { meetingRows, personSourceOf, type MeetingRow } from "@shared/work/meet";
import { readMeetings } from "../meet/data";
import { openScheduling } from "../meet/place";
import { PersonMore } from "./PersonMore";
import { hostFacesFor } from "../mail/boxFaces";
import { Face, HostFacesScope } from "../mail/face";
import { mailTo, writeMail } from "../mail/mailto";
import { refreshLifeos, sessionWaits, useLifeosQuery, type LifeosSession } from "../shell/lifeos";
import { useHostLinkDown } from "../shell/hostLinkDown";
import { retryLink } from "../shell/linkRetry";
import { downOf } from "../shell/lifeosDown";
import { keepPlace, keptPlace } from "../shell/place";
import type { WorkViewProps } from "../views/registry";
import { SEARCH_FIELD } from "../views/searchField";
import { useMinute } from "../tasks/minute";
import { useKeptRows, WindowedRows, type RowPlace } from "../windowed";
import { faceMap, findPeople, linksFor, linkWords, pageIsQuiet, personFor, pictureOf, type DirectoryPerson, type FaceRow, type PageEvent, type PersonPage, type SharedTable } from "./model";

/**
 * The People view of a linked Work workspace (docs/agents/work-people.md):
 * the sector's people from LifeOS, newest contact first, and one person's
 * page: who they are, then what is live with them here (mail, events, the
 * tasks that name them, what is shared with them). Every row opens where
 * that thing already opens. Nothing here sends: Write opens Mail's own
 * composer, whose send is held as always.
 */

// ── Where each workspace's view stands: the list (with its search) or a person's page ──

type Place = { person: string | null; query: string };
const places = new Map<string, Place>();
const placeListeners = new Set<() => void>();
const NOWHERE: Place = { person: null, query: "" };

/** The person's page as the record gave it (lib/workReturn.ts), by workspace, until the view moves off it: a gone one gives way to the list. */
const keptPerson = new Map<string, string>();

/** A workspace's place, first read from the record a window before this one left: the person's page; a search is not kept. */
export function placeOf(workspaceId: string): Place {
  let place = places.get(workspaceId);
  if (!place) {
    place = { ...NOWHERE, person: keptPlace<Place>(workspaceId, "people", { person: "string" }).person ?? null };
    places.set(workspaceId, place);
    if (place.person) keptPerson.set(workspaceId, place.person);
  }
  return place;
}
export function setPlace(workspaceId: string, patch: Partial<Place>): void {
  const place = { ...placeOf(workspaceId), ...patch };
  places.set(workspaceId, place);
  if (place.person !== keptPerson.get(workspaceId)) keptPerson.delete(workspaceId);
  keepPlace(workspaceId, "people", { person: place.person });
  for (const l of placeListeners) l();
}
function usePlace(workspaceId: string): Place {
  return useSyncExternalStore(
    (l) => {
      placeListeners.add(l);
      return () => placeListeners.delete(l);
    },
    () => placeOf(workspaceId),
  );
}

// ── LifeOS reads ──

const useDirectory = (lifeos: LifeosSession, sector: string) => useLifeosQuery<DirectoryPerson[]>(lifeos, "people:directory", { sector });

/** Address to picture, from Mail's own index, so a person has the face Mail gives them. */
function useFaces(lifeos: LifeosSession): ReadonlyMap<string, string> {
  const rows = useLifeosQuery<FaceRow[]>(lifeos, "mail:faces", {});
  const base = (lifeos.client as { url?: string } | null)?.url;
  const value = rows.status === "ready" ? rows.value : undefined;
  return useMemo(() => faceMap(value, base ? `${base}/api/storage/` : null), [value, base]);
}

/** The person's chip, as the composer's `@` makes it. */
export const personChip = (p: { _id: string; name: string }): ContextChip => ({ kind: "person", label: p.name, ref: { at: "lifeos", table: "people", id: p._id } });

// ── The header ──

/** In place of the view's name on a person's page: the way back to the list, then whose page it is. */
export function Title(props: WorkViewProps) {
  const { person } = usePlace(props.workspace.id);
  const directory = useDirectory(props.lifeos, props.sector);
  if (!person) return <span className="font-medium text-foreground">People</span>;
  const name = directory.status === "ready" ? directory.value.find((p) => p._id === person)?.name : undefined;
  return <BackTitle back="People" name={name} onBack={() => setPlace(props.workspace.id, { person: null })} />;
}

/** The list's search; on a page, Write (when they have an address) and Start thread. */
export function Head(props: WorkViewProps) {
  const { person } = usePlace(props.workspace.id);
  const directory = useDirectory(props.lifeos, props.sector);
  // The search and a page's verbs act on what LifeOS read: a session that is down has no list or page under them.
  if (downOf(props.lifeos)) return null;
  if (!person) return <SearchField workspaceId={props.workspace.id} />;
  const who = directory.status === "ready" ? directory.value.find((p) => p._id === person) : undefined;
  if (!who) return null;
  return (
    <div className="flex items-center gap-1">
      <PageVerbs
        canWrite={who.emails.length > 0}
        onWrite={() => {
          writeMail(mailTo(who.emails.slice(0, 1)));
          openWorkView({ workspaceId: props.workspace.id, view: "mail" });
        }}
        onThread={() => props.startThread(personChip(who))}
      />
      <PersonMore lifeos={props.lifeos} person={who} people={directory.status === "ready" ? directory.value : []} onPlace={(id) => setPlace(props.workspace.id, { person: id })} />
    </div>
  );
}

/** A page's two verbs: Write (a new mail to them, in Mail's own composer) when they have an address, and Start thread about them. */
export function PageVerbs({ canWrite, onWrite, onThread }: { canWrite: boolean; onWrite: () => void; onThread: () => void }) {
  return (
    <div className="flex items-center gap-1">
      {canWrite ? (
        <Button variant="ghost" size="sm" onClick={onWrite}>
          Write
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onThread}>
        Start thread
      </Button>
    </div>
  );
}

function SearchField({ workspaceId }: { workspaceId: string }) {
  const { query } = usePlace(workspaceId);
  const input = useRef<HTMLInputElement>(null);
  // "/" puts the caret in the search, as in every list he searches; never while typing elsewhere.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || chordKey(e)) return;
      const at = document.activeElement as HTMLElement | null;
      if (at && (at.tagName === "INPUT" || at.tagName === "TEXTAREA" || at.isContentEditable)) return;
      if (at && at !== document.body && !input.current?.closest('[role="region"]')?.contains(at)) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <InputGroup
      role="search"
      className={SEARCH_FIELD}
      leading={<Search />}
      trailing={
        query ? (
          <Button variant="ghost" size="icon-xs" aria-label="Clear search" onClick={() => setPlace(workspaceId, { query: "" })}>
            <X />
          </Button>
        ) : null
      }
    >
      <GroupInput
        ref={input}
        aria-label="Search people"
        placeholder="Search"
        value={query}
        onChange={(e) => setPlace(workspaceId, { query: e.currentTarget.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (query) setPlace(workspaceId, { query: "" });
            else input.current?.blur();
            e.preventDefault();
          } else if (e.key === "ArrowDown" || e.key === "Enter") {
            const first = document.querySelector<HTMLElement>(`[data-people-list="${CSS.escape(workspaceId)}"] [data-person-row]`);
            if (first) {
              e.preventDefault();
              first.focus();
            }
          }
        }}
      />
    </InputGroup>
  );
}

// ── The body ──

/**
 * A LifeOS read that failed, with Retry: his press asks LifeOS once while the failure stays, Retry spinning in place;
 * an answer starts the live read again (`onBack`), a failure says its own words where the old ones stood. The error is
 * said in Work's words (`workErrorWords`), and LifeOS's raw text (a query name, a request id, a stack) never at all.
 * While the link to the host is down its words are the cause, and Retry waits for the link first (`retryLink`). A
 * failure asks the host's LifeOS status once, so a sign-out it has not yet pushed takes this place with the frame's
 * own Sign in rather than a Retry that cannot help.
 */
function ReadFailed({ title, error, env, session, name, args, onBack }: { title: string; error: string; env: string; session: LifeosSession; name: string; args: Record<string, unknown>; onBack(): void }) {
  const [retrying, setRetrying] = useState(false);
  const [failedAgain, setFailedAgain] = useState(false);
  const linkDown = useHostLinkDown(env);
  useEffect(() => void refreshLifeos(env).catch(() => undefined), [env]);
  const ask = (): Promise<void> | undefined =>
    session.client?.query(makeFunctionReference<"query">(name), args).then(onBack, () => setFailedAgain(true));
  const retry = (): void => {
    setRetrying(true);
    void (linkDown ? retryLink(env).then(ask) : (ask() ?? Promise.resolve())).finally(() => setRetrying(false));
  };
  const host = registry.environment(env)?.name;
  const line = linkDown ?? (failedAgain ? "" : workErrorWords(error, host ? { host: nameInLine(host) } : {}));
  return <EmptyState title={title} line={line || undefined} action={{ label: "Retry", busy: retrying, onClick: retry }} />;
}

/** The view, read anew (its live reads too) once a Retry's own read has answered. */
export function View(props: WorkViewProps) {
  const [round, setRound] = useState(0);
  // A person LifeOS holds no picture of may have one through Outlook on the box, as in Mail (boxFaces.ts).
  return (
    <HostFacesScope value={hostFacesFor(props.env, props.workspace.id, props.sector ?? null)}>
      <PeopleBody key={round} {...props} again={() => setRound((n) => n + 1)} />
    </HostFacesScope>
  );
}

function PeopleBody({ again, ...props }: WorkViewProps & { again(): void }) {
  const workspaceId = props.workspace.id;
  const { person } = usePlace(workspaceId);
  const directory = useDirectory(props.lifeos, props.sector);
  const faces = useFaces(props.lifeos);
  // A page asked for from elsewhere (a sender in Mail, an attendee in Agenda, a sent chip): an id, or an address
  // read against the list once it is here. Taken once, then cleared; an address no one here has is put in the search.
  const wanted = useWorkView();
  const ask = wanted?.workspaceId === workspaceId && wanted.view === "people" ? wanted.person : undefined;
  const rows = directory.status === "ready" ? directory.value : null;
  useEffect(() => {
    if (!ask) return;
    if (ask.includes("@") && !rows) return;
    const found = rows ? personFor(rows, ask) : undefined;
    if (found || !ask.includes("@")) setPlace(workspaceId, { person: found?._id ?? ask });
    else setPlace(workspaceId, { person: null, query: ask });
    openWorkView({ workspaceId, view: "people" });
  }, [ask, rows, workspaceId]);

  // A session that cannot read is the frame's to say (its sign-in or its line), never a second banner here, a kept
  // person's page included: the person stays chosen, and their page comes back once Retry brings the session.
  if (!props.lifeos.client && !sessionWaits(props.lifeos)) return null;
  if (person) return <PersonPageView {...props} person={person} faces={faces} />;
  const failed = props.lifeos.client && directory.status === "failed" ? directory.error : null;
  return (
    // The list's own rows drawn from sample people, so the names neither step sideways nor jump when the list lands.
    <Region loading={failed === null && !(props.lifeos.client && rows)} label="Loading people" bones={() => (
        // Sample people ask no one for a face.
        <HostFacesScope value={null}>
          <PeopleRows workspaceId={workspaceId} shown={SAMPLE_PEOPLE} faces={NO_FACES} at={SAMPLE_NOW} />
        </HostFacesScope>
      )}>
      {failed !== null ? (
        <ReadFailed title="People did not load" error={failed} env={props.env} session={props.lifeos} name="people:directory" args={{ sector: props.sector }} onBack={again} />
      ) : rows ? (
        <PeopleList workspaceId={workspaceId} rows={rows} faces={faces} />
      ) : null}
    </Region>
  );
}

/** What the list's bones are drawn from: five people, three of them heard from lately. */
const SAMPLE_NOW = Date.UTC(2026, 10, 20, 15);
const SAMPLE_PEOPLE: DirectoryPerson[] = [
  { _id: "sample:1", name: "Maya Chen", emails: ["maya.chen@school.edu"], lastAt: SAMPLE_NOW - 3_600_000 },
  { _id: "sample:2", name: "Tom Beck", emails: ["tbeck@ridgeline.org"], lastAt: SAMPLE_NOW - 86_400_000 },
  { _id: "sample:3", name: "Priya Raman", emails: ["priya.raman@harlanvalley.org"] },
  { _id: "sample:4", name: "Luis Ortega", emails: ["lortega@school.edu"], lastAt: SAMPLE_NOW - 5 * 86_400_000 },
  { _id: "sample:5", name: "Dana Whitfield", emails: ["dana@whitfield.net"] },
];
const NO_FACES: ReadonlyMap<string, string> = new Map();

/** Up and down between rows (`moveBetweenRows`, every Work list's); up from the first goes back to the search. */
function rowKeys(e: KeyboardEvent<HTMLElement>): void {
  const list = e.currentTarget;
  if (moveBetweenRows(e, "[data-person-row], [data-page-row]") === null && e.key === "ArrowUp") (list.closest('[role="region"]') ?? document).querySelector<HTMLInputElement>('[role="search"] input')?.focus();
}

export function PeopleList({ workspaceId, rows, faces, now }: { workspaceId: string; rows: readonly DirectoryPerson[]; faces: ReadonlyMap<string, string>; now?: number }) {
  const { query } = usePlace(workspaceId);
  // A push answers the whole directory again: each person who holds what they held stays the same object (M12).
  const kept = useKeptRows(rows, idOfPerson)!;
  const shown = useMemo(() => findPeople(kept, query), [kept, query]);
  const minute = useMinute();
  const at = now ?? minute;
  if (!rows.length) return <EmptyState title="No people" />;
  if (!shown.length) return <EmptyState title="No matches" action={{ label: "Clear search", onClick: () => setPlace(workspaceId, { query: "" }) }} />;
  return <PeopleRows workspaceId={workspaceId} shown={shown} faces={faces} at={at} />;
}

/** The rows themselves, the list's and its bones'. */
function PeopleRows({ workspaceId, shown, faces, at }: { workspaceId: string; shown: readonly DirectoryPerson[]; faces: ReadonlyMap<string, string>; at: number }) {
  return (
    <div role="list" aria-label="People" data-people-list={workspaceId} onKeyDown={rowKeys} className="mx-auto w-full max-w-[720px] px-6 py-5">
      <WindowedRows
        count={shown.length}
        rowHeight={32}
        getKey={(index) => shown[index]!._id}
        sizeKey="work-people-list"
        render={(index, place) => {
          const p = shown[index]!;
          return <PersonRow key={p._id} workspaceId={workspaceId} person={p} picture={pictureOf(p.emails, faces)} stamp={p.lastAt ? formatStamp(p.lastAt, at) : null} place={place} />;
        }}
      />
    </div>
  );
}

const idOfPerson = (p: DirectoryPerson): string => p._id;

/** One person's row, drawn again only when what it shows changed: the minute's tick hands it the same stamp words. */
const PersonRow = memo(function PersonRow({ workspaceId, person: p, picture, stamp, place }: { workspaceId: string; person: DirectoryPerson; picture: string | undefined; stamp: string | null; place: RowPlace }) {
  // A name the row cuts is said whole on its hover and focus, only while it is cut (Today's rule).
  const { ref: cutRef, cut } = useTruncated(p.name);
  return (
    <div role="listitem" {...place}>
      <Tooltip disabled={!cut}>
        <TooltipTrigger
          render={
            <ItemButton data-person-row={p._id} size="xs" onClick={() => setPlace(workspaceId, { person: p._id })} className={cn("-mx-2 h-8 w-[calc(100%+16px)] min-w-0 flex-nowrap gap-2 rounded-md text-[13px]", ROW_PRESS)}>
              <Face name={p.name} picture={picture} address={p.emails[0]} size="row" />
              {/* The face and the name pick the person (the page leads with every address); a long name yields to the date. */}
              <span ref={cutRef} data-person-name className="min-w-0 flex-1 truncate text-foreground">
                {p.name}
              </span>
              {stamp ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{stamp}</span> : null}
            </ItemButton>
          }
        />
        <TooltipContent side="top" align="start">
          {p.name}
        </TooltipContent>
      </Tooltip>
    </div>
  );
});

// ── A person's page ──

/** The host's guest links as last read, by host: one read serves the people he opens one after another. */
const guestLinksKept = new Map<string, { at: number; rows: GuestLinkRow[] }>();
/** How long a read of the guest links serves another person's page before the host is asked again. */
export const GUEST_LINKS_KEEP_MS = 30_000;

/** The guest links the host keeps: read at most once in GUEST_LINKS_KEEP_MS a host; a host that cannot answer lists none (and is asked again next time). */
function useGuestLinks(env: string, person: string): GuestLinkRow[] | null {
  const fresh = (): GuestLinkRow[] | null => {
    const kept = guestLinksKept.get(env);
    return kept && Date.now() - kept.at < GUEST_LINKS_KEEP_MS ? kept.rows : null;
  };
  const [links, setLinks] = useState<{ person: string; rows: GuestLinkRow[] } | null>(() => {
    const rows = fresh();
    return rows ? { person, rows } : null;
  });
  useEffect(() => {
    const rows = fresh();
    if (rows) return void setLinks((was) => (was?.person === person && was.rows === rows ? was : { person, rows }));
    let live = true;
    guestsCall<GuestLinkRow[]>(env, "work.guests.list", {}).then(
      ({ value }) => {
        guestLinksKept.set(env, { at: Date.now(), rows: value });
        if (live) setLinks({ person, rows: value });
      },
      () => live && setLinks({ person, rows: [] }),
    );
    return () => {
      live = false;
    };
  }, [env, person]);
  return links?.person === person ? links.rows : null;
}

/** Tests and Work off: nothing kept. */
export function forgetGuestLinks(): void {
  guestLinksKept.clear();
}
// Work off on every host: no guest link of any host stays kept.
workSwitch.subscribe(() => {
  if (!workSwitch.anyOn()) forgetGuestLinks();
});

const NO_ANSWERS: AnsweredForm[] = [];

/** The job's Microsoft forms they answered, by their addresses. It may take a while (a form not read yet is read first): the section joins the page when it comes. */
function useAnswered(env: string, workspaceId: string, emails: readonly string[] | undefined): AnsweredForm[] {
  const key = emails?.join("\n") ?? "";
  const [got, setGot] = useState<{ key: string; rows: AnsweredForm[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void readAnswered(env, workspaceId, key.split("\n")).then((rows) => {
      if (live) setGot({ key, rows });
    });
    return () => {
      live = false;
    };
  }, [env, workspaceId, key]);
  return got?.key === key ? got.rows : NO_ANSWERS;
}

const NO_MEETINGS: MeetingRow[] = [];

/** Their bookings and the polls they answered in this job, by their addresses: the section joins the page when it comes. */
function useMeetings(env: string, workspaceId: string, emails: readonly string[] | undefined): MeetingRow[] {
  const key = emails?.join("\n") ?? "";
  const [got, setGot] = useState<{ key: string; rows: MeetingRow[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void readMeetings(env, workspaceId, key.split("\n")).then((answer) => {
      if (live) setGot({ key, rows: meetingRows(answer) });
    });
    return () => {
      live = false;
    };
  }, [env, workspaceId, key]);
  return got?.key === key ? got.rows : NO_MEETINGS;
}

function GoneToList({ workspace }: Pick<WorkViewProps, "workspace">) {
  const workspaceId = workspace.id;
  useEffect(() => setPlace(workspaceId, { person: null }), [workspaceId]);
  return <PageBones workspace={workspace} />;
}

function PersonPageView(props: WorkViewProps & { person: string; faces: ReadonlyMap<string, string> }) {
  const directory = useDirectory(props.lifeos, props.sector);
  const row = directory.status === "ready" ? directory.value.find((p) => p._id === props.person) : undefined;
  const name = row?.name;
  const links = useGuestLinks(props.env, props.person);
  // The page is asked of LifeOS once, with the links in hand: asked before them, it was asked twice (no links, then the links).
  // Read anew (its live read too) once a Retry's own read has answered.
  const [round, setRound] = useState(0);
  if (links === null) return <PageBones workspace={props.workspace} />;
  return <PersonPageRead key={round} {...props} directory={directory} name={name} emails={row?.emails} links={links} again={() => setRound((n) => n + 1)} />;
}

function PersonPageRead(
  props: WorkViewProps & { person: string; faces: ReadonlyMap<string, string>; directory: ReturnType<typeof useDirectory>; name: string | undefined; emails: readonly string[] | undefined; links: GuestLinkRow[]; again(): void },
) {
  const { directory, name, links } = props;
  // The links made for them, by the addresses and name the list knows; LifeOS keeps those of this sector and says their titles now.
  const known = props.emails?.join("\n") ?? "";
  const mine = useMemo(() => (name ? linksFor(links, name, Date.now(), known ? known.split("\n") : []) : []), [links, name, known]);
  // LifeOS takes at most 50.
  const shared = useMemo(() => mine.slice(0, 50).map((l) => ({ table: l.source.table, id: l.source.id })), [mine]);
  const page = useLifeosQuery<PersonPage | null>(props.lifeos, "people:page", { id: props.person, sector: props.sector, shared });
  const emails = page.status === "ready" ? page.value?.person.emails : undefined;
  const answered = useAnswered(props.env, props.workspace.id, emails);
  const meetings = useMeetings(props.env, props.workspace.id, emails);
  if (page.status === "failed")
    return <ReadFailed title="This page did not load" error={page.error} env={props.env} session={props.lifeos} name="people:page" args={{ id: props.person, sector: props.sector, shared }} onBack={props.again} />;
  // Held until the links are read too, so the page lands once rather than growing a section.
  if (page.status === "loading" || (directory.status === "loading" && !name)) return <PageBones workspace={props.workspace} />;
  // A page kept from a window before this one whose person is gone: the list, quietly.
  if (!page.value && keptPerson.get(props.workspace.id) === props.person) return <GoneToList workspace={props.workspace} />;
  if (!page.value)
    return <EmptyState title="Not in People here" action={{ label: "Back to People", onClick: () => setPlace(props.workspace.id, { person: null }) }} />;
  return <PersonPageBody {...props} page={page.value} links={mine} answered={answered} meetings={meetings} />;
}

/** A person's page on its way: the page itself drawn from a sample, its head and one section of mail. */
function PageBones({ workspace }: Pick<WorkViewProps, "workspace">) {
  return (
    <Bones label="Loading this page">
      <PersonPageBody workspace={workspace} faces={NO_FACES} page={SAMPLE_PAGE} links={[]} startThread={() => {}} now={SAMPLE_NOW} />
    </Bones>
  );
}

const SAMPLE_PAGE: PersonPage = {
  person: { _id: "sample:1", name: "Maya Chen", notes: "", sectors: [], emails: ["maya.chen@school.edu"], phones: [] },
  mail: [
    { _id: "sample:m1", subject: "Saturday's tournament schedule", snippet: "Here are the brackets for the morning games", lastMessageAt: SAMPLE_NOW - 3_600_000, unread: false },
    { _id: "sample:m2", subject: "Travel forms", snippet: "Can you sign these before Friday", lastMessageAt: SAMPLE_NOW - 2 * 86_400_000, unread: false },
  ],
  coming: [],
  recent: [],
  tasks: [],
  shared: [],
};

/** When an event is: its day and time, or its day alone for one that lasts the day. */
const eventWhen = (e: PageEvent, now: number): string => (e.allDay ? formatDue(e.startsAt, now) : `${formatDue(e.startsAt, now)}, ${formatTime(e.startsAt)}`);

export function PersonPageBody({
  workspace,
  faces,
  page,
  links,
  answered = NO_ANSWERS,
  meetings = NO_MEETINGS,
  startThread,
  now = Date.now(),
}: Pick<WorkViewProps, "workspace" | "startThread"> & { faces: ReadonlyMap<string, string>; page: PersonPage; links: readonly GuestLinkRow[]; answered?: readonly AnsweredForm[]; meetings?: readonly MeetingRow[]; now?: number }) {
  const { person } = page;
  const workspaceId = workspace.id;
  const go = (view: string, target: Record<string, unknown>) => openWorkView({ workspaceId, view, ...target });
  const linkOf = new Map(links.map((l) => [`${l.source.table}:${l.source.id}`, l]));
  const openShared = (table: SharedTable, id: string, title: string) => {
    if (table === "docs") void openDocInFiles(workspaceId, { id, title });
    else if (table === "projects") go("projects", { project: id });
    // A sheet opens in a thread about it.
    else startThread({ kind: "selection", label: title, ref: { at: "lifeos", table: "sheets", id } });
  };
  const openForm = (f: AnsweredForm) =>
    void openInFiles(workspace, { ref: { at: "msform", host: workspace.environmentId, workspaceId, formId: f.formId, tenant: f.tenant }, name: f.title }).catch((err: unknown) => sayError(err, "Couldn't open the form"));
  const asked = page.tasks.filter((t) => t.relation === "asked");
  const waiting = page.tasks.filter((t) => t.relation === "waiting");
  const contact = [...person.emails, ...person.phones];
  // A contact a booking or a poll's answer made: where from, once, under who they are.
  const source = personSourceOf(person);
  return (
    <div onKeyDown={rowKeys} className="mx-auto w-full max-w-[720px] px-6 py-6">
      <header className="flex items-center gap-3">
        <Face name={person.name} picture={pictureOf(person.emails, faces)} address={person.emails[0]} size="page" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-base leading-6 font-semibold tracking-[-0.01em] text-foreground">{person.name}</h1>
          {contact.length ? (
            <p className="truncate text-xs text-muted-foreground">
              {contact.map((c, i) => (
                <span key={c} className="select-text">
                  {c}
                  {i < contact.length - 1 ? ", " : null}
                </span>
              ))}
            </p>
          ) : null}
          {source ? (
            <p data-person-source className="truncate text-xs text-muted-foreground">
              Added from {source.title}, {new Date(source.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </p>
          ) : null}
        </div>
      </header>
      {person.notes.trim() ? <p className="mt-4 max-w-[65ch] text-sm leading-[22px] whitespace-pre-line text-foreground select-text">{person.notes.trim()}</p> : null}
      {/* The page's title names them just above: the line does not again. */}
      {pageIsQuiet(page) && !answered.length && !meetings.length ? <p className="mt-6 text-[13px] text-muted-foreground">Nothing open with them.</p> : null}

      <Section label="Mail" show={page.mail.length > 0}>
        {page.mail.map((m) => (
          <PageRow key={m._id} title={m.subject || "(no subject)"} strong={m.unread} line={m.snippet} trail={formatStamp(m.lastMessageAt, now)} onOpen={() => go("mail", { mail: m._id })} />
        ))}
      </Section>
      <Section label="Coming up" show={page.coming.length > 0}>
        {page.coming.map((e) => (
          <PageRow key={e._id} title={e.title} line={e.location} trail={eventWhen(e, now)} onOpen={() => go("agenda", { event: e._id })} />
        ))}
      </Section>
      <Section label="Asked for by them" show={asked.length > 0}>
        {asked.map((t) => (
          <PageRow key={t._id} title={t.title} trail={t.dueAt !== undefined ? formatTaskDue(t.dueAt, t.dueTimed, now) : undefined} onOpen={() => go("tasks", { task: t._id })} />
        ))}
      </Section>
      <Section label="Waiting on them" show={waiting.length > 0}>
        {waiting.map((t) => (
          <PageRow key={t._id} title={t.title} trail={t.dueAt !== undefined ? formatTaskDue(t.dueAt, t.dueTimed, now) : undefined} onOpen={() => go("tasks", { task: t._id })} />
        ))}
      </Section>
      <Section label="Shared with them" show={page.shared.length > 0}>
        {page.shared.map((s) => {
          const link = linkOf.get(`${s.table}:${s.id}`);
          return <PageRow key={`${s.table}:${s.id}`} title={s.title || "Untitled"} line={link ? linkWords(link.role, link.expiresAt) : undefined} onOpen={() => openShared(s.table, s.id, s.title)} />;
        })}
      </Section>
      <Section label="Past meetings" show={page.recent.length > 0}>
        {page.recent.map((e) => (
          <PageRow key={e._id} title={e.title} line={e.location} trail={eventWhen(e, now)} onOpen={() => go("agenda", { event: e._id })} />
        ))}
      </Section>
      {/* Last: it may come after the page has landed, and grows nothing above it. */}
      <Section label="Answered" show={answered.length > 0}>
        {answered.map((f) => (
          <PageRow key={f.formId} title={f.title} trail={f.at !== null ? formatStamp(f.at, now) : undefined} onOpen={() => openForm(f)} />
        ))}
      </Section>
      {/* Last too, for the same reason: their bookings and the polls they answered, each opening in Scheduling. */}
      <Section label="Meetings set up" show={meetings.length > 0}>
        {meetings.map((m) => (
          <PageRow
            key={m.key}
            title={m.title}
            line={m.line || undefined}
            trail={m.kind === "booking" ? `${formatDue(m.at, now)}, ${formatTime(m.at)}` : formatStamp(m.at, now)}
            onOpen={() => openScheduling(workspaceId, m.kind === "booking" ? { booking: m.id, ...(m.pageId ? { page: m.pageId } : {}) } : { poll: m.id })}
          />
        ))}
      </Section>
    </div>
  );
}

function Section({ label, show, children }: { label: string; show: boolean; children: ReactNode }) {
  if (!show) return null;
  return (
    <section aria-label={label} className="mt-6">
      <h2 className="mb-1 text-xs font-medium text-muted-foreground">{label}</h2>
      <div role="list">{children}</div>
    </section>
  );
}

/**
 * One thing live with them: its title, a muted second line, its time at the end; a press opens it where it lives. A
 * title or line the row cuts is said whole in the row's one tip, on hover and focus, only while one is cut (the list's
 * rule).
 */
function PageRow({ title, line, trail, strong, onOpen }: { title: string; line?: string | undefined; trail?: string | undefined; strong?: boolean; onOpen: () => void }) {
  const { ref: cutRef, cut } = useTruncated(`${title}\n${line ?? ""}`);
  return (
    <div role="listitem">
      <Tooltip disabled={!cut}>
        <TooltipTrigger render={<ItemButton data-page-row="" size="xs" onClick={onOpen} className={cn("-mx-2 min-h-8 w-[calc(100%+16px)] min-w-0 flex-nowrap rounded-md py-1.5 text-[13px]", ROW_PRESS)} />}>
          <span ref={cutRef} className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn("truncate text-foreground", strong && "font-medium")}>{title}</span>
            {line ? <span className="truncate text-xs text-muted-foreground">{line}</span> : null}
          </span>
          {trail ? <span className="mt-0.5 shrink-0 self-start text-xs text-muted-foreground tabular-nums">{trail}</span> : null}
        </TooltipTrigger>
        <TooltipContent side="top" align="start">
          {title}
          {line ? <span className="block">{line}</span> : null}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
