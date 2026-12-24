import { confirmAction } from "../../chrome/confirmQueue";
import { everyTypeAt, workspacePolicy } from "../workspacePolicy";
import { REASONING_LEVELS } from "@server/shared/catalog";
import { nativeModelId } from "../models";
import { bridgeFor, bridgeNewThread, bridgesNewThreads } from "../macBridge";
import { DRAFT_TITLE_MAX, accessParams, type Attachment, type Block, type RuntimeMode, type Session } from "../session";
import { policyForMode } from "./access";
import { needsUpload, uploadAttachment } from "../attachmentUpload";
import { registry, type Link } from "../connection";
import { ORDER_NEEDS_UPDATE, takesOrders } from "@shared/batchWords";
import { linkMay } from "../linkMayCore";
import { sessionStore } from "./store";
import { workspaceStore } from "./workspaces";
import { draftHost } from "./draftHost";
import { chipPort } from "../contextChips";
import type { ArchiveResult, ClientRequest, CreateSessionReply, ForwardResult } from "@shared/contract";
import type {
  AgentType,
  CreateSessionInput,
  PermissionPolicy,
  QueuedMessage,
  QueueAddResult,
  ServerAttachment,
  SessionBatchResult,
  TaskLog,
  SessionMeta,
  WireSessionMeta,
  ThreadRules,
  ThreadType,
} from "./types";

/**
 * Every session action the UI takes, as one call each onto the server.
 * `send` is the only one with shape: a draft is created on the server
 * with the id the UI already minted, and provider/model/reasoning ride
 * along only when they differ from what the server has (that is how a
 * model switch or a cross-harness handoff happens).
 */

/** A person's click: the host runs it ahead of its polls (src/main/server/lane.ts). */
const UI = { lane: "ui" } as const;

export type UserTurnExtra = {
  secondOpinion?: Block["secondOpinion"];
  noteCard?: Block["noteCard"];
  /** Attachments implied by the text (`@path`, `@thread:<id>`): sent, never shown. */
  attachments?: ServerAttachment[];
  /** The board's "Start pass N" button: this message opens a new round. */
  newPass?: boolean;
};

export function agentTypeFor(threadType: ThreadType | null | undefined): AgentType {
  return threadType === "orchestration" ? "orchestrator" : "implementer";
}

/** What the optimistic user bubble shows when it differs from what is sent
 *  (prepared prompts expand mentions; the bubble keeps the typed text). */
export type UserTurnDisplay = { text?: string; attachments?: Attachment[] };

const REASONING: ReadonlySet<string> = new Set(REASONING_LEVELS);

/** The server's effort ladder from the app's per-model setting. */
export function reasoningOf(session: Pick<Session, "modelSettings">): string | undefined {
  const effort = session.modelSettings.effort ?? session.modelSettings.reasoningEffort;
  if (!effort) return undefined;
  if (REASONING.has(effort)) return effort;
  if (effort === "ultrathink" || effort === "ultracode") return "max";
  return undefined;
}

/** The provider, model and effort `session.create` carries for a draft: his own pick, else none, so the host's
 *  defaults decide (lib/session.ts `withNewThreadModel`). The context window is the window's own choice, which no
 *  Thread default holds: it goes as the draft shows it, picked or not. */
export function modelParams(draft: Pick<Session, "harness" | "model" | "modelSettings" | "modelPicked">): {
  provider?: string;
  model?: string;
  reasoning?: string;
  context1m: boolean;
} {
  const context1m = draft.modelSettings.context === "1m";
  if (!draft.modelPicked) return { context1m };
  return { provider: draft.harness, model: nativeModelId(draft.model), reasoning: reasoningOf(draft), context1m };
}

function serverCwd(cwd: string): string | undefined {
  return cwd && cwd !== "~" ? cwd : undefined;
}

/** The link of a session the store knows; a draft's is its project's or workspace's host, never the window's own (draftHost.ts). */
async function linkOfSession(session: Pick<Session, "id" | "environmentId" | "projectId" | "workspaceId">): Promise<Link> {
  return sessionStore.linkFor(session.id) ?? registry.linkOf(await draftHost(session, workspaceStore));
}

/** The link a known session's requests ride on. */
function linkFor(sessionId: string): Link {
  const link = sessionStore.linkFor(sessionId);
  if (!link) throw new Error(`unknown session: ${sessionId}`);
  return link;
}

/** Files by path; pasted bytes are saved server-side first. A file that
 *  lives on another host than `environmentId` (or only in memory) is
 *  uploaded to the thread first when `sessionId` names it: the composer
 *  does that itself with progress, this is the fallback for every other
 *  caller, so a path on the wrong host never reaches the turn. */
export async function toServerAttachments(
  environmentId: string,
  attachments: Attachment[],
  sessionId?: string,
): Promise<ServerAttachment[]> {
  const link = registry.linkOf(environmentId);
  const out = await Promise.all(
    attachments.map(async (original): Promise<ServerAttachment | null> => {
      const a =
        sessionId && needsUpload(original, environmentId)
          ? await uploadAttachment(environmentId, sessionId, original)
          : original;
      // A sound goes as a file with its mime, which every host takes; a host that knows the `audio` kind stamps it.
      const kind = a.kind === "image" ? "image" : "file";
      if (a.path) {
        const mime = a.mimeType ? { mime: a.mimeType } : {};
        // An appshot rides as one attachment; the server splits it into the
        // image and its text before the driver sees it.
        if (a.textPath) return { path: a.path, name: a.name, kind: "appshot", textPath: a.textPath, ...mime };
        return { path: a.path, name: a.name, kind, ...mime };
      }
      if (a.data) {
        const dataBase64 = a.data.includes(",") ? a.data.slice(a.data.indexOf(",") + 1) : a.data;
        return link.request<ServerAttachment>("attachment.save", { name: a.name, dataBase64 });
      }
      return null;
    }),
  );
  return out.filter((a): a is ServerAttachment => a !== null);
}

