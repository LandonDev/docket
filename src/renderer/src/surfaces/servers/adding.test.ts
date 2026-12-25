import { beforeEach, expect, it } from "vitest";
import type { ServersMethod, ServersParams } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { owner } from "../../test/fakeServerStream.testkit";
import { addAll, rowsFor, tryAgain, withPassword, type Adding, type Common } from "./adding";
import { readEntries } from "./entries";

let fake: FakeServers;
let asked: string[];
const call = (async (method: ServersMethod, params: ServersParams<ServersMethod>) => {
  asked.push(method);
  const a = await fake.call({ method, params, by: owner } as never);
  return "done" in a ? a.done : null;
}) as never;
const common: Common = { user: "root", groupId: "group_a", signIn: "key_a", password: "", reachFrom: null, via: () => null };
beforeEach(() => {
  asked = [];
  fake = new FakeServers({ state: sampleServers() });
});
const add = async (text: string, more: Partial<Common> = {}, before?: () => void): Promise<Adding[]> => {
  const rows = rowsFor(readEntries(text).entries, fake.state().servers, "root");
  before?.();
  await addAll(rows.map((r) => ({ ...r })), { ...common, ...more }, call, (i, said) => (rows[i] = { ...rows[i]!, ...said }));
  return rows;
};

it("saves a pasted list in its order, tries each, and leaves one he has alone", async () => {
  const rows = await add("203.0.113.50 one\ndeploy@203.0.113.51:2222\n203.0.113.10");
  expect(rows.map((r) => [r.name, r.state])).toEqual([["one", "ok"], ["203.0.113.51", "ok"], ["web-1", "had"]]);
  expect(fake.state().servers.slice(4)).toMatchObject([
    { name: "one", host: "203.0.113.50", port: 22, user: "root", groupId: "group_a", auth: { by: "key", keyId: "key_a" } },
    { host: "203.0.113.51", port: 2222, user: "deploy" },
  ]);
});

it("keeps the password it was given for all of them", async () => {
  await add("203.0.113.50\n203.0.113.51", { signIn: "password", password: "s3cret" });
  expect(fake.state().servers.slice(4)).toMatchObject([{ hasPassword: true }, { hasPassword: true }]);
});

it("says why one failed, and a password then puts the picked key on it and is not kept", async () => {
  const [row] = await add("203.0.113.50 one", {}, () => fake.fail("server_1", "wrong-login"));
  const { id } = row!;
  fake.fail(id!, "wrong-login");
  expect(await tryAgain(id!, call)).toEqual({ state: "failed", code: "wrong-login", words: "one did not accept this login." });
  // still refused: the key stays what it signs in with
  expect(await withPassword(id!, "wrong", "key_a", call)).toMatchObject({ state: "failed" });
  expect(fake.state().servers.find((s) => s.id === id)!.auth).toEqual({ by: "key", keyId: "key_a" });
  fake.fail(id!, null);
  expect(await withPassword(id!, "right", "key_a", call)).toMatchObject({ state: "ok" });
  expect(fake.state().servers.find((s) => s.id === id)).toMatchObject({ auth: { by: "key", keyId: "key_a" }, hasPassword: false });
  expect(asked).toContain("servers.keys.install");
});
