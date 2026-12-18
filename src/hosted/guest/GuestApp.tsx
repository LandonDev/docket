import { createElement, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@renderer/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/components/ui/empty";
import { Bones } from "@renderer/components/bones";
import { Spinner } from "@renderer/components/ui/spinner";
import { ArrowLeft, RefreshCw } from "@renderer/chrome/icons";
import { Doc, Project, Table } from "@renderer/work/icons";
import { Face } from "@renderer/work/mail/face";
import { projectionLists, type GuestProjection } from "@shared/work/guestProjection";
import { frameFor, frameOf, keptHash } from "./frame";
import { keepOnly, wipeOffline } from "./offline";
import { tellPhone } from "./phone";
import { endWords, modeOf, onPassElsewhere, OpenFailed, openWhenUp, passKey, removedWords, Session, signinArrival, stashSignin, untilDay, type Arrival, type ChildItem, type Failure, type Opened, type Remembered, type Who } from "./session";
import { askedKey, gateApi } from "./gate/api";
import { full, LOST, signinProblem } from "./gate/words";
import { DownloadButton, DownloadLine } from "./Download";
import { GuestBodyBones, HeaderBones, markPage } from "./bones";
import type { GuestDownload } from "@shared/work/guestDownloads";
// The type alone: the sheet stays in its own lazy chunk.

/**
 * The hosted page (architecture §8.6; docs/DESIGN.md "The guest's page"):
 * one 44px line, the item's name, whose it is, what this person can do and
 * until when, the faces of who else is in it and their own; under it the
 * owner's own editor or grid. No
 * sign-in: the address is the key. Nothing here reaches a thread, an agent
 * or any other item, and no control a link may not use is drawn. A project's
 * link shows the project (ProjectPage.tsx); a document or sheet of it opens
 * in place, read only, with the way back in the line.
 */

const DocPage = lazy(() => import("./DocPage").then((m) => ({ default: m.DocPage })));
const SheetPage = lazy(() => import("./SheetPage").then((m) => ({ default: m.SheetPage })));
const ProjectPage = lazy(() => import("./ProjectPage").then((m) => ({ default: m.ProjectPage })));
const DocText = lazy(() => import("./ProjectPage").then((m) => ({ default: m.DocText })));
/** How often an open document of a project is read again: as often as the project itself. */
const READ_EVERY = 15_000;
// The gate of a link that asks who its guest is: a part of its own, fetched only by a page that meets one.
const GuestGate = lazy(() => import("./gate/Gate").then((m) => ({ default: m.GuestGate })));

const GLYPH = { doc: Doc, sheet: Table, project: Project } as const;

const CAN: Record<Opened["role"], string> = { view: "Can view", comment: "Can comment", edit: "Can edit" };

function useScheme(): "light" | "dark" {
  const q = useMemo(() => window.matchMedia("(prefers-color-scheme: dark)"), []);
  const [dark, setDark] = useState(q.matches);
  useEffect(() => {
    const on = () => setDark(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, [q]);
  useEffect(() => void document.documentElement.classList.toggle("theme-light", !dark), [dark]);
  return dark ? "dark" : "light";
}

const renewStore = {
  get: () => sessionStorage.getItem("tc-open-renew"),
  set: (v: string | null) => (v ? sessionStorage.setItem("tc-open-renew", v) : sessionStorage.removeItem("tc-open-renew")),
};

/** What this browser keeps of a guest's link between visits (session.ts `Remembered`); a browser that keeps nothing still opens the page. */
const memoryOf = (linkId: string) => ({
  get: () => {
    try {
      return localStorage.getItem(`tc-guest:${linkId}`);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v) localStorage.setItem(`tc-guest:${linkId}`, v);
      else localStorage.removeItem(`tc-guest:${linkId}`);
    } catch {
      // private browsing: nothing is kept
    }
  },
});

/** One of the browser's own stores under a name; a browser that keeps nothing (private browsing) still opens the page. */
const keptIn = (area: () => globalThis.Storage, name: string) => ({
  get: () => {
    try {
      return area().getItem(name);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v) area().setItem(name, v);
      else area().removeItem(name);
    } catch {
      // nothing is kept
    }
  },
});
/** This tab's session storage, or null where the browser keeps none (private modes that refuse it). */
const tabArea = (): globalThis.Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/**
 * What this page load is to a sign-in (session.ts `signinArrival`), read once: a provider sent the tab back, and the
 * address is put back to the link's own before anything reads it, so the page under it is the page the guest left.
 */
let arrival: Arrival | undefined;
function arrived(): Arrival {
  if (arrival) return arrival;
  arrival = signinArrival(location, tabArea());
  if (arrival.kind === "back") window.history.replaceState(null, "", arrival.address);
  return arrival;
}
/** For a test: the next page reads its address anew. */
export const forgetArrival = (): void => void (arrival = undefined);
/** How the tab leaves for a provider's sign-in; a test's own, since no test leaves. */
export const tab = { leave: (url: string): void => location.assign(url) };

/** This device's pass for a link that asks who its guest is (session.ts `passKey`): every tab of this browser reads the one. */
const passOf = (linkId: string) => keptIn(() => localStorage, passKey(linkId));

/** The line a sign-in that let nobody in leaves on the gate, by what the gate itself offers. */
const signinWords = (why: string | undefined, who: Who): string | undefined => (why === "unverified" || why === "rule" || why === "expired" || why === "failed" ? signinProblem(why, who.gate, who.ways.includes("code")) : undefined);

/** Someone else in the file, as the editor or the grid tells of them. */
export interface Person {
  id: string;
  name: string;
  /** their caret's colour: the ring of their face */
  color: string;
  /**
   * Their own picture, where their sign-in gave one: its address on this origin (`/g/<id>/face/<tag>`), as
   * the service stamped it on their presence. Anything else is not drawn (`ownFace`).
   */
  image?: string | null;
}

/**
 * The one picture this page draws for a person: a face the service serves from this origin. A picture from anywhere
 * else is not a guest's own, and the page's policy would not load it.
 */
export const ownFace = (image: string | null | undefined): string | undefined => (typeof image === "string" && /^\/g\/[A-Za-z0-9_-]{1,40}\/face\/[A-Za-z0-9_-]{16,64}$/.test(image) ? image : undefined);

/** A document's or a sheet's own link: its title is the page's heading. A project's names its screens in its body. */
export const titleTagOf = (kind: Opened["kind"] | undefined): "h1" | "span" => (kind === "doc" || kind === "sheet" ? "h1" : "span");

export function GuestApp() {
  const scheme = useScheme();
  // Before the address is read: a tab come back from a provider is back at its link.
  const [came] = useState(arrived);
  const session = useMemo(() => {
    const mode = modeOf(location.pathname, location.hash);
    return mode.kind === "none" ? null : new Session(mode, location.origin, renewStore, undefined, null, mode.kind === "guest" ? memoryOf(mode.id) : null, mode.kind === "guest" ? passOf(mode.id) : null);
  }, []);
  // `gate`: the link asks who this is, and the gate is drawn (never an end). `over`: an end with words of its own (he removed this person; the link is full).
  const [state, setState] = useState<{ at: "loading" } | { at: "open"; opened: Opened } | { at: "failed"; why: Failure } | { at: "gate"; who: Who } | { at: "over"; words: { title: string; detail: string } }>(
    // A callback this tab never started says so, and opens nothing.
    came.kind === "lost" ? { at: "over", words: LOST } : session ? { at: "loading" } : { at: "failed", why: "gone" },
  );
  // What the sign-in that brought this tab back left for the gate: a line, or a proof held for a name.
  const [signin, setSignin] = useState<{ problem?: string; held?: { ticket: string; taken: boolean } } | undefined>(undefined);
  // The phone's own frame (frame.ts): read before the open takes the ticket from the address.
  const [chrome] = useState(() => frameOf(location.pathname, location.hash));
  const frame = useMemo(() => frameFor(chrome, window), [chrome]);

  // What this browser knew of the link before this visit: read before the open writes over it.
  const [kept] = useState<Remembered | null>(() => session?.remembered() ?? null);
  // A link that is over leaves nothing on this device: the copy an Edit link kept is wiped.
  // Whose page this was when it last opened (the principal the host answered): their copies are the ones wiped.
  const mine = useRef<string | undefined>(undefined);
  const ended = useCallback(() => {
    if (session?.mode.kind === "guest") {
      void wipeOffline(session.mode.id, (session.remembered() ?? kept)?.doc, undefined, mine.current);
      passOf(session.mode.id).set(null);
    }
    // His pass ended (a restart of the host forgets them all): the phone around the page opens the file again.
    if (session?.mode.kind === "owner") tellPhone({ kind: "passEnded" });
    setState({ at: "failed", why: "gone" });
  }, [session, kept]);
  // He took this person off the link: said in its own words, and nothing of theirs stays on this device.
  const whose = useRef<string | undefined>(undefined);
  const removed = useCallback(() => {
    if (session?.mode.kind !== "guest") return;
    void wipeOffline(session.mode.id, (session.remembered() ?? kept)?.doc, undefined, mine.current);
    passOf(session.mode.id).set(null);
    setState({ at: "over", words: removedWords(whose.current ?? (session.remembered() ?? kept)?.owner) });
  }, [session, kept]);
  // Whatever part of the page asked (the open, a renewal, a project's item), `who` draws the gate and `removed` the removed screen.
  useEffect(() => {
    if (!session) return;
    session.onRefused = (err) => {
      if (err.who?.owner) whose.current = err.who.owner;
      if (err.why === "removed") removed();
      else if (err.who) setState({ at: "gate", who: err.who });
    };
    return () => void (session.onRefused = null);
  }, [session, removed]);
  // The tab names the item only while it is open: the gate and an end say nothing of it.
  const [plain] = useState(() => document.title);
  const shut = state.at === "gate" || state.at === "over" || (state.at === "failed" && state.why === "gone");
  useEffect(() => {
    if (shut) document.title = plain;
  }, [shut, plain]);
  // Retry keeps the page that said why in view, its press spinning, until the link answers.
  const [retrying, setRetrying] = useState(false);
  const load = useCallback((again = false) => {
    if (!session) return;
    if (again) setRetrying(true);
    else setState({ at: "loading" });
    // A host that is starting is asked again under the same bones: a start is not an end.
    openWhenUp(() => session.refresh()).then(
      (opened) => {
        // The owner's ticket opens once: it leaves the address as soon as it has.
        if (session.mode.kind === "owner") {
          history.replaceState(null, "", location.pathname + keptHash(chrome));
          tellPhone({ kind: "opened" });
        }
        document.title = opened.title;
        // Open: what a sign-in left to say is said no more, should the gate come again.
        setSignin(undefined);
        setState({ at: "open", opened });
      },
      (err: unknown) => {
        const why = err instanceof OpenFailed ? err.why : "down";
        if (why === "gone") ended();
        // The gate and the removed screen are drawn by `onRefused`, above.
        else if (why !== "who" && why !== "removed") setState({ at: "failed", why });
      },
    ).finally(() => setRetrying(false));
  }, [session, ended, chrome]);
  // The first open. A tab come back from a provider finishes its sign-in first, under the same bones: with a pass
  // the link opens; without, the open meets the gate, which says what the sign-in left.
  const began = useRef(false);
  useEffect(() => {
    if (began.current || came.kind !== "back" || session?.mode.kind !== "guest") return load();
    began.current = true;
    const link = session.mode;
    if (came.code === null) {
      setSignin({ problem: "failed" });
      return load();
    }
    void gateApi(link, location.origin)
      .finish!({ state: came.state, code: came.code })
      .then((got) => {
        if (!got.ok) {
          if (got.why === "gone") return ended();
          if (got.why === "removed") return removed();
          setSignin({ problem: "failed" });
          return load();
        }
        const said = got.value;
        if (said.state === "ok") passOf(link.id).set(said.pass);
        else if (said.state === "removed") return removed();
        else if (said.state === "full") return setState({ at: "over", words: full((session.remembered() ?? kept)?.owner ?? "") });
        else if (said.state === "name" || said.state === "noname") setSignin({ held: { ticket: said.ticket, taken: said.state === "name" } });
        else setSignin({ problem: said.state });
        load();
      });
  }, [load, came, session, ended, removed, kept]);
  // A part of the page was told the link is gone. Under a pass that may be this person's own end (removed, or a rule
  // they no longer fit), which only the open can say: it is asked, and answers the end, the gate or the removed screen.
  const gone = useCallback(() => (session?.mode.kind === "guest" && session.hasPass() ? load() : ended()), [session, load, ended]);
  // The gate, shown: a pass another tab of this browser earned opens this one too.
  const gated = state.at === "gate";
  useEffect(() => {
    if (!gated || session?.mode.kind !== "guest") return;
    return onPassElsewhere(session.mode.id, () => load());
  }, [gated, session, load]);
  // This visitor's own copies alone stay on the device: another person's, or the link's plain ones once it asks who, are dropped.
  const me = state.at === "open" ? state.opened.me : null;
  useEffect(() => {
    if (me) mine.current = me;
    if (me && session?.mode.kind === "guest") void keepOnly(session.mode.id, me, session.remembered()?.doc);
  }, [me, session]);
  const [people, setPeople] = useState<readonly Person[]>([]);
  // A sheet that never came: out of reach, with Retry. (One that has its sheet keeps trying under its own line.)
  const down = useCallback(() => setState({ at: "failed", why: "down" }), []);
  // A project's link: the document or sheet open over the project, and where the screens' controls go in the line.
  const [child, setChild] = useState<(ChildItem & { title: string }) | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The line's first place, before the glyph: a task's way back goes there, where a document's does.
  const [lead, setLead] = useState<HTMLElement | null>(null);
  const back = useCallback(() => setChild(null), []);
  // The project stays under a document or sheet it opened: going back gives the focus to the row that opened it.
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback((item: ChildItem & { title: string }) => {
    opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setChild(item);
  }, []);
  useEffect(() => {
    if (child || !opener.current) return;
    const to = opener.current;
    opener.current = null;
    if (to.isConnected) to.focus();
  }, [child]);
  // A document or sheet the project no longer lists is closed at the page's next read: its socket is already shut.
  const shown = useCallback((p: GuestProjection) => setChild((open) => (open && !projectionLists(p, open.table, open.id) ? null : open)), []);

  // What the link lets this guest download: the open's answer, asked again whenever the window comes forward, so a
  // change he made shows when the guest comes back to the page; a refusal of a download takes the control away at once.
  // The open's own list is drawn in the commit the line is, so nothing in the line moves when it comes; a later answer replaces it.
  const openedNow = state.at === "open" ? state.opened : null;
  const openedRef = useRef(openedNow);
  openedRef.current = openedNow;
  const [asked, setAsked] = useState<{ of: Opened | null; list: readonly GuestDownload[] }>({ of: null, list: [] });
  const downloads = asked.of === openedNow && openedNow ? asked.list : (openedNow?.downloads ?? []);
  const setDownloads = useCallback((list: readonly GuestDownload[]) => setAsked({ of: openedRef.current, list }), []);
  const [downloadFailed, setDownloadFailed] = useState<string | null>(null);
  const sheetOf = useRef<(() => string | null) | null>(null);
  const asksDownloads = session?.mode.kind === "guest" && (openedNow?.kind === "doc" || openedNow?.kind === "sheet");
  useEffect(() => {
    if (!asksDownloads || !session) return;
    const again = (): void => {
      if (document.visibilityState !== "visible") return;
      session.refresh().then(
        (o) => setDownloads(o.downloads ?? []),
        (err: unknown) => (err instanceof OpenFailed && err.why === "gone" ? gone() : undefined),
      );
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [asksDownloads, session, gone, setDownloads]);

  // The page's marks (bones.tsx): what its bones draw, from the link's answer once it has one. Before it, the browser's
  // memory of the link set them (public/scheme.js). Set before paint, so the bones of the next wait are the right ones.
  useLayoutEffect(() => {
    if (openedNow) markPage({ kind: openedNow.kind, role: openedNow.role, download: asksDownloads && downloads.length > 0, noComments: openedNow.comments === false, bare: chrome === "none", opened: true });
  }, [openedNow, asksDownloads, downloads.length, chrome]);

  // A page that will draw no editor is drawn as it is: the frame shows it at once.
  const failed = state.at === "failed" || state.at === "gate" || state.at === "over";
  useEffect(() => {
    if (failed) frame?.drawn({ format: false, find: false, undo: false });
  }, [failed, frame]);

  if (state.at === "failed") return <Ended why={state.why} owner={session?.mode.kind === "owner"} kept={session?.remembered() ?? kept} retry={() => load(true)} retrying={retrying} />;
  if (state.at === "over") return <Over words={state.words} />;
  if (state.at === "gate" && session?.mode.kind === "guest") {
    const link = session.mode;
    return (
      // The gate's part on its way is the page's own bones, as the open's wait was.
      <Suspense fallback={<Opening full={chrome === "full"} />}>
        <GuestGate
          who={state.who}
          api={gateApi(link, location.origin)}
          pass={passOf(link.id)}
          asked={keptIn(() => sessionStorage, askedKey(link.id))}
          onPass={() => load()}
          onGone={ended}
          onRemoved={removed}
          onFull={() => setState({ at: "over", words: full(state.who.owner) })}
          signin={signin ? { held: signin.held, problem: signinWords(signin.problem, state.who) } : undefined}
          onAway={(started) => {
            // The fragment does not come back from a provider: the tab keeps its place under the sign-in's state, then goes.
            const area = tabArea();
            if (!area || !stashSignin(area, started.state, link, location.hash)) return false;
            tab.leave(started.url);
            return true;
          }}
        />
      </Suspense>
    );
  }
  const opened = state.at === "open" ? state.opened : null;
  const TitleTag = titleTagOf(opened?.kind);
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      {chrome === "full" && !opened ? (
        // The line's place while the link is read: its own pieces from a sample, as the HTML's first paint drew them.
        <HeaderBones />
      ) : chrome === "full" && opened ? (
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4 text-[13px]">
          {child ? (
            <Button variant="ghost" size="icon-xs" aria-label={`Back to ${opened.title}`} className="-ms-1.5 text-muted-foreground" onClick={back}>
              <ArrowLeft />
            </Button>
          ) : null}
          {opened.kind === "project" && !child ? <span ref={setLead} data-project-lead className="flex shrink-0 items-center empty:hidden" /> : null}
          <span className="shrink-0 text-muted-foreground">{createElement(GLYPH[child ? (child.table === "docs" ? "doc" : "sheet") : opened.kind], { className: "size-3.5" })}</span>
          <TitleTag className="min-w-0 truncate text-sm font-semibold">{child ? child.title || "Untitled" : opened.title}</TitleTag>
          {opened.owner ? <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{opened.owner}</span> : null}
          {opened.kind === "project" && !child ? <span ref={setSlot} data-project-bar className="flex min-w-0 flex-1 items-center justify-between gap-2" /> : null}
          {opened.name || people.length ? (
            <span className="ms-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {opened.name ? (
                <>
                  <span className="hidden sm:inline">{CAN[opened.role]}</span>
                  <span className="hidden tabular-nums sm:inline">until {untilDay(opened.expiresAt)}</span>
                </>
              ) : null}
              {asksDownloads && downloads.length ? (
                <DownloadButton
                  session={session!}
                  kind={opened.kind === "sheet" ? "sheet" : "doc"}
                  allowed={downloads}
                  sheet={() => sheetOf.current?.() ?? null}
                  onFailed={setDownloadFailed}
                  onOff={() => setDownloads([])}
                  onGone={gone}
                />
              ) : null}
              <Faces people={people} />
              {opened.name ? (
                <span role="img" aria-label={opened.name} title={opened.name} className="grid">
                  <Face name={opened.name} size="bar" />
                </span>
              ) : null}
            </span>
          ) : null}
        </header>
      ) : null}
      {downloadFailed ? <DownloadLine words={downloadFailed} onClose={() => setDownloadFailed(null)} /> : null}
      {/* Where a document is drawn as sheets (DocPage.tsx), the page under the header is their stage, to its edges and its foot. */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-auto has-[.te-pages-stage]:bg-(--stage)">
        {opened ? (
          <Suspense fallback={opened.kind === "project" ? <PageBones /> : <GuestBodyBones />}>
            {opened.kind === "project" ? (
              <>
                <ProjectPage session={session!} opened={opened} slot={slot} lead={lead} hidden={!!child} onOpen={open} onShown={shown} onGone={gone} />
                {child ? <ChildPage key={`${child.table}:${child.id}`} session={session!} item={child} onBack={back} onGone={gone} /> : null}
              </>
            ) : opened.kind === "doc" ? (
              <DocPage key={opened.me} session={session!} opened={opened} scheme={scheme} onGone={gone} onPeople={(here) => setPeople(here.map((p) => ({ id: p.id, name: p.name, color: p.color, image: p.avatarUrl })))} bare={chrome === "none"} frame={frame} />
            ) : (
              <SheetPage key={opened.me} session={session!} opened={opened} onGone={gone} onDown={down} onPeople={setPeople} onSheetOf={(of) => (sheetOf.current = of)} frame={frame} />
            )}
          </Suspense>
        ) : (
          <GuestBodyBones />
        )}
      </main>
    </div>
  );
}

/**
 * A document or sheet of a project's link, read only, asked for with the link's secret and
 * answered only while the project lists it: a document as its text now, read again every 15
 * seconds and when the window comes forward; a sheet on its own socket. One that is gone (it left
 * the project, or the link ended) goes back to the project, or to the end when the link itself is gone.
 */
function ChildPage({ session, item, onBack, onGone }: { session: Session; item: ChildItem; onBack(): void; onGone(): void }) {
  const own = useMemo(() => session.child(item), [session, item]);
  const [got, setGot] = useState<{ opened: Opened } | { failed: true } | null>(null);
  // Retry keeps the failure in view, its press spinning, until the read answers.
  const [retrying, setRetrying] = useState(false);
  // Gone: the link itself may have ended. The project's own answer says which, at once.
  const left = useCallback(() => void session.refresh().then(onBack, (err: unknown) => (err instanceof OpenFailed && err.why === "gone" ? onGone() : onBack())), [session, onBack, onGone]);
  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setGot(null);
      own.refresh().then(
        (opened) => setGot({ opened }),
        // A read that fails after one landed keeps what is shown.
        (err: unknown) => (err instanceof OpenFailed && err.why === "gone" ? left() : quiet ? undefined : setGot({ failed: true })),
      );
    },
    [own, left],
  );
  const retry = (): void => {
    setRetrying(true);
    void own
      .refresh()
      .then(
        (opened) => setGot({ opened }),
        (err: unknown) => (err instanceof OpenFailed && err.why === "gone" ? left() : setGot({ failed: true })),
      )
      .finally(() => setRetrying(false));
  };
  useEffect(() => load(), [load]);
  // Escape goes back to the project, as from a task's page; never from a field, a dialog or a menu that takes it.
  useEffect(() => {
    const listen = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu], [role=listbox]")) return;
      event.preventDefault();
      onBack();
    };
    // Ahead of the hidden project's own keys (a task's page under it listens for Escape too).
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, [onBack]);
  const isDoc = item.table === "docs";
  useEffect(() => {
    if (!isDoc) return;
    const again = () => document.visibilityState === "visible" && load(true);
    const timer = setInterval(again, READ_EVERY);
    window.addEventListener("focus", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", again);
    };
  }, [isDoc, load]);
  if (!got) return <PageBones />;
  if ("failed" in got)
    return (
      <div className="grid flex-1 place-items-center px-6">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{isDoc ? "Couldn't open this document" : "Couldn't open this sheet"}</EmptyTitle>
            <EmptyDescription>Try again in a minute.</EmptyDescription>
          </EmptyHeader>
          {/* The spinner stands in the glyph's place, so the press keeps its width, as the page's own Retry looks. */}
          <Button variant="secondary" size="sm" disabled={retrying} aria-busy={retrying || undefined} onClick={retry}>
            {retrying ? <Spinner aria-hidden /> : <RefreshCw />}
            Retry
          </Button>
        </Empty>
      </div>
    );
  if (got.opened.kind === "sheet") return <SheetPage session={own} opened={got.opened} onGone={left} onDown={() => setGot({ failed: true })} />;
  return <DocText id={item.id} title={got.opened.title} markdown={got.opened.markdown ?? ""} />;
}

