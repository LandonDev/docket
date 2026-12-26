// @vitest-environment jsdom
/**
 * Everything that names a thread it did not open, on the real store and a host that lists no archived thread: each
 * reads as it does with the whole archive here, for one ask of what it names.
 */
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AwayReviewDialog } from "../../chrome/AwayReviewDialog";
import { columnHolds } from "../../chrome/WorkspaceSessions";
import { useThreadMenu } from "../../chrome/useThreadMenu";
import { TooltipProvider } from "../../components/ui/tooltip";
import type { Block, Forwarded } from "../session";
import { SelectSessionContext } from "../../surfaces/AgentMarkdown";
import { useThreadNames } from "../../surfaces/servers/threads";
import { ToolDetails } from "../../surfaces/ToolDetails";
import { ForwardedQuote } from "../../surfaces/transcript/ForwardedQuote";
import { PlanHandoffRow } from "../../surfaces/transcript/PlanHandoffRow";
import { useTempcodeMailKit } from "../../work/mail/kit";
import { useBoardLayout } from "../../surfaces/threads/master/useMasterModel";
import { FakeMetaLink, wireMeta } from "../../test/fakeMetaLink";
import { useAgentTitle } from "../agentTitle";
import { threadMentionsToTitles, useThreadTitles } from "../threadMentions";
import { useSessionMetasWhere } from "./metaSelect";
import { sessionStore } from "./store";
import type { SessionMeta } from "./types";

class AskLink extends FakeMetaLink {
  features = ["list.ids"];
  archived: Omit<SessionMeta, "environmentId">[] = [];
  asks: (string[] | "archive")[] = [];
  override request<T>(method: string, params?: { archived?: boolean; ids?: string[] }): Promise<T> {
    if (method !== "session.list" || !params?.archived) return super.request(method);
    this.asks.push(params.ids ?? "archive");
    return Promise.resolve(this.archived.filter((m) => !params.ids || params.ids.includes(m.id)) as T);
  }
}

let link: AskLink;
beforeEach(async () => {
  link = new AskLink();
  link.archived = [
    wireMeta("oldmaps1", { title: "Draw the maps", archived: true, status: "idle", projectId: "p" }),
    wireMeta("plan", { title: "The plan of it", archived: true, status: "idle", threadType: "planning", masterId: "m" }),
    wireMeta("upper", { title: "The upper master", archived: true, status: "idle", isMaster: true }),
    wireMeta("other", { archived: true }),
  ];
  link.metas = [wireMeta("m", { title: "The master", isMaster: true, masterId: "upper" }), wireMeta("buildit1", { title: "Build it", masterId: "m", planThreadId: "plan" })];
  sessionStore.attach(link);
  await sessionStore.ready();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStore.reset();
});

it("a mention of an archived thread gets its title, and what read it is told by a new function", async () => {
  const text = "As @thread:oldmaps1 said";
  const { result } = renderHook(() => useThreadTitles(text));
  const before = result.current;
  await waitFor(() => expect(threadMentionsToTitles(text, result.current)).toBe("As @Draw the maps said"));
  expect(result.current).not.toBe(before);
  expect(link.asks).toEqual([["oldmaps1"]]);
});

it("an archived agent's row gets its title", async () => {
  const { result } = renderHook(() => useAgentTitle(`env_${"b".repeat(22)}:oldmaps1`, { stamped: "a stamp" }));
  await waitFor(() => expect(result.current.title).toBe("Draw the maps"));
  expect(link.asks).toEqual([["oldmaps1"]]);
});

it("the Servers record names an archived thread, and says one no host knows is no longer here", async () => {
  const far = `env_${"b".repeat(22)}:oldmaps1`;
  const { result } = renderHook(() => useThreadNames([far, "nobody"]));
  await waitFor(() => expect(result.current(far)).toBe("Draw the maps"));
  expect(result.current("nobody")).toBe("A thread no longer here");
  expect(link.asks).toEqual([["oldmaps1", "nobody"]]);
});

it("a plan's handoff line says its build is archived", async () => {
  render(<PlanHandoffRow block={{ id: "h", role: "system", text: "", planHandoff: { id: "oldmaps1", title: "Build it", how: "auto" } } as unknown as Block} />);
  expect(await screen.findByText("Archived")).toBeTruthy();
  expect(link.asks).toEqual([["oldmaps1"]]);
});

it("a forwarded message's archived thread is a press", async () => {
  const forwarded = { from: { title: "A thread", ref: { threadId: "box:oldmaps1" } }, quote: "words" } as unknown as Forwarded;
  render(
    <SelectSessionContext.Provider value={() => {}}>
      <ForwardedQuote forwarded={forwarded} quoteRef={{ current: null }} expanded spaced={false} />
    </SelectSessionContext.Provider>,
  );
  expect(await screen.findByRole("button", { name: "Draw the maps" })).toBeTruthy();
  expect(link.asks).toEqual([["oldmaps1"]]);
});

it("the Away review names a thread archived since", async () => {
  render(<AwayReviewDialog threads={[{ environmentId: "local", sessionId: "oldmaps1", count: 2 }] as never} onOpen={() => {}} onClose={() => {}} />);
  expect(await screen.findByText("Draw the maps")).toBeTruthy();
  expect(link.asks).toEqual([["oldmaps1"]]);
});

