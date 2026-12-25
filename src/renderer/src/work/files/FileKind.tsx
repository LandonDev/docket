import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FileBytes } from "@shared/contract-work-files";
import { isHtmlName } from "@shared/htmlPage";
import { canvasSourcePath, filesPaneWorkspace, type CanvasItem, type CanvasSource } from "@shared/work";
import { RefreshCw } from "../../chrome/icons";
import { useMarkdownMode } from "../../chrome/MarkdownModeToggle";
import { Tip } from "../../components/tip";
import { extOf, kindOfEntry, type FileEntry } from "@shared/work/files";
import { BusyLabel, Button } from "../../components/ui/button";
import { loadToast } from "../../components/ui/toaster";
import { registry } from "../../lib/connection";
import { copyText } from "../../lib/clipboard";
import { draftStore, openUrl } from "../../lib/native";
import { workErrorWords } from "../../lib/workErrorWords";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { jobWorkspaceIdOf } from "../mail/threadJob";
import { ViewSwitch } from "../../surfaces/FileHeader";
import { LivePage, livePagesHere, type LivePageApi } from "../../surfaces/LivePage";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { ItemSkeleton } from "../canvas/ItemBones";
import { registerFlush } from "../canvas/flush";
import type { CanvasBodyProps } from "../canvas/kind";
import { FileSession } from "./fileSession";
import type { TextPlace } from "./textPlace";
import { bytesOfBase64, whenWords } from "./fileText";
import { KindGlyph } from "./KindGlyph";
import { ArchiveList, factsLine, MediaPlay } from "./Preview";
import { hostFrom, useArchive } from "./previews";
import { grantFilePage } from "./livePage";
import { opensInApp } from "./open";
import { useOriginOf } from "./saveAsPort";

/**
 * The file kind's body (docs/agents/work-files.md "The file kind", docs/DESIGN.md "The Files place"): a text or
 * code file in an editor that saves as he types, an HTML file as its live page with that editor behind a switch, a sound with its player, a zip with the list of what it holds,
 * or a file's facts with the ways out of here. It has no bar of
 * its own: the save line under the file's name says where saving stands.
 */

/** The workspace an item's files are asked in: the Files pane's own, else its thread's job. */
const workspaceOf = (owner: string): string | null => {
  const meta = sessionStore.metaOf(owner);
  return filesPaneWorkspace(owner) ?? (meta ? jobWorkspaceIdOf(meta, workspaceStore.getSnapshot().projects) : null);
};

/**
 * Sessions whose body went (another tab chosen, or the tab closed from another window) with words the host has not
 * taken: they stay, with their send for a close and quit and their send on the link's return, until the words land.
 * The body drawn again takes its session back with what waits in it.
 */
const kept = new Map<string, { session: FileSession; off(): void }>();
/** Every kept session let go, its words unsent: a test's window starting clean. */
export function dropKeptSessions(): void {
  for (const k of kept.values()) k.off();
  kept.clear();
}
const keptKey = (env: string, itemId: string, workspaceId: string): string => `${env}\0${itemId}\0${workspaceId}`;

