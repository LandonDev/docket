import { layoutWords } from "../lib/layoutWords";
import { workspacePathOfSession } from "../lib/projectContext";
import type { SessionMeta } from "../lib/tcserver/types";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { modelLabel } from "../lib/threads/agents";
import { THREAD_LABELS } from "./threads/threadTypes";
import { sameData, useKept } from "../lib/keptValue";
import { Mail } from "../work/icons";
import { useWorkHosts } from "../lib/workSwitch";
import { openResult } from "../lib/search/open";
import { searchFrame, useSearchCatalog } from "../lib/search/bridge";
import { checkoutPairs, permitted, projectResults, type SearchLocation, type WorkResult } from "../lib/search/scope";
import { useWorkResults } from "../lib/search/useWorkResults";
import { modOrCtrl } from "../lib/keys";
import { CircleCheck, File, Folder, FolderLibrary, MessageSquare, Search, StickyNote } from "../chrome/icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { HostGlyph } from "../chrome/HostGlyph";
import { FileTypeIcon } from "../chrome/FileTypeIcon";
import { TypeGlyph } from "./threads/TypeGlyph";
import { MatchText, matchRanges } from "../chrome/MatchText";
import { SearchFiltersMenu } from "../chrome/SearchFiltersMenu";
import { FolderGlyph } from "../chrome/WorkspaceGlyph";
import { OverlayNav } from "../chrome/TitleBar";
import { WindowControls } from "../chrome/WindowControls";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { usePointerHighlight } from "../hooks/usePointerHighlight";
import { GroupInput, InputGroup } from "../components/ui/input";
import { ItemButton } from "../components/ui/item";
import { Facts } from "./settings/hosts/Facts";
import { Spinner } from "../components/ui/spinner";
import {
  flattenGrouped,
  groupHits,
  hitsFromContentMatches,
  hitsFromFileRanks,
  plainSnippet,
  searchConversationTitles,
  searchRecentProjects,
  searchSessionMessages,
  type AppSearchHit,
} from "../lib/appSearch";
import { registry, useEnvironmentStatuses, useEnvironments } from "../lib/connection";
import { usePageEscape } from "../lib/pageEscape";
import type { Environment, EnvironmentStatus } from "../lib/connection/types";
import { hostWords, takesWork } from "@shared/hostState";
import { hostStateNow } from "../lib/hostState";
import {
  browseHits,
  failedDetail,
  failedLine,
  hostTimingWord,
  unsearchedLine,
  hostsMatching,
  mergeCrossHost,
  noteHits,
  parseSearchQuery,
  runCrossHostSearch,
  setQueryToken,
  transcriptHits,
  type HostProgress,
  type SearchHost,
  type SearchSnapshot,
  type ThreadMeta,
} from "../lib/crossHostSearch";
import {
  loadProjectFiles,
  peekProjectFiles,
  subscribeProjectFilesDropped,
  rankProjectFiles,
  recentOpenedFiles,
} from "../lib/fileIndex";
import { listProjectFiles, type ProjectFile } from "../lib/fs";
import { invokeOn } from "../lib/native";
import { loadNotes, peekNotes, type Note } from "../lib/notes";
import { projectName } from "../lib/paths";
import { IS_MAC } from "../lib/platform";
import { pairWorkspaces, partnersOf } from "../lib/projectPairs";
import { looksLikeProject, type RecentProject } from "../lib/recents";
import { searchProject, type OpenFileFn } from "../lib/search";
import { sessionDisplayTitle, type HarnessId } from "../lib/session";
import { environmentOfCwd, hostOfCwd } from "../lib/tcserver/projects";
import { sessionStore } from "../lib/tcserver/store";
import { useWorkspaces } from "../lib/tcserver/workspaces";
import { useWorkspaceNameAt } from "../hooks/useWorkspaceNameAt";
import { EmptyState } from "./SurfaceSkeleton";
import { Region } from "../components/bones";
import { Tip } from "../components/tip";
import { PageError } from "../components/page";
import { Button } from "../components/ui/button";

/**
 * Search over every connected host at once. The field takes the words and
 * three filters beside them (`host:`, `type:`, `project:`), typed, or ticked
 * in the field's filter menu, which writes the same tokens. Each host answers in parallel and its
 * rows land as they come; with two or more hosts paired the footer says how
 * long each took, or that it was skipped. Rows carry the host's mark when more than one host is
 * paired. A filter typed with no words lists its scope instead: the newest
 * threads, recent files, notes and recent projects it holds (`type:note`
 * from the Notes command opens on the notes). Enter opens a row where it
 * lives; ⌘↩ opens it in a new pane.
 * The list never animates: it is read tens of times a day.
 */

type Result = AppSearchHit | WorkResult;

type Props = {
  location?: SearchLocation;
  open: boolean;
  cwd: string;
  /** What the field holds when search opens, e.g. `type:note` from the
   *  Notes command or `type:file` from Find in project. */
  initialQuery?: string;
  recents: RecentProject[];
  focusToken?: number;
  /** The query to open with (Find in project seeds `type:file `). */
  seed?: string | null;
  besideRail?: boolean;
  onClose: () => void;
  onToggleSidebar?: () => void;
  onOpenFile: OpenFileFn;
  /** The same file, in a new editor pane beside the focused one (⌘↩). */
  onOpenFileBeside?: OpenFileFn;
  onOpenSession: (sessionId: string, seq?: number) => void;
  /** The same thread, split beside the focused pane (⌘↩). */
  onOpenSessionBeside?: (sessionId: string, seq?: number, host?: string) => void;
  onOpenProject: (path: string) => void;
  onOpenNote?: (environmentId: string, noteId: string) => void;
};