/** The draft row's name as the host stores it: one trimmed line, at most `DRAFT_TITLE_MAX`. */
export function draftTitleOf(session: Pick<Session, "draftTitle">): string {
  return (session.draftTitle ?? "").replace(/\s+/g, " ").trim().slice(0, DRAFT_TITLE_MAX);
}

/** The steps a draft's first send may hand its host inside the create (`session.create`'s `items`, `mailAdopt`). */
export type CreateFold = Pick<CreateSessionInput, "items" | "mailAdopt">;
/** What the host could not open of a folded create's items: said as the step itself would have said it. */
export type FoldedItemsFailed = NonNullable<CreateSessionReply["itemsFailed"]>;

type AfterCreate = {
  run: () => Promise<void>;
  must: boolean;
  /** The step as data the host runs itself; absent, the step runs here and the create cannot carry the message. */
  fold?: () => CreateFold;
  /** Told what of a folded step's items did not open. */
  onItemsFailed?: (failed: FoldedItemsFailed) => void;
};

/** Create the draft on the server if needed; returns its meta. */
const created = new Map<string, AfterCreate>();

/**
 * Work a draft needs done once it is a thread and before its first message
 * goes, by draft id: the Files dock opens its file on the new thread here, so
 * the first turn already holds it (work/dock/dockThread.ts). Run once; a failure is
 * the work's own to say, and the message still goes. A `must` step is
 * different: a failure stops the send ("The chat did not start"), the step
 * stays, and it runs again before the next send of that id, so the thread's
 * first message never goes before the host knows what the thread is (Mail's
 * chat, work/mail/chat).
 */
export const afterCreate = {
  set(sessionId: string, run: () => Promise<void>, opts: { must?: boolean; fold?: AfterCreate["fold"]; onItemsFailed?: AfterCreate["onItemsFailed"] } = {}): void {
    created.set(sessionId, { run, must: !!opts.must, ...(opts.fold ? { fold: opts.fold } : {}), ...(opts.onItemsFailed ? { onItemsFailed: opts.onItemsFailed } : {}) });
  },
  clear(sessionId: string): void {
    created.delete(sessionId);
  },
  /** A must step is still waiting for this id. */
  pending(sessionId: string): boolean {
    return !!created.get(sessionId)?.must;
  },
  async run(sessionId: string): Promise<void> {
    const work = created.get(sessionId);
    if (!work) return;
    if (!work.must) {
      created.delete(sessionId);
      await work.run().catch(() => undefined);
      return;
    }
    try {
      await work.run();
    } catch {
      throw new Error("The chat did not start");
    }
    created.delete(sessionId);
  },
};

export async function ensureCreated(session: Session): Promise<SessionMeta> {
  const prepared = !sessionStore.metaOf(session.id) && workspacePolicy()?.prepare?.(session);
  return (await createDraft(prepared ? await prepared : session)).meta;
}

/** Whether `environmentId`'s host runs a draft's first-send steps inside its create (capabilities.ts HOST_FEATURES). */
export function hostFoldsCreate(environmentId: string): boolean {
  return registry.statusOf(environmentId).lastHello?.features?.includes("create.steps") ?? false;
}

/** Whether `environmentId`'s host runs an ordinary draft's whole first send inside its create: speed and message too. */
function hostFoldsDraft(environmentId: string): boolean {
  return registry.statusOf(environmentId).lastHello?.features?.includes("create.draft") ?? false;
}

type FirstSend = { text: string; attachments: ServerAttachment[] };
type Fold = CreateFold & Pick<CreateSessionInput, "firstMessage" | "attachments" | "bridge" | "tune" | "send">;

/** The draft's first message, its files, and the steps between its create and its message, for one `session.create`;
 *  null when they cannot ride it: an older host, a step that runs only here, or a run setting the create does not take.
 *  A host with `create.draft` takes every draft's first send: the steps, the speed and the message as the requests
 *  the window would have sent, in its order (createSteps.ts); a host with `create.steps` alone, a dock's. */
async function foldOf(session: Session, environmentId: string, first: FirstSend | undefined): Promise<Fold | null> {
  if (!first || !first.text.trim()) return null;
  const whole = hostFoldsDraft(environmentId);
  if (!whole && !hostFoldsCreate(environmentId)) return null;
  const ultrafast = session.modelSettings.ultrafast === "true";
  const fast = !ultrafast && session.modelSettings.fast === "true";
  // Fast and ultrafast are set after the create (`session.tune`): an older host's first turn would start without them.
  if (!whole && (ultrafast || fast)) return null;
  const step = created.get(session.id);
  // A step that runs only here (no `fold`) must run before the message: create, the step, then send.
  if (step && !step.fold) return null;
  // With `create.steps` alone only a dock's draft folds; any other first send is create, then send.
  if (!whole && !step) return null;
  const steps: CreateFold = step?.fold?.() ?? {};
  const bridge = await bridgeFor(environmentId).catch(() => null);
  const files = first.attachments.length ? { attachments: first.attachments } : {};
  return {
    ...(steps.items?.length ? { items: steps.items } : {}),
    ...(steps.mailAdopt ? { mailAdopt: steps.mailAdopt } : {}),
    ...(bridge ? { bridge } : {}),
    ...(whole
      ? {
          ...(ultrafast ? { tune: { ultrafast: true as const } } : fast ? { tune: { fast: true as const } } : {}),
          send: { text: first.text, ...files },
        }
      : { firstMessage: first.text, ...files }),
  };
}