export function Body({ item, source, env, shell }: CanvasBodyProps<undefined>) {
  const workspaceId = workspaceOf(item.sessionId);
  // The kind's line goes to the shell drawn now: a session kept from an earlier body speaks to this one.
  const shellNow = useRef(shell);
  useEffect(() => void (shellNow.current = shell), [shell]);
  const session = useMemo(() => {
    if (!workspaceId) return null;
    // Looked at, not taken: the effect takes it, so a render that is thrown away changes nothing.
    const back = kept.get(keptKey(env, item.id, workspaceId));
    if (back) return back.session;
    const link = registry.linkOf(env);
    const drafts = draftStore();
    return new FileSession(
      {
        request: (method, params) => link.request(method, params),
        saved: (line) => shellNow.current.saved?.(line),
        say: (text) => void loadToast().then((toast) => toast.message(text)),
        copy: copyText,
        ...(drafts ? { drafts } : {}),
      },
      { workspaceId, itemId: item.id, source, name: item.title, holder: env },
    );
    // One session for the item's life: a rename or move re-points it (`follow`, below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env, item.id, workspaceId]);
  // A rename or a move re-points the item (files/moved.ts): the session saves to where the file now lies.
  const sourceKey = JSON.stringify(source);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => session?.follow(source), [session, sourceKey]);
  const view = useSyncExternalStore(session?.subscribe ?? noSubscribe, session?.getSnapshot ?? loadingView);
  // Where he was in the text: a text replaced from the host (a Reload) mounts a new editor, which opens there.
  const place = useRef<TextPlace | null>(null);

  useEffect(() => {
    if (!session || !workspaceId) return;
    const back = kept.get(keptKey(env, item.id, workspaceId));
    if (back?.session === session) {
      kept.delete(keptKey(env, item.id, workspaceId));
      back.off();
    }
    // A session kept from an earlier body shows what waits in it; a new one reads the file.
    if (session.getSnapshot().is === "loading") void session.load();
    else session.shown();
    // A change in the file's folder, and the window coming forward, are when a second writer shows.
    const look = (): void => void session.check();
    const link = registry.linkOf(env);
    const off = link.onPush((push) => {
      if (push.push === "work.files" && push.workspaceId === workspaceId && push.at !== undefined) look();
    });
    // Words typed while the link was down wait here: they go when it opens again.
    const offOpen = link.onOpen(() => void session.reopened());
    window.addEventListener("focus", look);
    // A tab's close waits for what waits here (canvas/flush.ts); words still here after the send (refused, or the file
    // changed under them) fail it, so the close asks before they go.
    const offFlush = registerFlush(
      item.id,
      async () => {
        await session.flush();
        if (session.dirty) throw new Error("Your words are not in the file yet");
      },
      { keeps: !!draftStore() },
    );
    return () => {
      off();
      window.removeEventListener("focus", look);
      if (!session.dirty) {
        offOpen();
        offFlush();
        // A tab can close under the editor, from this window or another: nothing waits, and the session goes.
        return session.dispose();
      }
      // Words the host does not have yet: sent now, and kept sendable (a close, quit, the link's return) until they land.
      offOpen();
      const key = keptKey(env, item.id, workspaceId);
      const settle = (): void => {
        if (session.dirty || kept.get(key) !== mine) return;
        kept.delete(key);
        mine.off();
        session.dispose();
      };
      const offAgain = link.onOpen(() => void session.reopened().then(settle));
      const mine = { session, off: () => (offAgain(), offFlush()) };
      kept.set(key, mine);
      void session.flush().then(settle);
    };
  }, [session, env, workspaceId, item.id]);

  useEffect(() => {
    shell.ready?.(view.is === "text" || view.is === "facts");
    if (view.is === "failed") shell.statusLine({ tone: "failed", word: "This file could not be read", detail: view.error, action: { label: "Retry", run: () => session?.load() } });
    else shell.statusLine(null);
  }, [view, shell, session]);

  // An HTML file is the page it is, with its source behind the header's switch (`TabEnd`).
  const page = isPage(item.title, source);
  const [mode] = useMarkdownMode(modeKey(item, source));
  const origin = useOriginOf(item.id);
  const rev = view.is === "text" ? view.rev : 0;
  const [draft, setDraft] = useState<string | null>(null);
  // His unsaved words as he comes to the page; a text replaced from the host is the file's own.
  useEffect(() => setDraft(mode === "preview" ? (session?.unsaved() ?? null) : null), [session, mode, rev]);
  const pageRef = useCallback((api: LivePageApi | null) => {
    if (api) pages.set(item.id, api);
    else pages.delete(item.id);
  }, [item.id]);

  if (!workspaceId) return <EmptyState title="This file has no workspace" />;
  if (view.is === "loading" || !session) return <ItemSkeleton />;
  if (view.is === "failed") return null;
  const written =
    view.is === "facts" ? (
      <Facts name={item.title} entry={view.entry} why={view.why} env={env} workspaceId={workspaceId} itemId={item.id} source={source} scoped={view.scoped} />
    ) : (
      <Suspense fallback={<ItemSkeleton />}>
        <TextEditor key={view.rev} name={item.title} path={canvasSourcePath(source) ?? item.title} text={view.text} readOnly={view.locked !== null || view.offer === true} onChange={(read) => session.edit(read)} place={place} />
      </Suspense>
    );
  if (!page) return written;
  return (
    <div className="relative min-h-0 flex-1">
      <div className={mode === "preview" ? "absolute inset-0" : BEHIND}>
        <LivePage
          ref={pageRef}
          name={item.title}
          file={JSON.stringify(origin?.file ?? source)}
          place="files"
          grant={() => grantFilePage(env, workspaceId, { source, itemId: item.id }, origin?.file ? { link: origin.folder.copy.link, ref: origin.file } : null)}
          draft={draft}
          version={rev}
          shown={mode === "preview"}
        />
      </div>
      <div className={mode === "source" ? "absolute inset-0 flex min-w-0 flex-col" : `${BEHIND} flex min-w-0 flex-col`}>{written}</div>
    </div>
  );
}

/** The one of the two that is not looked at: kept as it stands, out of sight and reach. */
const BEHIND = "pointer-events-none invisible absolute inset-0";

const isPage = (name: string, source: CanvasSource): boolean => isHtmlName(name) && source.at === "file" && livePagesHere();
/** The same file keeps one choice, here and in the editor's pane. */
const modeKey = (item: CanvasItem, source: CanvasSource): string => canvasSourcePath(source) ?? item.id;
/** The live pages on screen by item, for the header's Reload. */
const pages = new Map<string, LivePageApi>();

/** The header's end for an HTML file: Reload over the page, and Preview or Source. */
export function TabEnd({ item, source }: CanvasBodyProps<undefined>) {
  const [mode, setMode] = useMarkdownMode(modeKey(item, source));
  if (!isPage(item.title, source)) return null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      {mode === "preview" ? (
        <Tip label="Reload">
          <Button variant="ghost" size="icon-sm" aria-label="Reload" className="shrink-0 text-muted-foreground" onClick={() => pages.get(item.id)?.reload()}>
            <RefreshCw />
          </Button>
        </Tip>
      ) : null}
      <ViewSwitch mode={mode} onModeChange={setMode} label="Page view" />
    </div>
  );
}