const TRANSCRIPT_LIMIT = 200;
const NOTE_LIMIT = 50;
const PARTNER_FILES_TTL_MS = 60_000;

/** A partner host's file list, kept a minute so each keystroke does not re-list. */
const partnerFiles = new Map<string, { at: number; files: Promise<ProjectFile[]> }>();
function partnerFileList(host: string, cwd: string): Promise<ProjectFile[]> {
  const key = `${host}\n${cwd}`;
  const cached = partnerFiles.get(key);
  if (cached && Date.now() - cached.at < PARTNER_FILES_TTL_MS) return cached.files;
  const files = listProjectFiles(host, cwd).catch(() => [] as ProjectFile[]);
  partnerFiles.set(key, { at: Date.now(), files });
  return files;
}

/** What Search ranks in memory, as the store holds it at this query. */
function readThreads(open: boolean, query: string) {
  return { open, query, sessions: sessionStore.getSnapshot(), metas: sessionStore.metas() };
}

export function SearchView({
  location: providedLocation,
  open,
  cwd,
  initialQuery,
  recents,
  focusToken = 0,
  seed = null,
  besideRail = false,
  onClose,
  onToggleSidebar,
  onOpenFile,
  onOpenFileBeside,
  onOpenSession,
  onOpenSessionBeside,
  onOpenProject,
  onOpenNote,
}: Props) {
  const frameLocation = searchFrame()?.location;
  const grouped = !!frameLocation;
  const location = providedLocation ?? frameLocation;
  const unified = !!location;
  const catalog = useSearchCatalog();
  const workHosts = useWorkHosts();
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState<ProjectFile[]>(() => unified ? [] : peekProjectFiles(cwd) ?? []);
  const [snapshot, setSnapshot] = useState<StampedSnapshot | null>(null);
  /** Bumped by Retry: a new stamp, so the same words are asked again. */
  const [attempt, setAttempt] = useState(0);

  const filterQuery = grouped ? setQueryToken(query, "host", null) : query;
  const parsed = useMemo(() => parseSearchQuery(filterQuery, unified), [filterQuery, unified]);
  const text = parsed.text;
  const filtered = parsed.hosts !== null || parsed.types !== null || parsed.project !== null;
  const browsing = !text && filtered;
  const [notes, setNotes] = useState<ReadonlyMap<string, Note[]>>(() => new Map());

  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  const multiHost = !grouped && environments.length > 1;
  const matched = useMemo(
    () => hostsMatching(parsed.hosts, environments, IS_MAC),
    [environments, parsed.hosts],
  );
  const workspaces = useWorkspaces();
  const workspaceNameAt = useWorkspaceNameAt();
  // Key the scope by effective permissions and owner, never by heartbeat.
  const access = unified ? JSON.stringify(matched.map(env => {
    const status = statuses.get(env.id);
    return [env.id, grouped && registry.holds(env.id), env.keyId, env.credentialRef, status?.lastHello?.key?.id, status?.lastHello?.environmentId,
      permitted(status), workHosts.has(env.id) && permitted(status, true)];
  })) : "";
  const askedHosts = useMemo(() => unified ? matched.filter(env => (!grouped || registry.holds(env.id)) && permitted(statuses.get(env.id))) : matched,
    [matched, unified, grouped, access]);
  const workAccess = unified && open ? askedHosts.filter(env => workHosts.has(env.id) && permitted(statuses.get(env.id), true)).map(env => env.id).join("\n") : "";
  const work = useWorkResults(parsed, workAccess, access, workspaces, attempt);
  const currentHost = location?.environmentId ?? hostOfCwd(cwd);
  const pairs = useKept(location ? checkoutPairs(catalog, location, cwd) : pairWorkspaces(workspaces), sameData);
  const pairKey = unified ? JSON.stringify(pairs) : "";
  const wants = (kind: "file" | "thread" | "note") => !unified || !parsed.types || parsed.types.includes(kind);
  // A broken link disqualifies partners, never the current Code folder.
  const fileScope = unified && wants("file") && workspaces.some(w =>
    w.id === location.workspaceId && w.environmentId === currentHost && w.kind !== "work");
  const scope = unified ? JSON.stringify([access, currentHost, fileScope, pairKey, parsed.types, parsed.project]) : "";
  // Keep a list only while the same search window, credentials and checkout remain live.
  const scopedFiles = useMemo(() => {
    const cache = new Map<string, { expires: number; list: Promise<ProjectFile[]> }>();
    return (host: string, folder: string) => {
      const key = JSON.stringify([host, folder]);
      const saved = cache.get(key);
      if (saved && saved.expires > Date.now()) return saved.list;
      const list = listProjectFiles(host, folder);
      cache.set(key, { expires: Date.now() + PARTNER_FILES_TTL_MS, list });
      void list.catch(() => cache.delete(key));
      return list;
    };
  }, [access, pairKey, attempt, open]);
  const canSee = (meta: (typeof metas)[number]) => !unified || (!meta.archived && !meta.parentId &&
    (meta.scope !== "work" || (workHosts.has(meta.environmentId) && !parsed.project)));
  // What a host read was asked for: the words, the hosts asked and the project, and the attempt. A snapshot
  // whose stamp differs answers other words (the field changed inside the debounce): its hits, progress and
  // settled state are not read, so Return never opens a hit of the last query and "No results" is never said
  // before these words ran.
  const stamp = `${scope}\n${attempt}\n${text}\n${cwd}\n${askedHosts.map((env) => env.id).join(",")}`;
  const current = snapshot !== null && snapshot.stamp === stamp ? snapshot : null;

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery?.trim() ? `${initialQuery.trim()} ` : "");
    setActive(0);
    setSnapshot(null);
  }, [initialQuery, open]);

  useEffect(() => {
    if (!open) return;
    if (seed) setQuery(seed);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, focusToken, seed]);

  // Its one field is the page: Escape there closes Search.
  usePageEscape(() => onCloseRef.current(), { enabled: open, fields: "close" });

  useEffect(() => {
    if (!open || unified) return;
    if (!looksLikeProject(cwd)) {
      setFiles([]);
      return;
    }
    const cached = peekProjectFiles(cwd);
    if (cached) setFiles(cached);
    let cancelled = false;
    const load = () =>
      void loadProjectFiles(cwd).then((next) => {
        if (!cancelled) setFiles(next);
      });
    load();
    // The host's key changed while the search is open: its file names were another key's (lib/fileIndex.ts).
    const offDropped = subscribeProjectFilesDropped(cwd, () => {
      if (cancelled) return;
      setFiles([]);
      load();
    });
    return () => {
      cancelled = true;
      offDropped();
    };
  }, [cwd, open, unified]);

  // The threads and their loaded transcripts, read when the query changes, not on
  // every push: a streamed frame or a busy master's meta neither rescans memory
  // nor restarts the hosts' search.
  const [held, setHeld] = useState(() => readThreads(open, scope + query));
  if (held.open !== open || held.query !== scope + query) setHeld(readThreads(open, scope + query));
  const { sessions, metas } = held;

  /** The folder to search for files on each asked host: this project here,
   *  its paired copy there. */
  const fileCwdOf = useCallback(
    (host: string): string | null => {
      if (!looksLikeProject(cwd) || (unified && !fileScope)) return null;
      if (host === currentHost) return cwd;
      return partnersOf(pairs, currentHost, cwd).find((m) => m.environmentId === host)?.cwd ?? null;
    },
    [cwd, currentHost, pairs, unified, fileScope],
  );

  // What this window already holds, searched in memory per host: thread
  // titles, the loaded transcripts' blocks, this project's file names and
  // the recent projects. Nothing here waits on a host.
  const memoryHits = useMemo(() => {
    const out = new Map<string, AppSearchHit[]>();
    if (!text) return out;
    for (const env of askedHosts) {
      const host = env.id;
      const rows = metas
        .filter((meta) => meta.environmentId === host && !meta.parentId && !meta.archived && canSee(meta))
        .map((meta) => ({ id: meta.id, cwd: placeCwd(meta), harness: meta.provider as HarnessId, threadType: meta.threadType, title: meta.title, updatedAt: meta.updatedAt }));
      const visible = new Set(rows.map(row => row.id));
      const hits: AppSearchHit[] = wants("thread") ? [
        ...searchConversationTitles(rows, text).map((hit) => ({ ...hit, host })),
        ...searchSessionMessages(
          sessions
            .filter((session) => session.environmentId === host && (!unified || visible.has(session.id)))
            .map((session) => ({
              id: session.id,
              cwd: session.cwd,
              harness: session.harness,
              title: session.title,
              updatedAt: Date.now(),
              blocks: session.blocks,
            })),
          text,
        ).map((hit) => ({ ...hit, host })),
      ] : [];
      if (!unified && host === currentHost && looksLikeProject(cwd)) {
        hits.push(
          ...hitsFromFileRanks(rankProjectFiles(files, text, recentOpenedFiles(cwd), 40)).map((hit) => ({
            ...hit,
            id: `file:${host}:${hit.path}`,
            host,
          })),
        );
      }
      if (unified) hits.push(...projectResults(catalog?.destinations ?? catalog, host, text));
      else hits.push(
        ...searchRecentProjects(recents, text, workspaceNameAt)
          .map((hit) => ({ ...hit, host: environmentOfCwd(hit.path) ?? registry.primaryEnvironmentId }))
          .filter((hit) => hit.host === host),
      );
      out.set(host, hits);
    }
    return out;
  }, [askedHosts, currentHost, cwd, files, metas, recents, sessions, text, workspaceNameAt, catalog, scope]);

  // Every asked host, in parallel: its transcripts (FTS), its copy of the
  // project (contents, and names when it is not this host's), its notes.
  useEffect(() => {
    if (!open || !text) {
      setSnapshot(null);
      return;
    }
    let cancel: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      const hosts: SearchHost[] = matched.map((env) => unified && !askedHosts.includes(env)
        ? { environmentId: env.id, name: env.name, online: false } : searchHost(env, statuses.get(env.id)));
      cancel = runCrossHostSearch({
        hosts,
        onUpdate: (next) => setSnapshot({ ...next, stamp }),
        sources: (host, signal) => {
          const id = host.environmentId;
          const hitsOf = (rows: Parameters<typeof transcriptHits>[1]) =>
            transcriptHits(
              id,
              rows,
              new Map<string, ThreadMeta>(
                rows.flatMap(({ sessionId }) => {
                  const meta = sessionStore.metaOf(sessionId);
                  return meta && meta.environmentId === id && !meta.parentId && canSee(meta)
                    ? [[meta.id, { id: meta.id, cwd: placeCwd(meta), harness: meta.provider as HarnessId, title: meta.title, updatedAt: meta.updatedAt }]]
                    : [];
                }),
              ),
              (sessionId) => (sessionStore.get(sessionId)?.blocks.length ?? 0) > 0,
              sessionDisplayTitle,
            );
          const sources: Promise<AppSearchHit[]>[] = [];
          if (wants("thread")) {
            // The hits of threads this window holds land at once; those of archived ones once the host named their threads.
            const found = invokeOn<{ hits: Parameters<typeof transcriptHits>[1] }>(id, "search_sessions", { query: text, limit: TRANSCRIPT_LIMIT }, { signal }).then(
              ({ hits }) => {
                const held = new Set(hits.map((row) => row.sessionId).filter((sessionId) => sessionStore.metaOf(sessionId)));
                return { now: hitsOf(hits.filter((row) => held.has(row.sessionId))), later: hits.filter((row) => !held.has(row.sessionId)) };
              },
            );
            sources.push(
              found.then(({ now }) => now),
              found.then(({ later }) => sessionStore.namedBy(id, [...new Set(later.map((row) => row.sessionId))]).then(() => hitsOf(later))),
            );
          }
          const fileCwd = fileCwdOf(id);
          if (fileCwd) {
            sources.push(
              searchProject(id, { cwd: fileCwd, query: text }, signal).then((result) =>
                hitsFromContentMatches(result.matches).map((hit) => ({ ...hit, id: `content:${id}:${hit.path}:${hit.line}:${hit.column}`, host: id })),
              ),
            );
            if (unified || id !== currentHost) {
              sources.push(
                (unified ? scopedFiles(id, fileCwd) : partnerFileList(id, fileCwd)).then((list) =>
                  hitsFromFileRanks(rankProjectFiles(list, text, id === currentHost ? recentOpenedFiles(fileCwd) : [], 40)).map((hit) => ({ ...hit, id: `file:${id}:${hit.path}`, host: id })),
                ),
              );
            }
          }
          if (wants("note")) sources.push(
            invokeOn<{ hits: Parameters<typeof noteHits>[1] }>(id, "notes_search", { query: text, limit: NOTE_LIMIT }).then((result) =>
              noteHits(id, result.hits),
            ),
          );
          return sources;
        },
      });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      cancel?.();
    };
    // `statuses` changes on every heartbeat; a host's online state is read
    // when the search starts, which the query's debounce already delays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedHosts, attempt, currentHost, fileCwdOf, open, text, scope]);

  // A browse that may show notes reads each asked, online host's notes: the
  // cache paints at once, the host's answer replaces it. An offline host is
  // skipped, and nothing waits on a host to paint the other kinds.
  const browseNotes = browsing && (parsed.types === null || parsed.types.includes("note"));
  // The asked hosts that are online, as one string: a host coming online
  // reads its notes, a heartbeat that changes nothing does not.
  const onlineHosts = askedHosts
    .filter((env) => isOnline(env, statuses.get(env.id)))
    .map((env) => env.id)
    .join("\n");
  useEffect(() => {
    if (!open || !browseNotes || !onlineHosts) return;
    let cancelled = false;
    const land = (host: string, list: Note[]) => {
      if (!cancelled) setNotes((prev) => new Map(prev).set(access + host, list));
    };
    for (const host of onlineHosts.split("\n")) {
      const cached = unified ? null : peekNotes(host);
      if (cached) land(host, cached);
      void (unified ? invokeOn<Note[]>(host, "notes_list") : loadNotes(host)).then((list) => land(host, list), () => {});
    }
    return () => {
      cancelled = true;
    };
  }, [browseNotes, onlineHosts, open, access]);

  const [listing, setListing] = useState<{ stamp: string; files: Map<string, ProjectFile[]> } | null>(null);
  useEffect(() => {
    if (!open || !browsing || !fileScope) return;
    let cancelled = false;
    for (const { id } of askedHosts) {
      const folder = fileCwdOf(id);
      if (!folder) continue;
      void scopedFiles(id, folder).then(list => {
        if (!cancelled) setListing(prev => ({
          stamp,
          files: new Map(prev?.stamp === stamp ? prev.files : []).set(id, list),
        }));
      }, () => {});
    }
    return () => { cancelled = true; };
  }, [open, browsing, fileScope, askedHosts, fileCwdOf, scopedFiles, stamp]);

  const browsed = useMemo(() => {
    if (!browsing) return null;
    const asked = new Set(askedHosts.map((env) => env.id));
    const rows = browseHits({
      threads: metas
        .filter((meta) => asked.has(meta.environmentId) && !meta.parentId && !meta.archived && canSee(meta))
        .map((meta) => ({ host: meta.environmentId, id: meta.id, cwd: placeCwd(meta), harness: meta.provider as HarnessId, threadType: meta.threadType, title: meta.title, updatedAt: meta.updatedAt })),
      files: unified
        ? [...asked].flatMap(host => {
            const list = listing?.stamp === stamp && listing.files.get(host);
            if (!list) return [];
            const recent = recentOpenedFiles(fileCwdOf(host) ?? cwd);
            const paths = parsed.types?.includes("file") ? recent.concat(list.slice(0, 40).map(file => file.path)) : recent;
            return rankProjectFiles(list, "", paths, 40).map(file => ({ ...file, host }));
          })
        : asked.has(currentHost) && looksLikeProject(cwd)
          ? rankProjectFiles(files, "", recentOpenedFiles(cwd)).map(file => ({ ...file, host: currentHost }))
          : [],
      notes: browseNotes
        ? [...asked].flatMap(host => (notes.get(access + host) ?? []).map((note) => ({ ...note, host })))
        : [],
      projects: unified ? [] : recents
        .map((recent) => ({ host: environmentOfCwd(recent.path) ?? registry.primaryEnvironmentId, path: recent.path }))
        .filter((project) => asked.has(project.host)),
      displayTitle: sessionDisplayTitle,
    });
    if (unified) for (const host of asked) rows.set(host, [...(rows.get(host) ?? []), ...projectResults(catalog?.destinations ?? catalog, host, "")]);
    return rows;
  }, [askedHosts, browseNotes, browsing, currentHost, cwd, files, metas, notes, recents, catalog, listing, stamp]);

  const nativeHits = useMemo(() => {
    if (browsed) {
      const merged = mergeCrossHost(browsed, {
        pairs,
        hostOrder: environments.map((env) => env.id),
        types: parsed.types,
        project: parsed.project,
      });
      return flattenGrouped(groupHits(merged, parsed.types));
    }
    if (!text) return [];
    const combined = new Map<string, AppSearchHit[]>();
    for (const env of askedHosts) {
      combined.set(env.id, [...(memoryHits.get(env.id) ?? []), ...(current?.hits.get(env.id) ?? [])]);
    }
    const merged = mergeCrossHost(combined, {
      pairs,
      hostOrder: environments.map((env) => env.id),
      types: parsed.types,
      project: parsed.project,
    });
    return flattenGrouped(groupHits(merged, parsed.types));
  }, [askedHosts, browsed, current, environments, memoryHits, pairs, parsed.project, parsed.types, text]);

  const hits: Result[] = work.hits.length ? [...nativeHits, ...work.hits] : nativeHits;
  // A late host can insert rows above the highlighted item.
  const [pointed, point] = useState<string | null>(null);
  const selected = unified && pointed ? hits.findIndex(hit => hit.id === pointed) : active;
  const activeHit = hits[selected] ?? null;
  const highlight = (index: number) => {
    point(hits[index]?.id ?? null);
    setActive(index);
  };
  // Words whose read is still out, or not yet started (the debounce): only the in-memory matches stand.
  const searching = work.searching || !!text && (current === null || !current.settled);
  const progress = current?.progress ?? [];

  useEffect(() => {
    setActive(0);
    point(null);
  }, [query]);

  useEffect(() => {
    if (selected < 0 || selected >= hits.length) highlight(0);
  }, [selected, hits.length]);

  const openHit = (hit: Result | null, beside = false) => {
    if (!hit) return;
    if (unified) {
      openResult(hit, beside ? onOpenFileBeside ?? onOpenFile : onOpenFile, onOpenNote, beside ? onOpenSessionBeside : undefined);
      return;
    }
    if (hit.kind === "work") return;
    if (hit.kind === "file") {
      const openFile = beside ? onOpenFileBeside ?? onOpenFile : onOpenFile;
      if (hit.line !== undefined) openFile(hit.path, { line: hit.line, column: hit.column ?? 1 });
      else openFile(hit.path);
    } else if (hit.kind === "content") {
      (beside ? onOpenFileBeside ?? onOpenFile : onOpenFile)(hit.path, { line: hit.line, column: hit.column });
    } else if (hit.kind === "message") {
      (beside ? onOpenSessionBeside ?? onOpenSession : onOpenSession)(hit.sessionId, hit.seq);
    } else if (hit.kind === "conversation") {
      (beside ? onOpenSessionBeside ?? onOpenSession : onOpenSession)(hit.sessionId);
    } else if (hit.kind === "note") {
      onOpenNote?.(hit.host ?? registry.primaryEnvironmentId, hit.noteId);
    } else onOpenProject(hit.path);
    onClose();
  };

  const onQueryKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (unified && event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (hits.length === 0) return;
      highlight((selected + 1) % hits.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (hits.length === 0) return;
      highlight((selected - 1 + hits.length) % hits.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      openHit(activeHit, modOrCtrl(event));
    }
  };

  if (!open) return null;

  const empty = !text && !browsing;
  const noHost = parsed.hosts !== null && matched.length === 0;
  const failed = !searching && !browsing && progress.length > 0 && progress.every((row) => row.state === "failed" || row.state === "skipped");
  const noResults = !searching && !empty && hits.length === 0 && (browsing || current?.settled === true);
  // What the hosts failed to search, said once: in the empty state when nothing matched, else as one red line
  // over the rows it keeps. Either way the timing foot leaves those hosts out.
  const emptyHere = !empty && !noHost && hits.length === 0 && (failed || noResults);
  const missing = browsing ? null : emptyHere ? unsearchedLine(progress) : failedLine(progress);
  const missed = grouped && missing ? "Some results are unavailable." : missing;
  const canRetry = !browsing && failedLine(progress, emptyHere) !== null;
  const retry = () => {
    setAttempt((n) => n + 1);
    focusField();
  };
  const footRows = progress.filter((row) =>
    emptyHere && missed ? row.state === "done" && row.missed === undefined : row.state !== "failed",
  );
  const focusField = () => inputRef.current?.focus();
  const clearFilters = () => {
    setQuery(setQueryToken(setQueryToken(setQueryToken(query, "host", null), "type", null), "project", null));
    focusField();
  };

  return (
    <div
      role="search"
      aria-label="Search"
      data-app-search
      className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
    >
      <div
        className="flex h-10 shrink-0 select-none items-center border-b border-border"
        data-tauri-drag-region="deep"
      >
        {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
        {besideRail ? null : (
          <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
        )}
        <div className="flex min-w-0 flex-1 items-center gap-1 px-3">
          <InputGroup
            className="flex-1"
            leading={<Search />}
            trailing={
              searching ? (
                <Spinner aria-label="Searching" className="me-1.5 size-3.5 text-muted-foreground" />
              ) : null
            }
          >
            <GroupInput
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onQueryKeyDown}
              placeholder={multiHost ? "Search every host…" : "Search everything…"}
              aria-label="Search"
              aria-controls="app-search-results"
              aria-activedescendant={activeHit ? `app-search-hit-${selected}` : undefined}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              data-tauri-drag-region="false"
              className="select-text"
            />
          </InputGroup>
          <SearchFiltersMenu
            unified={unified}
            query={filterQuery}
            onQueryChange={setQuery}
            environments={grouped ? [] : environments}
            cwd={cwd}
            onClosed={focusField}
          />
        </div>
        {!IS_MAC ? <WindowControls /> : null}
      </div>

      <div
        ref={lockOverscroll}
        data-search-results
        // The rows' glyph and words on the field's columns: 12px in, as the
        // field's box, then the same 1px edge and 10px inset (ItemButton's
        // border, px-2.5) to the glyph and 8px to the words.
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-none px-3 py-1"
      >
        {work.issue && !noHost ? <p role="status" className="px-2.5 py-1 text-xs text-muted-foreground">{work.issue}</p> : null}
        {empty ? null : noHost ? (
          <EmptyState
            title={`No host named ${parsed.hosts?.join(", ") ?? ""}`}
            action={{ label: "Clear filters", onClick: clearFilters }}
          />
        ) : failed && hits.length === 0 ? (
          <EmptyState
            title={grouped ? "Search unavailable" : "No host answered"}
            line={missed ?? undefined}
            action={canRetry ? { label: "Retry", onClick: retry } : undefined}
          />
        ) : noResults ? (
          // A host that never searched is said first: "No results" alone would claim it had nothing.
          <EmptyState
            title="No results"
            line={missed || (filtered ? "Filters are narrowing this search" : undefined)}
            action={canRetry ? { label: "Retry", onClick: retry } : filtered ? { label: "Clear filters", onClick: clearFilters } : undefined}
          />
        ) : (
          // Hits on their way: result rows from a sample until the first host answers.
          <Region key={unified ? stamp : undefined} loading={searching && hits.length === 0} label="Searching" bones={SampleResultRows}>
            {searching && hits.length === 0 ? null : missed ? (
              <MissedLine words={missed} detail={grouped ? null : failedDetail(progress)} onRetry={retry} />
            ) : null}
            {searching && hits.length === 0 ? null : (
              <ResultList
                hits={hits}
                active={selected}
                query={text}
                showHost={multiHost}
                environments={environments}
                onActive={highlight}
                onOpen={openHit}
              />
            )}
          </Region>
        )}
      </div>

      {unified && activeHit ? <ResultPreview hit={activeHit} computer={grouped ? undefined : environments.find(env => env.id === activeHit.host)?.name} /> : null}
      {multiHost && !empty && footRows.length > 0 ? <HostFooter progress={footRows} /> : null}
    </div>
  );
}

/** The sample's hits: a title and its place, as the rows read. Nobody reads the words; their lengths give the bones a page of hits. */
const SAMPLE_HITS: readonly { title: string; meta: string }[] = [
  { title: "Plan the gateway's next pass", meta: "Docket" },
  { title: "paths.ts", meta: "src/main/server" },
  { title: "Why the tunnel's port moved", meta: "The box" },
  { title: "releases.md", meta: "docs/agents" },
  { title: "Trim the rail", meta: "Docket" },
  { title: "Answer the open review", meta: "Tracker" },
];

/** Result rows written out from the sample, in ResultList's row (28px, the glyph on the field's column, the title,
 *  its place): the list itself reads the window's workspaces and takes keys, so it is not drawn here. */
function SampleResultRows() {
  return (
    <div data-search-skeleton>
      {SAMPLE_HITS.map((hit) => (
        <ItemButton key={hit.title} tabIndex={-1} size="xs" data-skeleton-row className="h-7 flex-nowrap gap-2 rounded-md px-2.5 py-0 text-left transition-none">
          <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">
            {/* One glyph for every kind: a file's icon is drawn late, and its block is the same 16px. */}
            <MessageSquare className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{hit.title}</span>
          <span className="min-w-0 max-w-[45%] truncate text-xs text-muted-foreground">{hit.meta}</span>
        </ItemButton>
      ))}
    </div>
  );
}

type StampedSnapshot = SearchSnapshot & { stamp: string };

/** What the hosts failed to search while some rows stand: one red line over them on the rows' words edge (the
 *  1px edge and 10px in), Retry at its end, the hosts' own text on hover alone. */
function MissedLine({ words, detail, onRetry }: { words: string; detail: string | null; onRetry: () => void }) {
  return (
    <div data-search-missed className="border border-transparent px-2.5">
      <PageError
        className="py-0"
        action={
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Retry
          </Button>
        }
      >
        {detail ? (
          <Tip label={<span className="min-w-0 break-words">{detail}</span>}>
            <span>{words}</span>
          </Tip>
        ) : (
          words
        )}
      </PageError>
    </div>
  );
}

function isOnline(env: Environment, status: EnvironmentStatus | undefined): boolean {
  // This machine's own server answers on the loopback socket whatever the
  // registry says about it; a saved host is online while its socket is open.
  if (env.id === registry.primaryEnvironmentId) return true;
  return status?.transport === "open";
}

/** A host as the search asks it: online while its link is open and its one state takes work (the box may know it
 *  asleep or gone first), else skipped in that state's words (src/shared/hostState.ts). */
function searchHost(env: Environment, status: EnvironmentStatus | undefined): SearchHost {
  const state = hostStateNow(env.id);
  const away = state !== null && !takesWork(state.link);
  if (isOnline(env, status) && (!away || env.id === registry.primaryEnvironmentId)) return { environmentId: env.id, name: env.name, online: true };
  const said = away ? hostWords(state) : null;
  return { environmentId: env.id, name: env.name, online: false, ...(said?.word ? { words: { word: said.word, sentence: said.sentence } } : {}) };
}

/** Each host at the foot: its name, then 4px on its time muted, or "offline". A host that failed is not here:
 *  the red line over the rows, or the empty state, says it once, with Retry. A 28px line that
 *  wraps between hosts (never inside one), so no host is cut off the end. */
export function HostFooter({ progress }: { progress: HostProgress[] }) {
  return (
    <div
      aria-label="Hosts searched"
      className="flex min-h-7 shrink-0 items-center border-t border-border px-3 py-1 text-xs text-muted-foreground tabular-nums"
    >
      {/* One comma run, never hosts set apart by space alone. */}
      <Facts
        parts={progress.map((row) => (
          <span key={row.environmentId} data-host-state={row.state} className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-foreground">{row.name}</span>
            <span>{hostTimingWord(row)}</span>
          </span>
        ))}
      />
    </div>
  );
}

function ResultList({
  hits,
  active,
  query,
  showHost,
  environments,
  onActive,
  onOpen,
}: {
  hits: Result[];
  active: number;
  query: string;
  showHost: boolean;
  environments: Environment[];
  onActive: (index: number) => void;
  onOpen: (hit: Result, beside?: boolean) => void;
}) {
  const { activeRef, onMouseMove, onRowEnter } = usePointerHighlight<HTMLButtonElement>({ active, items: hits, onActive });

  const nameOf = (id: string): string => environments.find((env) => env.id === id)?.name ?? id;
  const workspaceNameAt = useWorkspaceNameAt();

  return (
    <div
      id="app-search-results"
      role="listbox"
      aria-label="Search results"
      onMouseMove={onMouseMove}
    >
      {hits.map((hit, index) => {
        const highlighted = index === active;
        const row = rowCopy(hit, query, workspaceNameAt);
        return (
          <ItemButton
            key={hit.id}
            ref={highlighted ? activeRef : undefined}
            role="option"
            aria-selected={highlighted}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => onRowEnter(index)}
            onClick={(event) => onOpen(hit, modOrCtrl(event))}
            size="xs"
            id={`app-search-hit-${index}`}
            data-kind={hit.kind}
            data-search-row
            className={`h-7 flex-nowrap gap-2 rounded-md px-2.5 py-0 text-left transition-none ${highlighted ? "bg-muted" : ""}`}
          >
            <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">
              {row.icon}
            </span>
            <span className={`${row.snippet ? "min-w-1/2" : "min-w-0"} flex-1 truncate text-[13px] text-foreground`}>{row.title}</span>
            {row.meta ? (
              <span
                className={`min-w-0 max-w-[45%] truncate text-xs text-muted-foreground ${row.mono ? "font-mono" : ""}`}
              >
                {row.meta}
              </span>
            ) : null}
            {(hit.kind === "file" || hit.kind === "content" || hit.kind === "message") && hit.more ? (
              <span data-more className="shrink-0 text-xs text-muted-foreground tabular-nums">
                +{hit.more} more
              </span>
            ) : null}
            {showHost && hit.host ? (
              <HostMark
                environmentId={hit.host}
                name={nameOf(hit.host)}
                newer={hit.kind === "file" || hit.kind === "content" ? hit.newer : undefined}
                alsoOn={hit.kind === "file" || hit.kind === "content" ? hit.alsoOn?.map(nameOf) : undefined}
              />
            ) : null}
          </ItemButton>
        );
      })}
    </div>
  );
}