/** A project's page on its way, or a document of a project's link (`DocText`): its title and first lines, in sample words. */
function PageBones() {
  return (
    <Bones label="Loading">
      <div className="mx-auto flex w-full max-w-[672px] flex-col gap-3 px-4 pt-6 sm:px-8">
        <h1 className="text-lg font-semibold">Spring league schedule</h1>
        <p className="mt-3 text-sm">Week one</p>
        <p className="text-sm">Games start at six on the north courts, with check-in from a quarter past five at the front desk.</p>
        <p className="text-sm">Bring your own water; the fountains on the second floor are closed this month for repairs.</p>
        <p className="text-sm">Captains confirm their rosters by Thursday.</p>
      </div>
    </Bones>
  );
}

/**
 * Who else is in the file, before the guest's own face: 20px faces lapped 6px over a 2px ring of the page's ground,
 * each ringed in the hue of their caret, three at most and a count after (docs/DESIGN.md "The guest's page"). A person
 * whose own sign-in gave a picture wears it; everyone else their initial.
 */
export function Faces({ people }: { people: readonly Person[] }) {
  if (people.length === 0) return null;
  const shown = people.length > 4 ? people.slice(0, 3) : people;
  const more = people.length - shown.length;
  return (
    <span role="group" aria-label={`Also here: ${people.map((p) => p.name).join(", ")}`} data-guest-faces className="flex shrink-0 items-center">
      {shown.map((p, i) => (
        <span
          key={p.id}
          title={p.name}
          data-person={p.id}
          className={`grid rounded-full [--face-ring:var(--image-outline)] ${i > 0 ? "-ms-1.5 shadow-[0_0_0_2px_var(--background)]" : ""}`}
          style={p.color ? ({ "--face-ring": p.color } as React.CSSProperties) : undefined}
        >
          <Face name={p.name} src={ownFace(p.image)} size="bar" className="outline-[1.5px] -outline-offset-[1.5px] outline-(--face-ring)" />
        </span>
      ))}
      {more > 0 ? <span className="ms-1 tabular-nums">+{more}</span> : null}
    </span>
  );
}