/** Why a successor draft moved to another computer does not send. */
export const SUCCESSOR_MOVED = "This master follows one on another computer. Move it back there to send it.";

/**
 * The draft made a thread, once. With `first`, and a host that can, the create carries the first message and the
 * steps between the create and the message, and the host runs them all (`sent`: nothing is left to send). A must step
 * that fails there stops the message and keeps the thread; the step then runs here before the next send.
 */
async function createDraft(session: Session, first?: FirstSend): Promise<{ meta: SessionMeta; sent: boolean }> {
  const existing = sessionStore.metaOf(session.id);
  if (existing) {
    // A must step that failed on the first send runs again before this one goes.
    if (afterCreate.pending(session.id)) await afterCreate.run(session.id);
    return { meta: existing, sent: false };
  }
  // A tab opened on an id whose meta has not come is a thread that exists
  // somewhere, never a draft: creating it would mint a second one.
  if (sessionStore.isProvisional(session.id)) throw new Error("This thread is still loading");
  // A successor goes to the old master's host alone: elsewhere there is no master for it to follow.
  if (session.draftMaster && session.draftSuccessor && session.draftSuccessorHost && session.environmentId !== session.draftSuccessorHost)
    throw new Error(SUCCESSOR_MOVED);
  const link = await linkOfSession(session);
  const fold = await foldOf(session, link.environmentId, first);
  // What the draft's first send was about (lib/contextChips.ts): the host links the thread to it.
  const about = chipPort.get()?.about(session.id);
  const fromJob = workspacePolicy()?.origin(session, link.environmentId);
  const tree = session.draftWorktree;
  const create = () => link.request<WireSessionMeta>("session.create", {
    id: session.id,
    // His picks on the draft, else none: the host's own defaults decide (lib/session.ts `newThreadAccess`, `withNewThreadModel`).
    ...modelParams(session),
    cwd: serverCwd(session.worktreeCwd || session.cwd),
    ...accessParams(session),
    threadType: session.threadType ?? "chat",
    agentType: agentTypeFor(session.threadType),
    ...(session.planPath ? { planPath: session.planPath } : {}),
    ...(session.threadRules ? { threadRules: session.threadRules } : {}),
    // A chat draft picked as Master is born pinned, so its first spawn is a master's.
    ...(session.draftMaster && (session.projectId || everyTypeAt(session)) && (session.threadType ?? "chat") === "chat" ? { master: true } : {}),
    // New master from this…: the old master's successor, which the host makes from the pick (masterSuccessor.ts).
    ...(session.draftMaster && session.draftSuccessor && (session.threadType ?? "chat") === "chat" ? { successor: session.draftSuccessor } : {}),
    // A name typed in the draft row is the thread's title, kept over the generated one.
    ...(draftTitleOf(session) ? { title: draftTitleOf(session) } : {}),
    projectId: session.projectId ?? null,
    // The draft's own workspace; null is a chat outside every workspace, which
    // the host never files by its cwd (a workspace's folder included).
    workspaceId: session.workspaceId ?? null,
    // A Work Chat's draft asks for Work; a Work workspace's thread is stamped by its workspace.
    ...(session.scope === "work" && !session.workspaceId && !session.projectId ? { scope: "work" as const } : {}),
    ...(fromJob ? { scope: "work" as const, fromJob } : {}),
    ...(about ? { about } : {}),
    // The first send whole, for a host that runs its steps (`foldOf`): one request before the host has the turn.
    ...(tree ? { worktree: tree.ask } : {}),
    ...(fold ?? {}),
  });
  const wire = await (tree ? tree.run(create) : create());
  const { itemsFailed, sendError, ...made } = wire as CreateSessionReply;
  const meta: SessionMeta = { ...made, environmentId: link.environmentId };
  if (fold) {
    // The host stored the message and ran the steps before it answered: the rows load as any thread's.
    const step = created.get(session.id);
    created.delete(session.id);
    // The rows load as any folded thread's, his message on screen until its echo claims it. A send that failed may
    // have stored his row and an error row first (create-then-send heard them on its subscription): read them too.
    // The thread stays and the send's own error is the caller's.
    sessionStore.adopt(meta, { folded: true });
    if (itemsFailed?.length) step?.onItemsFailed?.(itemsFailed);
    if (sendError !== undefined) throw new Error(sendError);
    return { meta, sent: true };
  }
  sessionStore.adopt(meta, { created: true });
  // A thread made on another host gets this Mac's bridge when this Mac's policy for that host allows it (lib/macBridge.ts).
  await bridgeNewThread(link.environmentId, session.id);
  await afterCreate.run(session.id);
  if (session.modelSettings.ultrafast === "true") {
    await link.request("session.tune", { sessionId: session.id, ultrafast: true });
  } else if (session.modelSettings.fast === "true") {
    await link.request("session.tune", { sessionId: session.id, fast: true });
  }
  return { meta, sent: false };
}