/** The folder a thread's row is named and filtered by: its own, or its repo's where the repo is the project. */
function placeCwd(meta: SessionMeta): string {
  if (!layoutWords().repoIsProject || !(meta.projectId || meta.workspaceId)) return meta.cwd;
  return workspacePathOfSession(meta, workspaceStore.getSnapshot());
}

/** The host's glyph (chrome/HostGlyph.tsx), its name on hover. A file that
 *  two hosts hold says it is the newer copy and names the other on hover. */
export function HostMark({
  environmentId,
  name,
  newer,
  alsoOn,
}: {
  environmentId: string;
  name: string;
  newer?: boolean;
  alsoOn?: string[];
}) {
  const also = alsoOn && alsoOn.length > 0 ? `${name}, also on ${alsoOn.join(", ")}` : undefined;
  return (
    <span data-host-mark className="flex shrink-0 items-center gap-2 ps-1 text-xs text-muted-foreground">
      <HostGlyph environmentId={environmentId} title={also} />
      {newer ? <span>newer</span> : null}
    </span>
  );
}

/** `snippet`: the title is a matched excerpt and the meta the thread it is from, so the title keeps at least half the row. */
type RowCopy = { icon: ReactNode; title: ReactNode; meta: string; mono: boolean; snippet?: true };

