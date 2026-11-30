import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { MentionAnswer, MentionHit } from "@shared/work/mentions";
import { SEARCH_TEXT_MAX, searchLabel } from "@shared/work/search";
import { PickerDialog } from "../../chrome/PickerDialog";
import { Spinner } from "../../components/ui/spinner";
import { registry } from "../../lib/connection";
import type { BesideAsk, BesideThing } from "../../lib/besidePort";
import { useSessionMetas } from "../../lib/tcserver/store";
import { workOpenPort } from "../../lib/workSwitch";
import { loadToast } from "../../components/ui/toaster";
import type { CanvasSource } from "@shared/work";
import type { SearchHit } from "@shared/work/search";
import { useWorkspaceCatalog, useWorkspaces } from "../../lib/tcserver/workspaces";
import { useCanvas } from "../canvas/store";
import { liveDeps, SearchController } from "../search/controller";
import { askHost, jobOfWorkspace, jobsOf, searchHosts } from "../search/hosts";
import { activeOf, busy, isOption, rowsOf, type Option, type Row } from "../search/model";
import { LIST_ID, optionId, Results, useSteadySpin } from "../search/Picker";
import { besideRows, chatRows, COMPUTER_ROW, itemRows, targetOf, type ChatRow } from "./model";
import { besideAtOf, openBeside, type BesideAt } from "./open";

/**
 * Open beside chat… (docs/DESIGN.md "Open beside chat"; docs/agents/work-canvas.md): one picker over what an existing
 * Work thread's pane can show, in Work search's shell and rows. It is held to the thread's job, its own items stand
 * first, his words search through Work search's sources (Files of every place, LifeOS documents, Microsoft forms), and
 * the last row is the desktop's open dialog. Return opens the row as an item of THIS thread's pane; nothing is sent.
 */

/** His words wait this long before the thread's own items are asked again: the host answers them from its table. */
const ITEMS_WAIT_MS = 70;

/** From this computer…: the system's open dialog, as a drop on the pane (openOutside.tsx). Out of the component: the compiler takes no `import()`. */
function fromComputer(sessionId: string): void {
  void import("../canvas/openOutside").then(({ pickAndOpen }) => pickAndOpen({ at: "thread", sessionId }));
}

export function BesidePicker({ ask, onClose }: { ask: BesideAsk; onClose: () => void }) {
  const sessionId = "sessionId" in ask ? ask.sessionId : null;
  const at = useMemo(() => (sessionId ? besideAtOf(sessionId) : null), [sessionId]);
  // A thread that went (archived, deleted, no longer Work) while the door was asked: nothing to open beside.
  useEffect(() => {
    if (sessionId && !at) onClose();
  }, [sessionId, at, onClose]);
  if ("thing" in ask) return <ChatPicker thing={ask.thing} onClose={onClose} />;
  return at ? <Picker at={at} onClose={onClose} /> : null;
}

function Picker({ at, onClose }: { at: BesideAt; onClose: () => void }) {
  const search = useRef<HTMLInputElement>(null);
  const workspaces = useWorkspaces();
  const jobs = useMemo(() => jobsOf(workspaces), [workspaces]);
  const job = jobOfWorkspace(jobs, at.workspaceId);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [controller] = useState(() => new SearchController(liveDeps(askHost)));
  const model = useSyncExternalStore(controller.subscribe, controller.read, controller.read);
  useEffect(() => () => controller.close(), [controller]);
  useEffect(() => {
    const { hosts, offline } = searchHosts(job, { workspaces: () => workspaces });
    controller.search(query, kind, hosts, offline, job?.key ?? null, job?.ids ?? null);
  }, [controller, query, kind, job?.key, workspaces]);

  // The thread's own items, open and closed, through the `@` list's own source: what its tabs show is left out.
  const [items, setItems] = useState<MentionHit[]>([]);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void registry
        .linkOf(at.environmentId)
        .request<MentionAnswer>("work.canvas.mentions", { sessionId: at.sessionId, text: query.trim(), kinds: ["item"] })
        .then((answer) => live && setItems(answer.hits))
        .catch(() => live && setItems([]));
    }, query ? ITEMS_WAIT_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [at, query]);
  const shown = useCanvas(at.environmentId, at.sessionId).items;
  const open = useMemo(() => new Set(shown.map((item) => item.id)), [shown]);

  const own = useMemo(() => (kind ? [] : itemRows(items, open, at.workspaceId)), [items, open, at.workspaceId, kind]);
  const rows = useMemo(() => besideRows(rowsOf(model, { scoped: true }), { text: model.text, settled: !busy(model) && model.searched, items: own }), [model, own]);
  const options = useMemo(() => rows.filter(isOption), [rows]);
  const active = activeOf(model, rows);
  const spin = useSteadySpin(busy(model));

  const take = (row: Option): void => {
    if (row.type === "all") return setKind(row.kind);
    onClose();
    if (row.id === COMPUTER_ROW) return fromComputer(at.sessionId);
    if (row.type !== "hit") return;
    const target = targetOf(row.hit);
    if (target) void openBeside(at, target, row.hit.title);
  };

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey) {
      e.preventDefault();
      controller.step(rows, e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const row = options.find((option) => option.id === active);
      if (row) take(row);
      return;
    }
    if (e.key === "Backspace" && kind && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
      e.preventDefault();
      setKind(null);
      return;
    }
    if (e.key === "Tab") e.preventDefault();
  };

  return (
    <PickerDialog
      label="Open beside chat"
      data-open-beside
      search={search}
      query={query}
      onQuery={setQuery}
      onSearchKey={onSearchKey}
      onClose={(reason) => (reason === "escape-key" && kind ? setKind(null) : onClose())}
      leading={kind ? searchLabel(kind) : undefined}
      listId={LIST_ID}
      activeId={active ? optionId(active) : null}
      maxLength={SEARCH_TEXT_MAX}
      trailing={spin ? <Spinner data-open-beside-busy className="mr-1.5 size-3.5 text-muted-foreground" /> : null}
    >
      <Results
        rows={rows}
        options={options}
        active={active}
        moved={model.moved}
        text={model.text}
        mixed={false}
        jobOf={() => null}
        label="Things to open beside the chat"
        asked={`${model.text}\n${model.kind ?? ""}`}
        startable={false}
        onPoint={(id) => controller.point(id)}
        onTake={(row) => take(row)}
      />
    </PickerDialog>
  );
}