/** Send a turn; resolves when the turn has settled. */
export async function send(
  session: Session,
  text: string,
  attachments: Attachment[] = [],
  extra?: UserTurnExtra,
  display?: UserTurnDisplay,
): Promise<void> {
  sessionStore.appendOptimisticUser(
    session.id,
    display?.text ?? text,
    display?.attachments ?? attachments,
    extra,
    extra?.newPass,
  );
  // Pick the final checkout before uploading attachments or folding the first turn.
  const prepared = !sessionStore.metaOf(session.id) && workspacePolicy()?.prepare?.(session);
  if (prepared) session = await prepared;
  const link = await linkOfSession(session);
  const files = [...(await toServerAttachments(link.environmentId, attachments, session.id)), ...(extra?.attachments ?? [])];
  // A draft he picked no model on runs on what the host chose at the create: its first send switches nothing.
  const picked = !!sessionStore.metaOf(session.id) || !!session.modelPicked;
  // A draft's first send rides its create when its host takes it whole (`createDraft`).
  const { meta, sent } = await createDraft(session, extra?.newPass ? undefined : { text, attachments: files });
  if (sent) return sessionStore.waitIdle(session.id);
  const model = nativeModelId(session.model);
  const reasoning = reasoningOf(session);
  await link.request("session.send", {
    sessionId: session.id,
    text,
    ...(extra?.newPass ? { newPass: true } : {}),
    ...(files.length > 0 ? { attachments: files } : {}),
    ...(picked && session.harness !== meta.provider ? { provider: session.harness } : {}),
    ...(picked && model !== meta.model ? { model } : {}),
    ...(picked && reasoning && reasoning !== meta.reasoning ? { reasoning } : {}),
  }, UI);
  await sessionStore.waitIdle(session.id);
}

/** Follow-up into a running turn (front of the queue where the harness cannot steer). */
export async function steer(
  session: Session,
  text: string,
  attachments: Attachment[] = [],
  extra?: UserTurnExtra,
  display?: UserTurnDisplay,
): Promise<void> {
  sessionStore.appendOptimisticUser(
    session.id,
    display?.text ?? text,
    display?.attachments ?? attachments,
    extra,
  );
  const files = [...(await toServerAttachments(session.environmentId, attachments, session.id)), ...(extra?.attachments ?? [])];
  // The host steers a live turn itself (sessions.ts steerLive); a message it
  // queued instead (attachments, an older host) is sent into the turn now.
  const added = await queueAdd(session.id, text, files, runSettingsFor(session), true);
  if (added.kind === "queued") await queueSteer(session.id, added.item.id);
}

/** A message to a thread between turns, by its id alone and with its own run settings: a copy for a thread this
 *  window may not have open (lib/alsoSend.ts). No bubble is drawn ahead of the host's row. */
export async function sendTo(sessionId: string, text: string): Promise<void> {
  await linkFor(sessionId).request("session.send", { sessionId, text }, UI);
}

/** Which of a message's files would stay behind if it went to `sessionId`, by that host's own rule (forward.ts forwardFilesLeft). */
export async function forwardFilesLeft(sessionId: string, from: { sessionId: string; seq: number }): Promise<string[]> {
  return (await linkFor(sessionId).request<{ left: string[] }>("session.forwardFiles", { sessionId, from }, UI)).left;
}

/** Also send to's copy: the host delivers it only while the thread is still an unarchived master, and answers where it went (forward.ts deliverToMaster). */
export async function alsoSendTo(sessionId: string, text: string): Promise<ForwardResult> {
  return await linkFor(sessionId).request<ForwardResult>("session.alsoSend", { sessionId, text }, UI);
}

/** Send to thread… and Report to Docket: one message of another thread put into `sessionId` as his own (session.forward, lib/forward.ts). */
export async function forwardTo(sessionId: string, params: Omit<Extract<ClientRequest, { method: "session.forward" }>["params"], "sessionId">): Promise<ForwardResult> {
  return await linkFor(sessionId).request<ForwardResult>("session.forward", { sessionId, ...params }, UI);
}

/** Run settings a queued message carries to its eventual send: the
 *  composer's provider/model/effort, where they differ from the server's. */
export type QueueRunSettings = { provider?: string; model?: string; reasoning?: string };

export function runSettingsFor(session: Session): QueueRunSettings {
  const meta = sessionStore.metaOf(session.id);
  const model = nativeModelId(session.model);
  const reasoning = reasoningOf(session);
  return {
    ...(!meta || session.harness !== meta.provider ? { provider: session.harness } : {}),
    ...(!meta || model !== meta.model ? { model } : {}),
    ...(reasoning && (!meta || reasoning !== meta.reasoning) ? { reasoning } : {}),
  };
}

// ── queue ────────────────────────────────────────────────────────────
// The server owns the list and pushes it whole after every change; these
// return once the RPC lands and let the push update the store.

export async function queueList(sessionId: string): Promise<QueuedMessage[]> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return [];
  const items = await link.request<QueuedMessage[]>("queue.list", { sessionId });
  sessionStore.setQueue(sessionId, items);
  return items;
}

/** Queue a message, or with `steer` send it into the live turn. The host's
 *  typed answer says which happened; an older host answered the item or
 *  null (its pushed list then holds the newest row with this text). */
export async function queueAdd(
  sessionId: string,
  text: string,
  attachments: ServerAttachment[] = [],
  settings: QueueRunSettings = {},
  steer = false,
): Promise<QueueAddResult> {
  const link = linkFor(sessionId);
  const answer = await link.request<QueueAddResult | QueuedMessage | null>("queue.add", {
    sessionId,
    text,
    ...(attachments.length > 0 ? { attachments } : {}),
    ...settings,
    ...(steer ? { steer: true } : {}),
  });
  if (answer && "kind" in answer) return answer;
  if (answer) return { kind: "queued", item: answer };
  const queued = sessionStore.queueOf(sessionId);
  for (let i = queued.length - 1; i >= 0; i -= 1) {
    if (queued[i].text === text) return { kind: "queued", item: queued[i] };
  }
  throw new Error("The server did not queue the message");
}