/** A snippet whose first match lies past its opening words starts a few words before it, after "…", so the
 *  matched words hold the row's room before the thread's title beside it does. */
const MATCH_LEAD = 12;
const MATCH_KEEP = 24;
export function leadToMatch(text: string, query: string): string {
  const start = matchRanges(text, { query })[0]?.[0] ?? 0;
  if (start <= MATCH_KEEP) return text;
  const space = text.indexOf(" ", start - MATCH_LEAD);
  const from = space >= 0 && space < start ? space + 1 : start - MATCH_LEAD;
  return `…${text.slice(from)}`;
}

/** `workspaceNameAt`: the rail's name for a workspace's folder, so a row names a workspace as the rail does
 *  and a folder no workspace is by its own name. */
function rowCopy(hit: Result, query: string, workspaceNameAt: (path: string) => string | null): RowCopy {
  if (hit.kind === "work") {
    const Icon = hit.hit.kind === "mail" ? Mail : hit.hit.kind === "task" ? CircleCheck : hit.hit.kind === "project" ? Folder : hit.hit.kind === "made" ? FolderLibrary : File;
    // A resource found by a word inside it shows those words, as a thread's message does, and its title beside them.
    const inside = hit.hit.kind === "made" && hit.hit.snippet && !matchRanges(hit.hit.title, { query }).length ? plainSnippet(hit.hit.snippet) : "";
    if (inside) return { icon: <Icon className="size-3.5" />, title: <MatchText text={leadToMatch(inside, query)} query={query} />, meta: hit.hit.title, mono: false, snippet: true };
    return { icon: <Icon className="size-3.5" />, title: <MatchText text={hit.hit.title} query={query} />, meta: hit.workspace.name, mono: false };
  }
  if (hit.kind === "conversation") {
    return {
      icon: <TypeGlyph type={hit.threadType} className="size-3.5" />,
      title: <MatchText text={hit.title} positions={hit.positions} />,
      meta: workspaceNameAt(hit.cwd) ?? projectName(hit.cwd),
      mono: false,
    };
  }
  if (hit.kind === "message") {
    const notes = hit.role === "notes";
    return {
      icon: notes ? <StickyNote className="size-3.5" /> : <MessageSquare className="size-3.5" />,
      title: <MatchText text={leadToMatch(plainSnippet(hit.preview), query) || hit.title} query={query} />,
      meta: hit.title,
      mono: false,
      snippet: true,
    };
  }
  if (hit.kind === "file") {
    const slash = hit.relative.lastIndexOf("/");
    const folder = slash > 0 ? hit.relative.slice(0, slash) : "";
    const meta = hit.line === undefined ? folder : folder ? `${folder}:${hit.line}` : `line ${hit.line}`;
    return {
      icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
      title: <MatchText text={hit.name} positions={namePositions(hit)} />,
      meta,
      mono: true,
    };
  }
  if (hit.kind === "content") {
    return {
      icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
      title: <MatchText text={hit.preview} query={query} />,
      meta: `${hit.relative}:${hit.line}`,
      mono: true,
    };
  }
  if (hit.kind === "note") {
    return {
      icon: <StickyNote className="size-3.5" />,
      title: <MatchText text={leadToMatch(plainSnippet(hit.preview), query) || hit.title} query={query} />,
      meta: hit.preview ? hit.title : "",
      mono: false,
      snippet: true,
    };
  }
  // The match was made on the folder's name; under the workspace's own name the typed words are marked instead.
  const name = "target" in hit ? hit.name : workspaceNameAt(hit.path);
  return {
    icon: <FolderGlyph path={hit.path} className="size-3.5 shrink-0" mascotClassName="size-3 shrink-0" />,
    title: name === null || name === hit.name ? <MatchText text={hit.name} positions={hit.positions} /> : <MatchText text={name} query={query} />,
    // A path is never on screen; the row's host mark names the computer where more than one answers.
    meta: "",
    mono: false,
  };
}

