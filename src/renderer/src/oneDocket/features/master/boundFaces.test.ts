/**
 * The faces OneApp binds beside a master's work log (OneApp.tsx): the sister's with her tab mark and her fold-control
 * dot, Resources' with neither, both lazy; and the sign the Transcript face wears, read from the master's own state.
 */
import { describe, expect, it } from "vitest";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { resourcesFace } from "../resources/face";
import { sisterFace } from "../sister";
import { transcriptSign } from "./faces";

describe("the faces One Docket binds", () => {
  it("the sister marks her tab and the folded pane's control; Resources marks nothing", () => {
    expect(sisterFace.Mark).toBeTypeOf("function");
    expect(sisterFace.Unseen).toBeTypeOf("function");
    expect(resourcesFace.Mark).toBeUndefined();
    expect(resourcesFace.Unseen).toBeUndefined();
    for (const face of [sisterFace, resourcesFace]) expect((face.Body as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for("react.lazy"));
  });
});

describe("the Transcript tab's sign", () => {
  const meta = (over: Partial<SessionMeta>): SessionMeta => ({ id: "m", environmentId: "local", status: "idle", archived: false, isMaster: true, createdAt: 1, updatedAt: 1, ...over }) as SessionMeta;
  const agents = (n: number) => ({ tasks: [], agents: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, title: `Agent ${i}` })) }) as unknown as NonNullable<SessionMeta["background"]>;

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

  it("reads the tree as a thread's row does: paused anywhere, or a failure he can continue, is not working", () => {
    expect(transcriptSign(meta({ status: "running", treeHasPaused: true }))).toBeNull();
    expect(transcriptSign(meta({ status: "watching", treeCanContinue: true }))).toBeNull();
  });
});
