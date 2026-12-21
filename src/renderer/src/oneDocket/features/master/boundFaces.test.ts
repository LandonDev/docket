/**
 * The faces OneApp binds beside a master's work log (OneApp.tsx): the sister's and Resources', each with its tab's
 * mark and its fold-control dot, both lazy; and the sign the Transcript face wears, read from the master's own state
 * and from his own press.
 */
import { describe, expect, it } from "vitest";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { resourcesFace } from "../resources/face";
import { sisterFace } from "../sister";
import { threadStatus } from "../../../lib/threadStripModel";
import { lastSend, signFromPress, transcriptSign } from "./faces";

describe("the faces One Docket binds", () => {
  it("the sister and Resources each mark their tab and the folded pane's control", () => {
    for (const face of [sisterFace, resourcesFace]) {
      expect(face.Mark).toBeTypeOf("function");
      expect(face.Unseen).toBeTypeOf("function");
    }
    for (const face of [sisterFace, resourcesFace]) expect((face.Body as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for("react.lazy"));
  });
});

describe("the Transcript tab's sign", () => {
  const meta = (over: Partial<SessionMeta>): SessionMeta => ({ id: "m", environmentId: "local", status: "idle", archived: false, isMaster: true, createdAt: 1, updatedAt: 1, ...over }) as SessionMeta;
  const agents = (n: number) => ({ tasks: [], agents: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, title: `Agent ${i}` })) }) as unknown as NonNullable<SessionMeta["background"]>;
  const batch = { tasks: [], agents: [], batch: { total: 7, waiting: 3 } } as unknown as NonNullable<SessionMeta["background"]>;

  it("is working while the master's turn runs or starts", () => {
    expect(transcriptSign(meta({ status: "running" }))).toBe("working");
    expect(transcriptSign(meta({ status: "starting" }))).toBe("working");
  });

  it("is watching while its turn ended behind what it keeps watching: the host's own status, or subagents still at work under a settled turn", () => {
    expect(transcriptSign(meta({ status: "watching" }))).toBe("watching");
    expect(transcriptSign(meta({ status: "idle", background: agents(2) }))).toBe("watching");
    expect(transcriptSign(meta({ status: "done", background: agents(1) }))).toBe("watching");
  });

  it("is nothing at rest, and nothing for the states the board's head and Needs you say", () => {
    for (const status of ["idle", "done", "waiting", "paused", "error", "queued", "stopped"] as const) expect([status, transcriptSign(meta({ status }))]).toEqual([status, null]);
    expect(transcriptSign(meta({ status: "idle", background: agents(0) }))).toBeNull();
  });

  it("says what the transcript's own foot says of the turn (TurnEnd.tsx), whatever the batch does", () => {
    // The foot's reading: the live working line while the turn runs, the watching line when this is watching.
    const foot = (m: SessionMeta) => (m.status === "starting" || m.status === "running" ? "working" : threadStatus({ status: m.status, background: m.background, activity: m.activity }).state === "watching" ? "watching" : null);
    const cases = [
      meta({ status: "running" }),
      // A master at rest over a batch at work: its row reads Running (`masterRunning`); its transcript, and this tab, watching.
      meta({ status: "watching", background: batch, activity: "Waiting on 3 of 7 threads" }),
      // A master whose host calls it idle while its batch works: the row reads Running; the transcript has no line, the tab no sign.
      meta({ status: "idle", background: batch }),
      meta({ status: "idle", background: agents(2) }),
      meta({ status: "done" }),
      meta({ status: "waiting" }),
    ];
    for (const m of cases) expect([m.status, transcriptSign(m)]).toEqual([m.status, foot(m)]);
    expect(cases.map(transcriptSign)).toEqual(["working", "watching", null, "watching", null, null]);
  });

  it("reads the master's own turn, not its tree: a paused thread or a failure he can continue elsewhere hides no running turn", () => {
    expect(transcriptSign(meta({ status: "running", treeHasPaused: true }))).toBe("working");
    expect(transcriptSign(meta({ status: "watching", treeCanContinue: true }))).toBe("watching");
  });
});

describe("the sign from his press", () => {
  it("is working while the window holds the master's session busy, whatever the host last said, and the host's own sign otherwise", () => {
    expect(signFromPress(null, true, "idle")).toBe("working");
    expect(signFromPress("watching", true, "watching")).toBe("working");
    expect(signFromPress("working", true, "running")).toBe("working");
    // A send that failed: the window let the session go.
    expect(signFromPress(null, false, "idle")).toBeNull();
    expect(signFromPress("watching", false, "watching")).toBe("watching");
  });

  it("is nothing for a master that waits on him, busy as it is", () => {
    expect(signFromPress(null, true, "waiting")).toBeNull();
  });

  it("names his newest unechoed message, once per press, and nothing once the transcript moved on", () => {
    const user = (id: string, pending: boolean) => ({ id, role: "user" as const, text: "Go", pending });
    expect(lastSend(undefined)).toBe("");
    expect(lastSend({ blocks: [] })).toBe("");
    expect(lastSend({ blocks: [user("pending:4", true)] as never })).toBe("pending:4");
    // Echoed by the host, or followed by the master's words: no send is waiting at the end.
    expect(lastSend({ blocks: [user("u1", false)] as never })).toBe("");
    expect(lastSend({ blocks: [user("pending:4", true), { id: "a1", role: "assistant", text: "On it" }] as never })).toBe("");
  });
});
