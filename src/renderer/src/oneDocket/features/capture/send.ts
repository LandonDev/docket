import { captureName, messageText, sendVerb, type Capture } from "@shared/aim";
import type { Attachment as WireAttachment } from "@shared/events";
import { AttachmentReason, attachLine, hostSource, uploadFile, type Source } from "../../../lib/attachmentUpload";
import { ConnectionLostError, TimeoutError } from "../../../lib/connection/transport";

/**
 * The send (docs/agents/capture.md "It is his message"): the capture's files
 * go up to the host of the thread he picked, through the composer's own
 * upload (`attachment.begin`, `chunk`, `commit`), and his words go in as his
 * composer would send them: a turn of a thread at rest, a steer into one at
 * work, the queue of a paused one. It runs only from his Send, on the
 * draft's own target: the one computer it names and no other.
 */

/** The computer the capture's files are on: this one. */
export const HERE = "local";

export interface SendLink {
  request<T>(method: string, params?: unknown, options?: { lane?: "ui" }): Promise<T>;
}

export interface SendDeps {
  /** The open link to a computer; it throws when that computer is out of reach. */
  link(environmentId: string): Promise<SendLink>;
  upload?: typeof uploadFile;
  source?: (environmentId: string, path: string) => Promise<Source>;
}

/** A send that did not go, as a code `failWords` words, or as words already his to read. */
export class SendFailure extends Error {
  constructor(readonly why: string) {
    super(why);
    this.name = "SendFailure";
  }
}

export function failureOf(error: unknown): string {
  if (error instanceof SendFailure) return error.why;
  if (error instanceof TimeoutError) return "silent";
  if (error instanceof ConnectionLostError) return "unreachable";
  // An upload's own reason is worded for him already ("Not connected", "report.pdf is 3 MB, over the limit…").
  if (error instanceof AttachmentReason) return error.message;
  const message = error instanceof Error ? error.message : "";
  if (/^(bad request|forbidden|attachment too large)/.test(message)) return attachLine(error);
  return "undelivered";
}

export interface Sent {
  environmentId: string;
  sessionId: string;
  seq?: number;
}

type QueueAnswer = { kind: "queued"; item: { id: string } } | { kind: "steered"; id: string } | null;
/** One stored row as `session.events` answers it; an older host answered `{ events }`. */
type Row = { seq?: number; event?: { type?: string; text?: string } };

export async function deliver(capture: Capture, deps: SendDeps): Promise<Sent> {
  const target = capture.target;
  if (!target || !capture.picture) throw new SendFailure("no-target");
  const environmentId = target.kind === "new-chat" ? HERE : target.environmentId;
  const link = await deps.link(environmentId);
  const upload = deps.upload ?? uploadFile;
  const source = deps.source ?? hostSource;

  let sessionId: string;
  // What the thread was doing when this computer last heard: the host itself queues a message that meets a live turn.
  let status = "idle";
  let made = false;
  if (target.kind === "thread") {
    sessionId = target.sessionId;
    status = target.status ?? "idle";
  } else {
    // A new thread is made on its project's host first; a new chat outside every workspace, on this computer.
    const created = await link.request<{ id: string }>("session.create", { threadType: "chat", agentType: "implementer", ...(target.kind === "new-thread" ? { projectId: target.projectId } : { workspaceId: null }) }, { lane: "ui" });
    sessionId = created.id;
    made = true;
  }

  const name = captureName(capture);
  const put = async (path: string, fileName: string, mime: string): Promise<string> =>
    (await upload({ threadEnv: environmentId, sessionId, name: fileName, mime, source: await source(HERE, path) })).path;
  const attachments: WireAttachment[] = [];
  try {
    const picture = await put(capture.picture.path, `${name}.jpg`, "image/jpeg");
    const textPath = capture.textPath ? await put(capture.textPath, `${name}.md`, "text/markdown") : undefined;
    attachments.push({ kind: "appshot", path: picture, name, mime: "image/jpeg", ...(textPath ? { textPath } : {}) });
    for (const crop of capture.crops) {
      const cropName = `${name} · mark ${crop.n}`;
      attachments.push({ kind: "image", path: await put(crop.path, `${cropName}.jpg`, "image/jpeg"), name: cropName, mime: "image/jpeg" });
    }
  } catch (error) {
    // A thread this send made and nothing reached goes again, with what was uploaded into it: a retry makes a fresh one.
    if (made) await link.request("session.delete", { sessionId }, { lane: "ui" }).catch(() => undefined);
    throw error;
  }

  const text = messageText(capture);
  const verb = sendVerb(status);
  if (verb === "send") await link.request("session.send", { sessionId, text, attachments }, { lane: "ui" });
  else {
    // As his composer steers: into the live turn, and where the host only queued it, sent into the turn now.
    const added = await link.request<QueueAnswer>("queue.add", { sessionId, text, attachments, ...(verb === "steer" ? { steer: true } : {}) });
    if (verb === "steer" && added && "kind" in added && added.kind === "queued") await link.request("queue.steer", { sessionId, messageId: added.item.id });
  }

  // His row's place, for the list of what he asked for: asked once, and left out when the host does not say.
  let seq: number | undefined;
  if (verb === "send") {
    try {
      const page = await link.request<Row[] | { events?: Row[] }>("session.events", { sessionId, tail: 1 });
      const rows = Array.isArray(page) ? page : (page.events ?? []);
      seq = [...rows].reverse().find((r) => r.event?.type === "user-text" && r.event.text === text)?.seq;
    } catch {
      // the message went; only its place is unknown
    }
  }
  return { environmentId, sessionId, ...(seq !== undefined ? { seq } : {}) };
}