/** A board's order to its master (Run again, End review and land, Ask for a status), sent into its live turn: never
 *  taken as the answer to a question it waits on. The host refuses it then (`ORDER_WAITS_ON_QUESTION`), and the caller
 *  opens the chat. It goes only to a host whose hello names `queue.order` (`takesOrders`): to any other nothing is sent
 *  and it throws `ORDER_NEEDS_UPDATE`, on which the caller opens the chat too. */
export async function queueOrder(masterId: string, text: string): Promise<QueueAddResult> {
  const link = linkFor(masterId);
  if (!takesOrders(registry.statusOf(link.environmentId).lastHello)) throw new Error(ORDER_NEEDS_UPDATE);
  const answer = await link.request<QueueAddResult | QueuedMessage | null>("queue.add", { sessionId: masterId, text, steer: true, order: true });
  if (answer && "kind" in answer) return answer;
  if (answer) return { kind: "queued", item: answer };
  throw new Error("The server did not queue the message");
}

/** /compact first in the thread's queue, in one step on the host (the composer's Queue compact). A host that does not
 *  know the method refuses it, and the caller offers it again. */
export async function queueCompactNext(sessionId: string): Promise<QueueAddResult> {
  return linkFor(sessionId).request<QueueAddResult>("queue.compactNext", { sessionId });
}

export async function queueRemove(sessionId: string, messageId: string): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("queue.remove", { sessionId, messageId });
}

export async function queueUpdate(
  sessionId: string,
  messageId: string,
  text: string,
): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("queue.update", { sessionId, messageId, text });
}

/** Per-message run settings; null clears one so the message follows the thread. */
export type QueueTune = { [K in keyof QueueRunSettings]?: QueueRunSettings[K] | null };

export async function queueTune(
  sessionId: string,
  messageId: string,
  settings: QueueTune,
): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("queue.update", { sessionId, messageId, ...settings });
}

/** Optimistic: the strip keeps the dragged order while the RPC is in flight. */
export async function queueReorder(sessionId: string, order: string[]): Promise<void> {
  const link = linkFor(sessionId);
  const byId = new Map(sessionStore.queueOf(sessionId).map((m) => [m.id, m]));
  const next = order.map((id) => byId.get(id)).filter((m): m is QueuedMessage => !!m);
  for (const m of byId.values()) if (!order.includes(m.id)) next.push(m);
  sessionStore.setQueue(sessionId, next);
  await link.request("queue.reorder", { sessionId, order });
}

/** Send a queued item into the running turn now (front-queued where the harness cannot steer). */
export async function queueSteer(sessionId: string, messageId: string): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("queue.steer", { sessionId, messageId });
}

// ── focus ────────────────────────────────────────────────────────────

type FocusLink = Pick<Link, "connected" | "request">;

/** A send that failed: the host may hold the focus or not, so the next change is sent whatever it is. */
const UNKNOWN = Symbol("unknown focus");

/** What one host is told: the thread in focus and the thread on screen. */
type FocusPair = { sessionId: string | null; shown: string | null };

/**
 * `session.focus`: the thread this window's focused pane shows goes to its
 * host, null to every other host and to all of them while the window is
 * not focused or its person is away (src/main/attention.ts); the host runs
 * that thread's requests and pushes first (src/main/server/focus.ts) and
 * sends the phone nothing about it (remote/notifier.ts `onScreen`). Beside
 * it rides `shown`: the same pane's thread while the document is visible,
 * whatever the window's focus or the person's attention, which only the
 * host's push coalescer reads (a reader with another app focused still gets
 * the reply's rows as they land). Sent once per change of the pair per
 * link, the changes of one commit folded into one (a pane's cleanup and the
 * next pane's effect), and again when a link opens a new socket.
 */
export class FocusSignal {
  private active: { environmentId: string; sessionId: string } | null = null;
  private covered = false;
  private windowFocused = true;
  /** The person is at the machine (unlocked, awake, input in the last two minutes). */
  private personPresent = true;
  /** Whether the first word on the person's attention has come (`awaitAttention`): until it does, no host is told. */
  private attentionKnown = true;
  /** The document is visible (not minimised, not a hidden tab). */
  private documentVisible = true;
  /** What each link's socket was last told; absent: nothing since it opened. */
  private sent = new Map<string, FocusPair | typeof UNKNOWN>();
  private queued = false;
  /** The thread the person is looking at and the one on screen, as of the last flush. */
  private attendedNow: string | null = null;
  private shownNow: string | null = null;
  private changeListeners = new Set<() => void>();

  constructor(
    private readonly linkOf: (environmentId: string) => FocusLink | undefined,
    // Wrapped: called as `this.defer(…)`, the bare global throws "Illegal invocation".
    private readonly defer: (fn: () => void) => void = (fn) => queueMicrotask(fn),
  ) {}

  /** The focused, visible pane shows this thread. */
  pane(environmentId: string, sessionId: string): void {
    this.active = { environmentId, sessionId };
    this.schedule();
  }

  /** The pane that showed this thread lost focus or closed. */
  left(sessionId: string): void {
    if (this.active?.sessionId !== sessionId) return;
    this.active = null;
    this.schedule();
  }