const ENDED: Record<Exclude<Failure, "gone" | "starting">, { title: string; detail: string }> = {
  busy: { title: "Too many tries from here", detail: "Try again in a few minutes." },
  // Says nothing of what was written: the page cannot know whether the last edit reached the item.
  down: { title: "This page cannot be reached right now", detail: "Try again in a minute." },
};

/** The page while its link, or the gate's part, is read: the line's bones and the body's. */
function Opening({ full }: { full: boolean }) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      {full ? <HeaderBones /> : null}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-auto">
        <GuestBodyBones />
      </main>
    </div>
  );
}

/** An end with words of its own and nothing to press: he removed this person, or the link is full. */
export function Over({ words }: { words: { title: string; detail: string } }) {
  return (
    <main className="grid h-dvh place-items-center bg-background px-6 text-foreground">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            <h1>{words.title}</h1>
          </EmptyTitle>
          <EmptyDescription>{words.detail}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </main>
  );
}

export function Ended({ why, owner, kept = null, retry, retrying = false }: { why: Failure; owner: boolean; kept?: Remembered | null; retry(): void; retrying?: boolean }) {
  // A host that is still starting after the wait is out of reach, said as that: never as an end.
  const out = why === "down" || why === "starting";
  const words = out ? ENDED.down : why === "busy" ? ENDED.busy : owner ? { title: "This page has already been opened, or it ran out", detail: "Open it again from Docket." } : endWords(kept);
  return (
    <main className="grid h-dvh place-items-center bg-background px-6 text-foreground">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            <h1>{words.title}</h1>
          </EmptyTitle>
          <EmptyDescription>{words.detail}</EmptyDescription>
        </EmptyHeader>
        {out ? (
          <Button variant="secondary" size="sm" disabled={retrying} aria-busy={retrying || undefined} onClick={retry}>
            {retrying ? <Spinner aria-hidden /> : <RefreshCw />}
            Retry
          </Button>
        ) : null}
      </Empty>
    </main>
  );
}
