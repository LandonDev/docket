import { describe, expect, it } from "vitest";
import type { AimTarget, Capture } from "@shared/aim";
import { ConnectionLostError, TimeoutError } from "../../../lib/connection/transport";
import { AttachmentReason } from "../../../lib/attachmentUpload";
import { deliver, failureOf, HERE, SendFailure, type SendDeps } from "./send";

const THREAD: AimTarget = { kind: "thread", environmentId: "box", sessionId: "s1", title: "Tide chart", status: "idle" };

const capture = (over: Partial<Capture> = {}): Capture => ({
  id: "cap1",
  at: 0,
  takenOn: "This Mac",
  picture: { path: "/data/captures/cap1/picture.jpg", width: 920, height: 536, of: "window" },
  crops: [{ n: 1, path: "/data/captures/cap1/crop-1.jpg", width: 200, height: 80 }],
  marks: [
    { n: 1, kind: "thing", rect: { x: 0, y: 0, w: 0.2, h: 0.1 }, note: "Make it filled", what: 'button "Book a mooring"', source: { via: "ax", app: "TextEdit", window: "Untitled" } },
    { n: 2, kind: "area", rect: { x: 0.5, y: 0.5, w: 0.2, h: 0.1 }, note: "", what: "area 240 × 96 at 620, 402 · picture only", source: { via: "picture", app: "TextEdit", window: "Untitled" } },
  ],
  textPath: "/data/captures/cap1/capture.md",
  target: THREAD,
  ...over,
});

/** Every computer a send touched, and what it asked of each. */
function rig(answers: Record<string, unknown> = {}) {
  const asked: { env: string; method: string; params: unknown }[] = [];
  const read: { env: string; path: string }[] = [];
  const uploaded: { env: string; sessionId: string; name: string }[] = [];
  const deps: SendDeps = {
    link: async (env) => ({
      request: async <T,>(method: string, params?: unknown) => {
        asked.push({ env, method, params });
        const answer = answers[method];
        if (answer instanceof Error) throw answer;
        return answer as T;
      },
    }),
    source: async (env, path) => {
      read.push({ env, path });
      return { size: 4, sha256: "x", read: async () => "" };
    },
    upload: async (o) => {
      uploaded.push({ env: o.threadEnv, sessionId: o.sessionId, name: o.name });
      return { path: `/host/attachments/${o.sessionId}/${o.name}`, size: 4 } as never;
    },
  };
  return { deps, asked, read, uploaded };
}

