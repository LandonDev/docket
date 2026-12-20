import { describe, expect, it, vi } from "vitest";
import type { AskEvent } from "@shared/askList";
import type { EnvLink } from "../../../lib/connection/link";
import { createAsksStore, keepAsks, stillWrongWords } from "./store";

const said = (ask: string, at: number, words: string): AskEvent => ({ id: `${ask}-${at}`, ask, at, by: "thread", kind: "said", words });

type Push = { push: string; askList?: AskEvent[] };
function fakeLink(features: string[] = ["askList"]) {
  const pushes = new Set<(push: Push) => void>();
  const request = vi.fn(async (method: string, params: { watch?: boolean; press?: string; id?: string }) => {
    if (method === "askList.get") return { askList: params.watch === false ? [] : [said("a", 1, "One"), said("b", 2, "Two")] };
    if (method === "askList.press") return { askList: [{ id: "w", ask: params.id, at: 9, by: "him", kind: "wrong" }] };
    throw new Error("unexpected " + method);
  });
  const link = {
    environmentId: "local",
    connected: true,
    transport: { hello: { environmentId: "mac", features } },
    request,
    onOpen: () => () => {},
    onClose: () => () => {},
    onPush: (listener: (push: Push) => void) => {
      pushes.add(listener);
      return () => pushes.delete(listener);
    },
  };
  return { link: link as unknown as EnvLink, request, push: (push: Push) => pushes.forEach((each) => each(push)) };
}

describe("the asks store", () => {
  it("keeps the object of every ask a change did not touch", () => {
    const store = createAsksStore(() => fake.link);
    const fake = fakeLink();
    void store;
    const before = [{ id: "a", words: "One" }, { id: "b", words: "Two" }] as never[];
    const after = [{ id: "a", words: "One" }, { id: "b", words: "Two, again" }] as never[];
    const kept = keepAsks(before, after);
    expect(kept[0]).toBe(before[0]);
    expect(kept[1]).toBe(after[1]);
    expect(keepAsks(before, [{ id: "a", words: "One" }, { id: "b", words: "Two" }] as never[])).toBe(before);
  });

  it("reads once it is watched, takes a push's new events alone, and stops watching when nobody reads", async () => {
    const fake = fakeLink();
    const store = createAsksStore(() => fake.link);
    expect(fake.request).not.toHaveBeenCalled();
    const heard = vi.fn();
    const off = store.subscribe(heard);
    await vi.waitFor(() => expect(store.getSnapshot().state).toBe("ready"));
    expect(fake.request).toHaveBeenCalledWith("askList.get", { watch: true }, { retry: false });
    const [one, two] = store.getSnapshot().asks;
    expect([one.words, two.words]).toEqual(["One", "Two"]);

    // A push of one ask's event leaves the other ask the object it was: its row is not drawn again.
    fake.push({ push: "askList", askList: [said("b", 3, "Two")] });
    const next = store.getSnapshot().asks;
    expect(next[0]).toBe(one);
    expect(next[1]).not.toBe(two);
    expect(next[1].times).toBe(2);
    // The same push again adds nothing and tells nobody.
    const calls = heard.mock.calls.length;
    fake.push({ push: "askList", askList: [said("b", 3, "Two")] });
    expect(heard).toHaveBeenCalledTimes(calls);

    // His press is drawn from the host's answer.
    await store.press({ press: "wrong", id: "a" });
    expect(store.getSnapshot().asks[0]).toMatchObject({ id: "a", times: 2 });
    expect(stillWrongWords({ ...store.getSnapshot().asks[0], release: "1.0.540" })).toBe("Still wrong after 1.0.540: “One”. This ask is open again on my Asks list (note_asks id a).");

    off();
    expect(fake.request).toHaveBeenLastCalledWith("askList.get", { watch: false }, { retry: false });
  });

  it("says a computer is too old, or that the list is not this window's, without asking again", async () => {
    const old = fakeLink([]);
    const first = createAsksStore(() => old.link);
    first.subscribe(() => {});
    await vi.waitFor(() => expect(first.getSnapshot().state).toBe("old"));
    expect(old.request).not.toHaveBeenCalled();

    const refused = fakeLink();
    refused.request.mockRejectedValue(new Error("forbidden: the list of what he asked for is private to the owner’s computers"));
    const second = createAsksStore(() => refused.link);
    second.subscribe(() => {});
    await vi.waitFor(() => expect(second.getSnapshot().state).toBe("denied"));
    expect(second.getSnapshot().asks).toEqual([]);
  });
});