  /** A frame above the live panes takes attention, but leaves the panel and its commands in place.
   * On reveal the new pane's effect can still be pending. Never reannounce the old one. */
  cover(covered: boolean, destination?: string): void {
    if (covered === this.covered) return;
    this.covered = covered;
    if (!covered && this.active?.sessionId !== destination) this.active = null;
    this.schedule();
  }

  window(focused: boolean): void {
    if (this.windowFocused === focused) return;
    this.windowFocused = focused;
    this.schedule();
  }

  /** The person left (locked, asleep, idle two minutes) or came back: away, no host is told a thread is on screen. */
  attention(present: boolean): void {
    if (this.attentionKnown && this.personPresent === present) return;
    this.attentionKnown = true;
    this.personPresent = present;
    this.schedule();
  }

  /** Tell no host anything until the first `attention`: at launch, a window whose person turns out away told
   *  each host twice, a focus and then its clearing, in the asks before the window is usable. */
  awaitAttention(): void {
    this.attentionKnown = false;
  }

  /** The document was hidden (minimised, a background tab) or shown again. */
  visible(shown: boolean): void {
    if (this.documentVisible === shown) return;
    this.documentVisible = shown;
    this.schedule();
  }

  /** The link opened a new socket, which holds no focus yet. */
  reopened(environmentId: string): void {
    this.sent.delete(environmentId);
    this.schedule();
  }

  private schedule(): void {
    if (this.queued) return;
    this.queued = true;
    this.defer(() => {
      this.queued = false;
      this.flush();
    });
  }

  /** The thread the person is looking at: the focused pane's, while the
   *  window is focused and the person is at the machine. What the host's
   *  read mark follows (lib/readMarks.ts). */
  attended(): string | null {
    return this.attendedNow;
  }

  /** The focused pane's thread while the document is visible. */
  shown(): string | null {
    return this.shownNow;
  }

  /** Fires when `attended()` or `shown()` moves. */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private flush(): void {
    if (!this.attentionKnown) return;
    const want = !this.covered && this.windowFocused && this.personPresent ? this.active : null;
    const onScreen = !this.covered && this.documentVisible ? this.active : null;
    const attended = want?.sessionId ?? null;
    const shown = onScreen?.sessionId ?? null;
    if (attended !== this.attendedNow || shown !== this.shownNow) {
      this.attendedNow = attended;
      this.shownNow = shown;
      for (const listener of this.changeListeners) listener();
    }
    const hosts = new Set(this.sent.keys());
    if (want) hosts.add(want.environmentId);
    if (onScreen) hosts.add(onScreen.environmentId);
    for (const environmentId of hosts) {
      const next: FocusPair = {
        sessionId: want?.environmentId === environmentId ? want.sessionId : null,
        shown: onScreen?.environmentId === environmentId ? onScreen.sessionId : null,
      };
      const prev = this.sent.get(environmentId);
      if (prev === undefined ? next.sessionId === null && next.shown === null : prev !== UNKNOWN && samePair(prev, next)) continue;
      const link = this.linkOf(environmentId);
      if (!link?.connected) {
        // Told again when it opens.
        this.sent.delete(environmentId);
        continue;
      }
      this.sent.set(environmentId, next);
      // With a thread in focus goes this desktop's timezone: a time the host writes into text for an agent is his (src/main/server/zone.ts).
      void link.request("session.focus", next.sessionId ? { ...next, zone: deviceZone() } : next, { retry: false }).catch(() => {
        // It may have landed (a late answer) or not: the next change goes to this host either way.
        if (this.sent.get(environmentId) === next) this.sent.set(environmentId, UNKNOWN);
      });
    }
  }
}

/** This device's timezone as an IANA name; undefined where the runtime gives none. */
function deviceZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

function samePair(a: FocusPair, b: FocusPair): boolean {
  return a.sessionId === b.sessionId && a.shown === b.shown;
}

export const focusSignal = new FocusSignal((environmentId) => registry.link(environmentId));

// ── batch recovery ───────────────────────────────────────────────────

/** The composer of an idle thread gained focus: the host opens the socket its next turn will ride (one per account per minute).
 *  With `boot` (the person's own gesture in it) a thread whose harness is down boots it, within the host's bounds. */
export function preconnect(sessionId: string, opts: { boot?: boolean } = {}): Promise<boolean> {
  return linkFor(sessionId).request<boolean>("session.preconnect", { sessionId, ...(opts.boot ? { boot: true } : {}) });
}

/** An unsent draft's composer: the host opens the socket a fresh thread of that project and model would ride. */
export function preconnectDraft(environmentId: string, draft: { provider: string; model: string; projectId: string }): Promise<boolean> {
  return registry.linkOf(environmentId).request<boolean>("session.preconnect", { draft });
}

export function resumeAllPaused(environmentId: string): Promise<SessionBatchResult> {
  return registry.linkOf(environmentId).request<SessionBatchResult>("session.resumeAllPaused");
}

export function continueAllErrors(environmentId: string): Promise<SessionBatchResult> {
  return registry.linkOf(environmentId).request<SessionBatchResult>("session.continueAllErrors");
}

/** Retry one errored thread's last turn, optionally on another model or
 *  effort (every restarted thread in its tree switches first). */
/** The failure card's Route automatically: the thread re-picks its account
 *  fresh and respawns there on the next send. With `account`, his pick of an
 *  Antigravity thread's Google account. `moved` says it landed somewhere new. */