describe("a capture's send", () => {
  it("uploads the picture, the facts and the crops to the thread's host and sends his words as one message", async () => {
    const r = rig({ "session.events": [{ seq: 41, event: { type: "user-text", text: "older" } }, { seq: 42, event: { type: "user-text", text: "1. Make it filled" } }, { seq: 43, event: { type: "status", text: "running" } }] });
    const sent = await deliver(capture(), r.deps);
    expect(r.uploaded).toEqual([
      { env: "box", sessionId: "s1", name: "TextEdit — Untitled.jpg" },
      { env: "box", sessionId: "s1", name: "TextEdit — Untitled.md" },
      { env: "box", sessionId: "s1", name: "TextEdit — Untitled · mark 1.jpg" },
    ]);
    const send = r.asked.find((a) => a.method === "session.send")!;
    expect(send.env).toBe("box");
    expect(send.params).toEqual({
      sessionId: "s1",
      text: "1. Make it filled",
      attachments: [
        { kind: "appshot", path: "/host/attachments/s1/TextEdit — Untitled.jpg", name: "TextEdit — Untitled", mime: "image/jpeg", textPath: "/host/attachments/s1/TextEdit — Untitled.md" },
        { kind: "image", path: "/host/attachments/s1/TextEdit — Untitled · mark 1.jpg", name: "TextEdit — Untitled · mark 1", mime: "image/jpeg" },
      ],
    });
    expect(sent).toEqual({ environmentId: "box", sessionId: "s1", seq: 42 });
  });

  it("goes to the one computer the draft names: nothing is asked of another, and files are read from this one alone", async () => {
    const r = rig({ "session.events": [] });
    await deliver(capture(), r.deps);
    expect(new Set(r.asked.map((a) => a.env))).toEqual(new Set(["box"]));
    expect(new Set(r.uploaded.map((u) => u.env))).toEqual(new Set(["box"]));
    expect(new Set(r.read.map((x) => x.env))).toEqual(new Set([HERE]));
    expect(r.read.every((x) => x.path.startsWith("/data/captures/cap1/"))).toBe(true);
  });

  it("refuses a draft with no target or no picture, before anything is asked", async () => {
    const r = rig();
    await expect(deliver(capture({ target: undefined }), r.deps)).rejects.toMatchObject({ why: "no-target" });
    await expect(deliver(capture({ picture: undefined }), r.deps)).rejects.toMatchObject({ why: "no-target" });
    expect(r.asked).toEqual([]);
    expect(r.uploaded).toEqual([]);
  });

  it("copies the files into a thread of this computer too, so the thread keeps them when this draft's go", async () => {
    const r = rig({ "session.events": [] });
    await deliver(capture({ target: { ...THREAD, environmentId: HERE } as AimTarget }), r.deps);
    expect(r.uploaded.map((u) => u.env)).toEqual([HERE, HERE, HERE]);
  });

  it("steers a thread at work as his composer does, and sends a queued one into the turn", async () => {
    const r = rig({ "queue.add": { kind: "queued", item: { id: "q1" } } });
    const sent = await deliver(capture({ target: { ...THREAD, status: "running" } as AimTarget }), r.deps);
    expect(r.asked.map((a) => a.method)).toEqual(["queue.add", "queue.steer"]);
    expect(r.asked[0]!.params).toMatchObject({ sessionId: "s1", text: "1. Make it filled", steer: true });
    expect(r.asked[1]!.params).toEqual({ sessionId: "s1", messageId: "q1" });
    expect(sent).toEqual({ environmentId: "box", sessionId: "s1" });

    const steered = rig({ "queue.add": { kind: "steered", id: "x" } });
    await deliver(capture({ target: { ...THREAD, status: "waiting" } as AimTarget }), steered.deps);
    expect(steered.asked.map((a) => a.method)).toEqual(["queue.add"]);
  });

  it("queues behind a pause and steers nothing", async () => {
    const r = rig({ "queue.add": { kind: "queued", item: { id: "q1" } } });
    await deliver(capture({ target: { ...THREAD, status: "paused" } as AimTarget }), r.deps);
    expect(r.asked.map((a) => a.method)).toEqual(["queue.add"]);
    expect(r.asked[0]!.params).not.toHaveProperty("steer");
  });

  it("makes a new thread on its project's host first, and a new chat on this computer outside every workspace", async () => {
    const r = rig({ "session.create": { id: "new1" }, "session.events": [] });
    await deliver(capture({ target: { kind: "new-thread", environmentId: "box", workspaceId: "harbor", workspace: "Harbor", projectId: "p1" } }), r.deps);
    expect(r.asked[0]).toEqual({ env: "box", method: "session.create", params: { threadType: "chat", agentType: "implementer", projectId: "p1" } });
    expect(r.uploaded.every((u) => u.sessionId === "new1")).toBe(true);

    const chat = rig({ "session.create": { id: "chat1" }, "session.events": [] });
    const sent = await deliver(capture({ target: { kind: "new-chat" } }), chat.deps);
    expect(chat.asked[0]).toEqual({ env: HERE, method: "session.create", params: { threadType: "chat", agentType: "implementer", workspaceId: null } });
    expect(sent.environmentId).toBe(HERE);
  });

  it("sends a whole window with its text file and his note alone", async () => {
    const r = rig({ "session.events": [] });
    await deliver(capture({ marks: [], crops: [], window: { app: "TextEdit", title: "Untitled" }, note: "See this", textPath: "/data/captures/cap1/window.md" }), r.deps);
    expect(r.asked.find((a) => a.method === "session.send")!.params).toMatchObject({ text: "See this" });
    expect(r.uploaded).toHaveLength(2);
  });

  it("says the message went even when the host does not say where its row is", async () => {
    const r = rig({ "session.events": new Error("no such method") });
    expect(await deliver(capture(), r.deps)).toEqual({ environmentId: "box", sessionId: "s1" });
  });

  it("sends nothing when an upload fails", async () => {
    const r = rig();
    r.deps.upload = async () => {
      throw new ConnectionLostError("connection closed");
    };
    await expect(deliver(capture(), r.deps)).rejects.toBeInstanceOf(ConnectionLostError);
    expect(r.asked).toEqual([]);
  });

  it("deletes a thread it made when an upload fails, so a retry leaves no empty one behind", async () => {
    const r = rig({ "session.create": { id: "new1" } });
    let n = 0;
    r.deps.upload = async (o) => {
      if ((n += 1) === 2) throw new ConnectionLostError("connection closed");
      return { path: `/host/${o.name}`, size: 1 } as never;
    };
    await expect(deliver(capture({ target: { kind: "new-chat" } }), r.deps)).rejects.toBeInstanceOf(ConnectionLostError);
    expect(r.asked.map((a) => a.method)).toEqual(["session.create", "session.delete"]);
    expect(r.asked[1]!.params).toEqual({ sessionId: "new1" });
  });

  it("words a failure as a code, or passes on words already his to read", () => {
    expect(failureOf(new SendFailure("unreachable"))).toBe("unreachable");
    expect(failureOf(new TimeoutError("session.send", 30_000))).toBe("silent");
    expect(failureOf(new ConnectionLostError("not connected"))).toBe("unreachable");
    expect(failureOf(new AttachmentReason("shot.jpg is 30 MB, over the 20 MB limit for attachments to this host"))).toContain("over the 20 MB limit");
    expect(failureOf(new Error("attachment too large: 30000000"))).toBe("It is over the thread's host's limit for attachments");
    expect(failureOf(new Error("ENOENT: /private/secret/path"))).toBe("undelivered");
  });
});
