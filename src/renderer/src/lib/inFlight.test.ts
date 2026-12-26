import { describe, expect, it } from "vitest";
import { newTab } from "./layout";
import {
  hasInFlightSessions,
  inFlightRefs,
  isInFlightSession,
  quitWhileBusyMessage,
} from "./inFlight";
import { newSession, type Session } from "./session";

function chat(
  cwd: string,
  patch: Partial<Session> = {},
): Session {
  const session = newSession("local", "cursor", cwd);
  session.blocks = [{ id: "u1", role: "user", text: "hello" }];
  return { ...session, ...patch, blocks: patch.blocks ?? session.blocks };
}

describe("isInFlightSession", () => {
  it("is true for a busy turn or a live approval", () => {
    expect(isInFlightSession(chat("/tmp/a"))).toBe(false);
    expect(isInFlightSession(chat("/tmp/a", { busy: true }))).toBe(true);
    expect(
      isInFlightSession(
        chat("/tmp/a", {
          blocks: [
            { id: "u1", role: "user", text: "hello" },
            {
              id: "a1",
              role: "approval",
              text: "run rm",
              approval: { requestId: 1 },
            },
          ],
        }),
      ),
    ).toBe(true);
  });
});

describe("inFlightRefs", () => {
  it("walks open tabs first, then parked busy sessions", () => {
    const parked = chat("/tmp/parked", { busy: true });
    const openBusy = chat("/tmp/open", { busy: true });
    const idle = chat("/tmp/idle");
    const blank = newSession("local", "cursor", "/tmp/blank");
    blank.busy = true;

    const tabs = [newTab(idle.id), newTab(openBusy.id)];
    expect(
      inFlightRefs([parked, openBusy, idle, blank], tabs),
    ).toEqual([
      { sessionId: openBusy.id, cwd: "/tmp/open" },
      { sessionId: parked.id, cwd: "/tmp/parked" },
    ]);
  });

  it("skips chats that were never persisted", () => {
    const blank = newSession("local", "cursor", "/tmp/a");
    blank.busy = true;
    expect(inFlightRefs([blank], [newTab(blank.id)])).toEqual([]);
    expect(hasInFlightSessions([blank])).toBe(true);
  });
});

describe("quitWhileBusyMessage", () => {
  it("counts threads, names the app and says they resume on reopen", () => {
    expect(quitWhileBusyMessage(1)).toBe("1 thread is still running. Quit anyway? It resumes when you reopen Docket.");
    expect(quitWhileBusyMessage(3)).toBe("3 threads are still running. Quit anyway? They resume when you reopen Docket.");
  });
});