/**
 * Open beside a chat… (docs/agents/work-files.md "Open beside a chat"): a file, a document or a form of the job sent to
 * one of its existing chats without leaving where he is. The job's live chats, the one whose pane holds the thing
 * already first (`work.files.threads`, as Ask's dock finds it), then the newest; his words narrow by title. Return
 * opens the thing in that chat's pane and says so in one toast whose Show goes to the chat. Nothing is sent.
 */
function ChatPicker({ thing, onClose }: { thing: BesideThing; onClose: () => void }) {
  const search = useRef<HTMLInputElement>(null);
  const { projects, workspaces } = useWorkspaceCatalog();
  const metas = useSessionMetas();
  const job = jobOfWorkspace(jobsOf(workspaces), thing.workspaceId);
  const host = workspaces.find((w) => w.id === thing.workspaceId)?.environmentId ?? null;
  const [query, setQuery] = useState("");
  const [holder, setHolder] = useState<string | null>(null);
  useEffect(() => {
    if (!host) return;
    let live = true;
    void registry
      .linkOf(host)
      .request<{ threads: { sessionId: string }[] }>("work.files.threads", { workspaceId: thing.workspaceId, ref: thing.ref })
      .then((answer) => live && setHolder(answer.threads[0]?.sessionId ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [host, thing.workspaceId, thing.ref]);
  const chats = useMemo(() => chatRows(metas, { jobIds: job?.ids ?? [thing.workspaceId], projects, workspaces, holder, text: query }), [metas, job, thing.workspaceId, projects, workspaces, holder, query]);
  const rows = useMemo((): Row[] => chats.map((chat) => ({ type: "hit", id: `hit:thread:${chat.sessionId}`, hit: chatHit(chat), host: chat.environmentId })), [chats]);
  const options = rows.filter(isOption);
  const [pointed, setPointed] = useState<string | null>(null);
  const active = options.find((row) => row.id === pointed)?.id ?? options[0]?.id ?? null;

  const take = (row: Option): void => {
    const chat = row.type === "hit" ? chats.find((c) => `hit:thread:${c.sessionId}` === row.id) : undefined;
    const at = chat ? besideAtOf(chat.sessionId) : null;
    if (!chat || !at) return;
    onClose();
    void openBeside(at, { ref: thing.ref as CanvasSource, name: thing.name }, thing.name).then(async (opened) => {
      if (!opened) return;
      const toast = await loadToast();
      toast(`Opened beside ${chat.title}`, { action: { label: "Show", onClick: () => workOpenPort.get()?.(chat.sessionId) } });
    });
  };
  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && options.length) {
      e.preventDefault();
      const at = options.findIndex((row) => row.id === active);
      setPointed(options[(at + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]!.id);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const row = options.find((option) => option.id === active);
      if (row) take(row);
      return;
    }
    if (e.key === "Tab") e.preventDefault();
  };
  const none: Row[] = query.trim() && !rows.length ? [{ type: "note", id: "nothing", text: `No chat for “${query.trim()}”` }] : !rows.length ? [{ type: "note", id: "nothing", text: "This job has no chat yet" }] : [];

  return (
    <PickerDialog
      label={`Open ${thing.name} beside a chat`}
      data-open-beside-chat
      search={search}
      query={query}
      onQuery={(next) => {
        setQuery(next);
        setPointed(null);
      }}
      onSearchKey={onSearchKey}
      onClose={() => onClose()}
      listId={rows.length ? LIST_ID : undefined}
      activeId={active ? optionId(active) : null}
      maxLength={SEARCH_TEXT_MAX}
    >
      <Results
        rows={[...rows, ...none]}
        options={options}
        active={active}
        moved={pointed !== null}
        text={query.trim() ? query : ""}
        mixed={false}
        jobOf={() => null}
        label="Chats of this job"
        asked={query}
        startable={false}
        onPoint={setPointed}
        onTake={take}
      />
    </PickerDialog>
  );
}

/** A chat as a Work search row: its title, "Has it open" where it holds the thing, and when it last moved. */
const chatHit = (chat: ChatRow): SearchHit => ({ key: `thread:${chat.sessionId}`, kind: "thread", title: chat.title, ...(chat.holds ? { detail: "Has it open" } : {}), at: chat.updatedAt, workspaceId: null, open: { to: "thread", sessionId: chat.sessionId } });