function namePositions(hit: {
  name: string;
  relative: string;
  positions: number[];
}) {
  const offset = Math.max(0, hit.relative.length - hit.name.length);
  return hit.positions
    .map((index) => index - offset)
    .filter((index) => index >= 0 && index < hit.name.length);
}

// Only text already in this result. Selection never opens a pane or loads a thread.
function ResultPreview({ hit, computer }: { hit: Result; computer?: string }) {
  const meta = hit.kind === "conversation" || hit.kind === "message" ? sessionStore.metaOf(hit.sessionId) : null;
  const thread = meta?.environmentId === hit.host && meta;
  const model = thread && modelLabel(thread.provider, thread.model);
  const kind = thread && (thread.isMaster ? "Master" : THREAD_LABELS[thread.threadType ?? "chat"]);
  const identity = kind ? kind + (model ? " with " + model : "") : null;
  const title = hit.kind === "work" ? hit.hit.title : "title" in hit ? hit.title : hit.name;
  const detail = hit.kind === "work" ? hit.hit.snippet || hit.hit.detail || hit.hit.chip?.excerpt :
    "preview" in hit ? plainSnippet(hit.preview) : "relative" in hit ? hit.relative : null;
  const byline = computer ? (identity ? identity + " on " + computer : computer) : identity;
  if (!byline && (!detail || detail === title)) return null;
  return (
    <section aria-label="Preview" className="shrink-0 border-t border-border px-3 py-2 text-[13px]">
      {byline ? <p className="truncate text-xs text-muted-foreground">{byline}</p> : null}
      {detail && detail !== title ? <p className="line-clamp-2 break-words text-muted-foreground">{detail}</p> : null}
    </section>
  );
}