/** The editor is CodeMirror, which a file shown as its facts never needs: it loads when the first text does. */
const TextEditor = lazy(() => import("./FileTextEditor").then((m) => ({ default: m.FileTextEditor })));

const noSubscribe = (): (() => void) => () => undefined;
const LOADING = { is: "loading" } as const;
const loadingView = (): typeof LOADING => LOADING;

/** A file's facts, for one no editor here shows: what it is, how big, when it changed, and the ways out. */
export function Facts({ name, entry, why, env, workspaceId, itemId, source, scoped }: { name: string; entry: FileEntry | null; why?: string; env: string; workspaceId: string; itemId: string; source: CanvasBodyProps["source"]; scoped?: true }) {
  const kind = kindOfEntry(name).kind;
  const [busy, setBusy] = useState<"app" | "download" | null>(null);
  // One sentence of facts under the header that already names the file: the name is not said again.
  const facts = factsLine({ kind, ...(entry?.size !== undefined ? { size: entry.size } : {}), ...(entry?.changed ? { changed: entry.changed } : {}) }, whenWords);
  // The host is asked only on a press: a facts page drawn with no host (a preview) still draws.
  const link = (): ReturnType<typeof registry.linkOf> => registry.linkOf(env);
  // Its own app can be asked for a file in a library, on the computer it lies on; a download takes its bytes from the disk they are on.
  const origin = useOriginOf(itemId);
  const app = origin?.file ? { copy: origin.folder.copy, source: origin.file }
    : entry?.key.startsWith("lib:") ? { copy: { link: env, place: { kind: "teams" as const } }, source }
    : null;
  const appWay = app && opensInApp(app.copy) ? app : null;
  const cloudOnly = entry?.local === false;
  const run = (what: "app" | "download", fn: () => Promise<void>): void => {
    if (busy) return;
    setBusy(what);
    void fn()
      .catch((err: unknown) => void loadToast().then((toast) => toast.error(what === "app" ? `${name} did not open` : `${name} did not download`, { description: workErrorWords(err) || undefined })))
      .finally(() => setBusy(null));
  };
  const download = async (): Promise<void> => {
    const parts: BlobPart[] = [];
    let version: string | undefined;
    for (let offset = 0; ; ) {
      const got = await link().request<FileBytes>("work.files.read", { workspaceId, ref: source, itemId, offset, length: 4 * 1024 * 1024, ...(version ? { version } : {}) });
      const bytes = bytesOfBase64(got.data);
      parts.push(bytes as BlobPart);
      version = got.version;
      offset += bytes.length;
      if (got.end || bytes.length === 0) break;
    }
    const url = URL.createObjectURL(new Blob(parts));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  // A Drive file no editor here reads (a picked PDF or workbook) has no bytes here: it opens where Drive keeps it.
  const drive = source.at === "google" ? source.fileId : null;
  // A sound is played here and a zip lists what it holds: both read the file where it lies, on a press or as its listing alone.
  const here = entry && !cloudOnly && !drive ? { ...entry, ref: source } : null;
  const sound = here && kind === "audio" ? here : null;
  const zip = here && extOf(name) === "zip" ? here : null;
  const from = useMemo(() => hostFrom(env, workspaceId), [env, workspaceId]);
  const archive = useArchive(zip ? from : null, zip, !!zip, scoped ? itemId : undefined);
  const ways = !entry ? null : drive ? (
    <div className="flex items-center gap-2">
      <Button variant="secondary" size="sm" onClick={() => void openUrl(`https://drive.google.com/file/d/${encodeURIComponent(drive)}/view`)}>
        Open in Drive
      </Button>
    </div>
  ) : (
    <div className="flex items-center gap-2">
      {appWay ? (
        <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => run("app", () => registry.linkOf(appWay.copy.link).request("work.office.filesOpen", { source: appWay.source }).then(() => undefined))}>
          <BusyLabel busy={busy === "app"} label="Open in its app" />
        </Button>
      ) : null}
      {!cloudOnly ? (
        <Button variant={appWay || sound ? "ghost" : "secondary"} size="sm" disabled={busy !== null} onClick={() => run("download", download)}>
          <BusyLabel busy={busy === "download"} label="Download" />
        </Button>
      ) : null}
    </div>
  );
  if (sound)
    return (
      <div data-file-facts="audio" className="flex min-h-0 flex-1 flex-col bg-background">
        <MediaPlay from={from} entry={sound} itemId={itemId} />
        <div className="flex shrink-0 justify-center pb-8">{ways}</div>
      </div>
    );
  const about = (
    <>
      <KindGlyph kind={kind} className="size-10 shrink-0" />
      <div className="flex max-w-md min-w-0 flex-col gap-1">
        {facts ? <p className="text-[13px] leading-5 text-muted-foreground">{facts}</p> : null}
        {why ? <p className="text-[13px] leading-5 text-muted-foreground">{why}</p> : null}
        {entry === null ? <p className="text-[13px] leading-5 text-muted-foreground">It is not where it was.</p> : null}
      </div>
      {ways}
    </>
  );
  if (zip)
    return (
      <div data-file-facts="archive" className="flex min-h-0 flex-1 flex-col items-center overflow-x-hidden overflow-y-auto bg-background">
        <div className="flex shrink-0 flex-col items-center gap-4 px-8 pt-8 pb-4 text-center">{about}</div>
        <ArchiveList view={archive} />
      </div>
    );
  return (
    <div data-file-facts className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-auto bg-background p-8 text-center">
      {about}
    </div>
  );
}
