// @vitest-environment jsdom
/**
 * The line above a composer and the layout's part of it (needLinePort.ts): with nothing bound the
 * line counts every agent that waits, as it always did; bound, an agent the port calls quiet is left out.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { needCleared } from "@shared/needEnds";
import { sessionStore } from "../tcserver/store";
import { FakeMetaLink, wireMeta } from "../../test/fakeMetaLink";
import { useAskNeed } from "./agents";
import { needLinePort } from "./needLinePort";

const flush = () => act(() => new Promise((r) => setTimeout(r, 20)));

describe("useAskNeed and the need line's port", () => {
  let link: FakeMetaLink;
  let last: ReturnType<typeof useAskNeed>;
  function Probe() {
    last = useAskNeed("root");
    return null;
  }

  beforeEach(async () => {
    sessionStore.reset();
    link = new FakeMetaLink();
    link.metas = [wireMeta("root", { status: "watching" }), wireMeta("kid", { parentId: "root", status: "waiting" }), wireMeta("other", { parentId: "root", status: "waiting" })];
    sessionStore.attach(link);
    await sessionStore.ready();
  });
  afterEach(() => {
    cleanup();
    needLinePort.adds = null;
    sessionStore.reset();
  });

  it("counts an agent he cleared while nothing is bound, as the old app does", async () => {
    render(<Probe />);
    await flush();
    link.push({ push: "session", session: wireMeta("kid", { parentId: "root", status: "waiting", clearedNeed: { at: 1, own: "waiting" } }) });
    await flush();
    expect(last?.ids).toEqual(["kid", "other"]);
  });

  it("leaves out an agent the bound port calls quiet, and ends with the last", async () => {
    needLinePort.adds = { askQuiet: (asker) => needCleared.own(asker), sendQuiet: () => false, Clear: () => null };
    render(<Probe />);
    await flush();
    expect(last?.ids).toEqual(["kid", "other"]);
    link.push({ push: "session", session: wireMeta("kid", { parentId: "root", status: "waiting", clearedNeed: { at: 1, own: "waiting" } }) });
    await flush();
    expect(last?.ids).toEqual(["other"]);
    link.push({ push: "session", session: wireMeta("other", { parentId: "root", status: "waiting", clearedNeed: { at: 2, own: "waiting" } }) });
    await flush();
    expect(last).toBeNull();
  });
});