export async function rerouteSession(sessionId: string, account?: string): Promise<{ account: string | null; moved: boolean }> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return { account: null, moved: false };
  return link.request("session.reroute", { sessionId, ...(account ? { account } : {}) });
}

/** Merge past a held merge review ("Merge anyway" on the review card). */
export async function mergeAnyway(sessionId: string, runId: string): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("review.override", { sessionId, runId });
}

export async function continueSession(
  sessionId: string,
  run: QueueRunSettings & { compact?: boolean } = {},
): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.continue", { sessionId, ...run });
}

/** Stop a thread: its visible root's whole run, or with `subtree` this
 *  thread and what it started, never its parent (a subagent's own Stop). */
export async function interrupt(sessionId: string, options: { subtree?: boolean } = {}): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.interrupt", { sessionId, ...(options.subtree ? { subtree: true } : {}) }, UI);
}

/** Pause every running thread at once. */
export function pauseAllRunning(environmentId: string): Promise<SessionBatchResult> {
  return registry.linkOf(environmentId).request<SessionBatchResult>("session.pauseAllRunning");
}

/** The title bar's Pause all: every running thread on each host whose key may pause, never a host that can only refuse. */
export function pauseAllWhereMay(): Promise<void> {
  const hosts = registry.environments().filter((e) => linkMay(e.id, "session.pauseAllRunning"));
  return Promise.all(hosts.map((e) => pauseAllRunning(e.id))).then(() => undefined);
}

/** `unqueue` is the half of a Stop confirmed as "remove from the queue": the host takes a thread out only while
 *  it still waits with no start in flight, and answers one that started as failed, left running. */
export type SessionBatchAction = "pause" | "resume" | "stop" | "unqueue" | "archive" | "continueLimit" | "continueAsFallback";

/** One action over the given threads on one host, four at a time, each id
 *  answered (lib/threadBatch.ts picks the ids). No cleanup rides it (I R15):
 *  a batch archive never deletes anything. */
export function sessionBatch(
  environmentId: string,
  action: SessionBatchAction,
  ids: readonly string[],
): Promise<SessionBatchResult> {
  return registry.linkOf(environmentId).request<SessionBatchResult>(
    "session.batch",
    { action, ids: [...ids] },
    UI,
  );
}

/** Context-window breakdown for one thread, as the harness reports it
 *  (claude's /context data); null while it streams or has no accounting. */
export async function context(sessionId: string): Promise<unknown> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return null;
  return link.request<unknown>("session.context", { sessionId });
}

/** Compact the conversation in place; progress arrives as compaction events. */
export async function compact(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.compact", { sessionId });
}

/** Kill the background tasks a watching thread waits on; the row settles idle. */
export async function killBackground(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.killBackground", { sessionId });
}

/** Stop one background task of a live thread (the Activity section's Stop). */
export async function stopTask(sessionId: string, taskId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.stopTask", { sessionId, taskId }, UI);
}

/** One running item's output from `from` on (the Activity section's console): its own, or the log `source` names
 *  (an index into the item's `sources`). */
export async function taskLog(sessionId: string, taskId: string, from?: number, source?: number | "first"): Promise<TaskLog> {
  const link = linkFor(sessionId);
  return link.request<TaskLog>("session.taskLog", { sessionId, taskId, ...(from === undefined ? {} : { from }), ...(source === undefined ? {} : source === "first" ? { first: true, source: 0 } : { source }) });
}

export async function setGoal(sessionId: string, condition: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.setGoal", { sessionId, condition });
}

export async function clearGoal(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.clearGoal", { sessionId });
}

export async function setThreadRules(
  sessionId: string,
  threadRules: ThreadRules | null,
): Promise<void> {
  const link = linkFor(sessionId);
  // A draft keeps them locally; ensureCreated sends them with the create.
  if (sessionStore.isDraft(sessionId)) {
    sessionStore.patch(sessionId, { threadRules });
    return;
  }
  await link.request("session.setThreadRules", { sessionId, threadRules });
}

/** Data URL for an image the server holds (history attachments). */
export function readAttachment(environmentId: string, path: string): Promise<string> {
  return registry.linkOf(environmentId).request<string>("attachment.read", { path });
}

export async function pause(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.pause", { sessionId }, UI);
}

export async function resume(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.resume", { sessionId }, UI);
}

/** Start a queued thread now, past the host's cap and its `after` (the strip's Start now). */
export async function startNow(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.start", { sessionId }, UI);
}

/** Change a thread's type. A draft just takes the new type; a created
 *  thread asks the server, which re-instructs the harness on the next send. */
export async function retype(sessionId: string, threadType: ThreadType): Promise<void> {
  const link = linkFor(sessionId);
  sessionStore.patch(sessionId, { threadType });
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.retype", { sessionId, threadType });
}

/** A plan or report file, jailed to project trees; null until written. */
export async function readFile(environmentId: string, path: string): Promise<string | null> {
  try {
    return await registry.linkOf(environmentId).request<string | null>("file.read", { path });
  } catch {
    return null;
  }
}

