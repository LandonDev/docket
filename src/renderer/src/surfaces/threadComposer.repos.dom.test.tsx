// @vitest-environment jsdom
/** The undo strip of a job's thread: none for the job's files, one for the repos it opened (row 42). */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../chrome/ConnectionLine", () => ({ useEnvironmentBlock: () => ({ degraded: null, name: "local", text: null }), ConnectionLine: () => null }));
vi.mock("../chrome/Composer", () => ({ Composer: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../lib/macBridge", () => ({ useMacBridgeRequests: () => [] }));
vi.mock("../chrome/SessionReview", () => ({ SessionReview: ({ cwd }: { cwd: string }) => <i data-review={cwd} /> }));

import { drawOpenedRepos } from "../lib/openedRepos";
import { newSession, type Session } from "../lib/session";
import { sessionStore } from "../lib/tcserver/store";
import { sessionReviewChunk } from "./chunks";
import { ThreadComposer, type SessionActions } from "./threadChat";

const repo = { linkId: "l", sector: "job", workspaceId: "w", projectId: null, base: "/b", target: "main", cwd: "/own" };
const noop = () => {};
beforeEach(() => sessionStore.reset());
afterEach(cleanup);

async function strip(id: string, over: object): Promise<string | undefined> {
  act(() => sessionStore.adopt({ id, title: "T", status: "idle", environmentId: "local", scope: "work", cwd: "/job", updatedAt: 1, ...over } as never));
  await sessionReviewChunk.load();
  const session = { ...newSession("local"), id, scope: "work", cwd: "/job" } as Session;
  const { container } = render(<ThreadComposer session={session} actions={{} as SessionActions} visible focused={false} hotkeys={false} onFocus={noop} onOpenDiff={noop} />);
  return container.querySelector<HTMLElement>("[data-review]")?.dataset.review;
}

it("offers Undo and Keep for the repo it opened, in One Docket alone", async () => {
  expect(await strip("w1", { openedRepo: repo })).toBeUndefined();
  const off = drawOpenedRepos();
  expect(await strip("w2", { openedRepo: repo })).toBe("/own");
  expect(await strip("w3", {})).toBeUndefined();
  off();
});