it("a build's row on the board takes its archived plan's title, and the master above is here for its rules", async () => {
  const none: never[] = [];
  const live = () => true;
  const { result } = renderHook(() => useBoardLayout("m", none, none, live));
  expect(result.current.rows.map((row) => row.planId)).toEqual([null]);
  await waitFor(() => expect(result.current.rows.map((row) => row.planId)).toEqual(["plan"]));
  expect(sessionStore.metaOf("upper")?.title).toBe("The upper master");
  expect(link.asks).toEqual([["upper", "plan"]]);
});

it("nothing is asked for a thread already here, and a name no host knows is asked once", async () => {
  const first = renderHook(() => useThreadTitles("@thread:buildit1 and @thread:nobody01"));
  await waitFor(() => expect(link.asks).toEqual([["nobody01"]]));
  first.unmount();
  renderHook(() => useThreadTitles("@thread:nobody01 again"));
  await act(async () => {});
  expect(link.asks).toEqual([["nobody01"]]);
});

it("a mail draft says which archived thread wrote it, asks once however often it draws, and moves no listener in a draw", async () => {
  let drawing = false;
  let heard = 0;
  const during = () => void (heard += Number(drawing));
  const offs = [sessionStore.onMetaChange(during), sessionStore.subscribe(during)];
  const ask = sessionStore.want.bind(sessionStore);
  const want = vi.spyOn(sessionStore, "want").mockImplementation((ids) => (during(), ask(ids)));
  const Drafted = ({ ids }: { ids: string[] }) => {
    const labelOf = useTempcodeMailKit().originLabel!;
    drawing = true;
    const made = ids.map((threadId) => labelOf({ origin: { app: "tempcode", threadId, host: "box" } }));
    drawing = false;
    return made.map((one, i) => <p key={i}>{[one?.label, one?.name].filter(Boolean).join(" ")}</p>);
  };
  const ids = ["oldmaps1", "nobodys1", "nobodys2"];
  const view = render(<Drafted ids={ids} />);
  expect(screen.getAllByText("Drafted in a thread")).toHaveLength(3);
  await waitFor(() => expect(screen.getByText("Drafted in Draw the maps")).toBeTruthy());
  for (let i = 0; i < 20; i++) view.rerender(<Drafted ids={[...ids]} />);
  await act(async () => {});
  expect(want).toHaveBeenCalledTimes(3);
  expect(link.asks).toEqual([ids]);
  expect(heard).toBe(0);
  for (const off of offs) off();
});

it("an ask starts nothing in the tick it is made in: no listener of the store hears of it there", async () => {
  let heard = 0;
  const offs = [sessionStore.onMetaChange(() => void heard++), sessionStore.subscribe(() => void heard++)];
  sessionStore.want(["oldmaps1", "nobody", "m"]);
  expect(heard).toBe(0);
  expect(link.asks).toEqual([]);
  await waitFor(() => expect(sessionStore.metaOf("oldmaps1")).not.toBeNull());
  expect(heard).toBeGreaterThan(0);
  for (const off of offs) off();
});

it("an opened call's fields name an archived thread", async () => {
  render(
    <TooltipProvider>
      <ToolDetails block={{ id: "t", role: "tool", text: "app_send", tool: { name: "mcp__app__app_send", callId: "c", status: "completed", input: { threadId: "oldmaps1", words: "Go on" } } } as Block} />
    </TooltipProvider>,
  );
  await waitFor(() => expect(screen.getByText("Draw the maps")).toBeTruthy());
  expect(link.asks).toEqual([["oldmaps1"]]);
});

it("a thread's menu brings the archived master above it here before its dialogs open", async () => {
  const { result } = renderHook(() => useThreadMenu());
  act(() => result.current.onOpenChange("m", true));
  await waitFor(() => expect(sessionStore.metaOf("upper")?.title).toBe("The upper master"));
  expect(link.asks).toEqual([["upper"]]);
});

it("a thread that is only named is no part of the rail: it draws nothing there and is not counted as archived, until its project's archive is listed", async () => {
  const projects = [{ id: "p", workspaceId: "w", cwd: "/p" }] as unknown as Parameters<typeof columnHolds>[1];
  const keep = columnHolds("w", projects, [{ id: "w", path: "/w" }] as unknown as Parameters<typeof columnHolds>[2]);
  let draws = 0;
  const { result } = renderHook(() => (draws++, useSessionMetasWhere(keep).filter((m) => m.archived).map((m) => m.id)));
  const before = draws;
  let told = 0;
  const off = sessionStore.onMetaChange(() => void told++);
  await act(() => sessionStore.namedBy("local", ["oldmaps1"]));
  await act(() => waitFor(() => expect(told).toBeGreaterThan(0)));
  off();
  expect(sessionStore.metaOf("oldmaps1")?.title).toBe("Draw the maps");
  expect(draws).toBe(before);
  expect(result.current).toEqual([]);
  await act(() => sessionStore.ensureArchived("local", "p"));
  expect(result.current).toContain("oldmaps1");
});