export type StartThreadParams = {
  /** The host the thread is created on. */
  environmentId: string;
  threadType: ThreadType;
  provider: string;
  model?: string;
  reasoning?: string;
  permission?: PermissionPolicy;
  context1m?: boolean;
  projectId?: string | null;
  workspaceId?: string | null;
  /** A Work Chat's own start (no workspace to stamp it by): asks for Work, as its draft does. */
  scope?: "work";
  cwd?: string;
  planPath?: string;
  goal?: string;
  title?: string;
  threadRules?: CreateSessionInput["threadRules"];
  /** Master threads (CLAUDE.md "Master threads"): the master this root thread joins. */
  masterId?: string;
  /** The thread that asked for this one (the master, from the board's add sheet): its settle reports there. */
  startedBy?: string;
  /** Master threads: the sibling to wait for before booting. */
  after?: string;
  /** Queue behind the host's cap and `after` instead of booting at once (scheduler.ts). */
  queue?: boolean;
  /** Pin the new root thread as a master from its first spawn (operate on the host, as session.setMaster). */
  master?: boolean;
};

/** Create a whole thread server-side with its kickoff brief as its first
 *  row, in one step (`firstMessage`): the thread and its brief, or neither.
 *  A thread this Mac bridges takes the bridge before its brief, so its first
 *  turn boots with the Mac tools. A host that runs a create's steps
 *  (`create.steps`) takes the bridge in the same request and runs it before
 *  the brief, so a link lost on the way never leaves a thread nobody
 *  started; an older host is created, bridged, then sent, and removed when
 *  the brief does not land. The `session` push (or the adopt here, whichever
 *  lands first) raises `onSessionAdded`, and the UI gives it a tab behind
 *  the user's work. */
export async function startThread(params: StartThreadParams, brief: string): Promise<SessionMeta> {
  const { environmentId, ...create } = params;
  const link = registry.linkOf(environmentId);
  const spec = { ...create, agentType: agentTypeFor(params.threadType) };
  const bridged = await bridgesNewThreads(environmentId);
  const folds = hostFoldsCreate(environmentId);
  const bridge = bridged && folds ? await bridgeFor(environmentId).catch(() => null) : null;
  // A host that folds takes the brief with the create always: with the bridge when this Mac's id is known, else
  // without it (the thread runs without the Mac tools, as a failed bridge step leaves it), never a second request.
  const whole = !bridged || folds;
  const wire = await link.request<WireSessionMeta>("session.create", whole ? { ...spec, ...(bridge ? { bridge } : {}), firstMessage: brief } : spec);
  const meta: SessionMeta = { ...wire, environmentId };
  sessionStore.adopt(meta);
  if (whole) return meta;
  await bridgeNewThread(environmentId, meta.id);
  try {
    await link.request("session.send", { sessionId: meta.id, text: brief }, UI);
  } catch (error) {
    await link.request("session.delete", { sessionId: meta.id }).catch(() => undefined);
    throw error;
  }
  return meta;
}

export async function approve(
  sessionId: string,
  requestId: string | number,
  allow: boolean,
): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("session.approve", { sessionId, requestId: String(requestId), allow }, UI);
}

export async function answer(
  sessionId: string,
  requestId: string,
  answers: string[][] | null,
): Promise<void> {
  const link = linkFor(sessionId);
  await link.request("session.answer", { sessionId, requestId, answers }, UI);
}

export async function permission(sessionId: string, mode: RuntimeMode): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.permission", { sessionId, permission: policyForMode(mode) });
}

export async function tune(
  sessionId: string,
  patch: { fast?: boolean; ultrafast?: boolean; context1m?: boolean; model?: string },
): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.tune", { sessionId, ...patch });
}

export async function rename(sessionId: string, title: string): Promise<void> {
  const link = linkFor(sessionId);
  sessionStore.patch(sessionId, { title });
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.rename", { sessionId, title: title.trim().slice(0, 120) });
}

export async function archive(sessionId: string, archived: boolean, dormantExclude?: string[]): Promise<boolean> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return false;
  let confirmBatch: string | undefined;
  for (;;) {
    const reply = await link.request<ArchiveResult | null>("session.archive", {
      sessionId, archived,
      ...(dormantExclude || sessionStore.metaOf(sessionId)?.isMaster ? { report: true } : {}),
      ...(dormantExclude ? { dormantExclude } : {}),
      ...(confirmBatch ? { confirmBatch } : {}),
    }, UI);
    if (!reply) return true;
    if (reply.kind === "archive-skipped") return false;
    if (reply.kind === "restore-pending") {
      const { loadToast } = await import("../../components/ui/toaster");
      void loadToast().then(toast => toast(reply.message));
      return true;
    }
    if (!archived || dormantExclude || !reply.stamp || reply.stamp === confirmBatch) throw new Error(reply.message);
    const title = reply.stops === false ? "Archive this batch?" : "Stop and archive this batch?";
    if (!await confirmAction({ title, body: reply.message, action: "Archive" })) return false;
    confirmBatch = reply.stamp;
  }
}

/** Make a root thread a master, or stop it being one (CLAUDE.md "Master threads"). */
export async function setMaster(sessionId: string, master: boolean): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.setMaster", { sessionId, master });
}

export async function pin(sessionId: string, pinned: boolean): Promise<void> {
  const link = linkFor(sessionId);
  if (sessionStore.isDraft(sessionId)) return;
  await link.request("session.pin", { sessionId, pinned });
}

export async function remove(sessionId: string): Promise<void> {
  const link = linkFor(sessionId);
  // A provisional entry is a thread that exists on its host, never a draft:
  // the delete goes there, and the entry leaves here whatever the host knew.
  if (sessionStore.isProvisional(sessionId)) {
    await link.request("session.delete", { sessionId });
    sessionStore.forgetProvisional(sessionId);
    return;
  }
  if (sessionStore.isDraft(sessionId)) {
    sessionStore.mutate((prev) => prev.filter((s) => s.id !== sessionId));
    return;
  }
  await link.request("session.delete", { sessionId });
}
