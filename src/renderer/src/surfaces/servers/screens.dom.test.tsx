import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerActor, ServersState } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { ConfirmHost } from "../../chrome/ConfirmDialog";
import { servers } from "../../lib/servers";
import { ChangedKey, ChangedKeyDialog, fingerprintCommand } from "./ChangedKey";
import { GroupAccess } from "./AccessChoice";
import { LentTo } from "./LentTo";
import type { ServersPartProps } from "./parts";
import { Body as Access } from "./parts/Access";
import { Body as Import } from "./parts/Import";
import { Body as Keys } from "./parts/Keys";
import { Body as Pairs } from "./parts/Pairs";
import { Body as Record } from "./parts/Record";
import { Body as Waits } from "./parts/Waits";
import { ServiceSetup, setupFace } from "./ServiceSetup";
import { ThreadWaits, waitsOf } from "./ThreadWaits";
import { Modal } from "../../chrome/Modal";
import type { ImportList, ImportTaken } from "@shared/contract-servers";

vi.mock("./threads", async (load) => ({ ...(await load<typeof import("./threads")>()), useThreadNames: () => (id: string) => (id === "t1" ? "Fix the shop" : "Another thread") }));
vi.mock("../../lib/tcserver/workspaces", async (load) => ({
  ...(await load<typeof import("../../lib/tcserver/workspaces")>()),
  useWorkspaces: () => [
    { id: "w1", environmentId: "env_box", name: "Shop" },
    { id: "w2", environmentId: "env_box", name: "Garden" },
    { id: "w3", environmentId: "env_mac", name: "Elsewhere" },
  ],
}));

// a busy box takes longer than the default second
configure({ asyncUtilTimeout: 10_000 });

const HIM: ServerActor = { who: "owner", via: "window" };
const agent = (sessionId: string): ServerActor => ({ who: "agent", sessionId });
const fakeOf = (change: Partial<ServersState> = {}) => new FakeServers({ state: { ...sampleServers(), ...change } });
const callOf =
  (fake: FakeServers): ServersPartProps["call"] =>
  async (method, params) => {
    const answer = await fake.call({ method, params, by: HIM });
    if ("waits" in answer) throw new Error("his own call waited");
    return answer.done;
  };
/** A body as the page gives it one: the state as it is now, at each push. */
function Live({ fake, children }: { fake: FakeServers; children: (props: ServersPartProps) => React.ReactNode }) {
  const [state, setState] = useState(() => fake.state());
  useEffect(() => fake.onPush(() => setState(fake.state())), [fake]);
  return (
    <>
      {children({ env: "env_box", state, call: callOf(fake), serverId: null, onServer: () => {} })}
      <ConfirmHost />
    </>
  );
}
const press = (name: string | RegExp, at: ReturnType<typeof within> = screen as never) => fireEvent.click(at.getByRole("button", { name }));

// the window's feed is the test's to fill
vi.spyOn(servers, "start").mockImplementation(() => {});
afterEach(() => {
  cleanup();
  servers.store.setState({ state: null, linked: false, refused: null }, false);
});

describe("Keys", () => {
  it("makes a key and puts it on the servers he ticks, each with its own answer, and Retry on one that failed", async () => {
    const fake = fakeOf();
    fake.fail("server_c", "unreachable");
    render(<Live fake={fake}>{(p) => <Keys {...p} />}</Live>);
    expect(screen.getByText("3 servers")).toBeTruthy();
    press("New key…");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByRole("textbox", { name: "Name" }), { target: { value: "Laptop" } });
    fireEvent.click(dialog.getByRole("checkbox", { name: "web-1" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: "staging" }));
    press("Make and install", dialog);
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Laptop is not on 1 server"));
    const rows = within(screen.getByRole("dialog")).getAllByRole("listitem");
    expect(rows.map((r) => /Installed|Not installed/.exec(r.textContent ?? "")?.[0])).toEqual(["Installed", "Not installed"]);
    expect(rows[1]!.textContent).toMatch(/staging/);
    fake.fail("server_c", null);
    press("Retry");
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Laptop is ready"));
  });

  it("shows how the installs of his very first key go", async () => {
    render(<Live fake={fakeOf({ keys: [] })}>{(p) => <Keys {...p} />}</Live>);
    expect(screen.getByText("No keys yet")).toBeTruthy();
    press("New key…");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByRole("textbox", { name: "Name" }), { target: { value: "Laptop" } });
    fireEvent.click(dialog.getByRole("checkbox", { name: "web-1" }));
    press("Make and install", dialog);
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Laptop is ready"));
    expect(within(screen.getByRole("dialog")).getByRole("listitem").textContent).toContain("Installed");
  });

  it("refuses to delete the last way in, and says so", async () => {
    render(<Live fake={fakeOf()}>{(p) => <Keys {...p} />}</Live>);
    press("Docket");
    press("Delete…", within(await screen.findByRole("dialog")));
    const ask = await screen.findByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(document.body.textContent).toContain("This key is the only way in to web-1."));
    expect(screen.queryByText("No keys yet")).toBeNull();
    press("Cancel", within(ask));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("accounts for each server of a replacement that failed, and tries those again with the same new key", async () => {
    const fake = fakeOf();
    fake.fail("server_c", "unreachable");
    render(<Live fake={fake}>{(p) => <Keys {...p} />}</Live>);
    press("Docket");
    press("Replace…", within(await screen.findByRole("dialog")));
    press("Replace");
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("That server keeps the old key."));
    expect(fake.state().keys).toHaveLength(2);
    fake.fail("server_c", null);
    press("Retry");
    await waitFor(() => expect(screen.getByRole("dialog").textContent).not.toContain("Not replaced"));
    await waitFor(() => expect(fake.state().keys).toHaveLength(1));
  });

  it("asks for a passphrase only once a key turns out to need one, and never keeps the pasted key", async () => {
    const asked: unknown[] = [];
    const fake = fakeOf();
    const call = (async (method: string, params: unknown) => {
      asked.push({ method, params });
      if (method === "servers.keys.import" && !(params as { passphrase?: string }).passphrase) throw new Error("servers/key-locked: This key needs its passphrase.");
      return callOf(fake)(method as never, params as never);
    }) as ServersPartProps["call"];
    render(<Live fake={fake}>{(p) => <Keys {...p} call={call} />}</Live>);
    press("New key…");
    press("Import…", within(await screen.findByRole("dialog")));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByLabelText("Passphrase")).toBeNull();
    fireEvent.change(dialog.getByRole("textbox", { name: "Name" }), { target: { value: "Old" } });
    fireEvent.change(dialog.getByRole("textbox", { name: /Private key/ }), { target: { value: "-----BEGIN X PRIVATE KEY-----" } });
    press("Import", dialog);
    fireEvent.change(await dialog.findByLabelText("Passphrase"), { target: { value: "open" } });
    expect(asked).toHaveLength(1);
    press("Import", dialog);
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Old is ready"));
    expect(document.body.innerHTML).not.toContain("BEGIN X");
  });
});

describe("One key off one server", () => {
  it("goes from the server's own row, and stays on the others", async () => {
    const fake = fakeOf();
    const key = fake.state().keys[0]!;
    const other = await callOf(fake)("servers.keys.make", { name: "Laptop", kind: "ed25519" });
    await callOf(fake)("servers.keys.install", { id: other.id, serverId: "server_a", use: true });
    render(<Live fake={fake}>{(p) => <Keys {...p} serverId="server_a" />}</Live>);
    press(`Take ${key.name} off`);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Take off" }));
    await waitFor(() => expect(fake.state().keys.find((k) => k.id === key.id)!.installs.map((i) => i.serverId)).toEqual(["server_b", "server_c"]));
    await waitFor(() => expect(screen.queryByText(key.name)).toBeNull());
  });

  it("is refused, in the question itself, for a server's only way in", async () => {
    const fake = fakeOf();
    render(<Live fake={fake}>{(p) => <Keys {...p} />}</Live>);
    press("Docket");
    press("Take it off staging", within(await screen.findByRole("dialog")));
    const ask = within(await screen.findByRole("alertdialog"));
    fireEvent.click(ask.getByRole("button", { name: "Take off" }));
    expect(await ask.findByText(/This key is the only way in to staging/)).toBeTruthy();
    expect(fake.state().keys[0]!.installs).toHaveLength(3);
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("Links", () => {
  const pick = async (name: string, item: string) => {
    fireEvent.click(await screen.findByRole("button", { name }));
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  };
  const linked = async (more: Record<string, unknown> = {}) => {
    const fake = fakeOf();
    const pair = await callOf(fake)("servers.pairs.add", { fromId: "server_a", toId: "server_c", ...more });
    return { fake, pair };
  };

  it("lets one server sign in to another, by the name he gives and only for what he says", async () => {
    const fake = fakeOf();
    render(<Live fake={fake}>{(p) => <Pairs {...p} serverId="server_a" />}</Live>);
    press("Link…");
    const dialog = within(await screen.findByRole("dialog"));
    const name = dialog.getByRole("textbox", { name: "Command" });
    expect(name.getAttribute("placeholder")).toBe("db-1");
    fireEvent.change(name, { target: { value: "DB one" } });
    expect(dialog.getByText("Small letters, digits and dashes")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Link" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(name, { target: { value: "db" } });
    fireEvent.change(dialog.getByRole("textbox", { name: "Only to run" }), { target: { value: "pg_dump shop" } });
    fireEvent.click(dialog.getByRole("checkbox", { name: /Only from web-1/ }));
    press("Link", dialog);
    await waitFor(() => expect(fake.state().pairs).toMatchObject([{ fromId: "server_a", toId: "server_b", alias: "db", command: "pg_dump shop", onlyFrom: "203.0.113.10" }]));
    expect(await screen.findByText("ssh db, only from 203.0.113.10, only to run pg_dump shop")).toBeTruthy();
  });

  it("shows on both servers, says when it stopped working, and tests again", async () => {
    const { fake } = await linked();
    const { unmount } = render(<Live fake={fake}>{(p) => <Pairs {...p} serverId="server_a" />}</Live>);
    expect(screen.queryByText("Lets in")).toBeNull();
    fake.fail("server_c", "unreachable");
    await pick("Link to staging", "Test");
    expect(await screen.findByText("It could not sign in.")).toBeTruthy();
    unmount();
    render(<Live fake={fake}>{(p) => <Pairs {...p} serverId="server_c" />}</Live>);
    expect(within(screen.getByRole("region", { name: "Lets in" })).getByText("web-1")).toBeTruthy();
    fake.fail("server_c", null);
    await pick("Link from web-1", "Test");
    expect(await screen.findByText("Works")).toBeTruthy();
    expect(screen.queryByText("It could not sign in.")).toBeNull();
  });

  it("removes from either end, and leaves a server that is away for later only at his second word", async () => {
    const { fake } = await linked();
    fake.fail("server_a", "unreachable");
    render(<Live fake={fake}>{(p) => <Pairs {...p} serverId="server_c" />}</Live>);
    await pick("Link from web-1", "Remove…");
    const ask = within(await screen.findByRole("alertdialog"));
    fireEvent.click(ask.getByRole("button", { name: "Remove" }));
    expect(await ask.findByText(/web-1 did not answer/)).toBeTruthy();
    fireEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(fake.state().pairs).toHaveLength(1);
    await pick("Link from web-1", "Remove anyway…");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove anyway" }));
    await waitFor(() => expect(fake.state().pairs).toHaveLength(0));
  });

  it("says over a terminal where it can sign in to, and nothing where it can't", () => {
    const state = sampleServers();
    const { container, rerender } = render(<LentTo state={state} lends={undefined} />);
    expect(container.textContent).toBe("");
    rerender(<LentTo state={state} lends={["server_c", "server_gone"]} />);
    expect(container.textContent).toBe("Can sign in tostaging");
  });
});

describe("Access", () => {
  it("says what Run freely means where he sets it, and keeps his pick only when home took it", async () => {
    const fake = fakeOf();
    render(<Live fake={fake}>{(p) => <Access {...p} serverId="server_a" />}</Live>);
    expect(screen.getByText("Agents do anything its login can, without asking.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Run freely/ }));
    await waitFor(() => expect(fake.state().servers.find((s) => s.id === "server_a")?.access).toBe("free"));
    expect(screen.getByRole("radio", { name: /Run freely/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps a group to the jobs he ticks, of home's jobs alone", async () => {
    const fake = fakeOf();
    render(<Live fake={fake}>{(p) => <GroupAccess {...p} groupId="group_a" onClose={() => {}} />}</Live>);
    const line = await screen.findByText("Every job");
    expect(line).toBeTruthy();
    press("Change…");
    fireEvent.click(await screen.findByRole("radio", { name: /Only these/ }));
    expect(screen.queryByRole("checkbox", { name: "Elsewhere" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Shop" }));
    press("Save");
    await waitFor(() => expect(fake.state().groups[0]!.jobs).toEqual(["w1"]));
  });

  it("lists a thread he allowed, and ends it", async () => {
    const fake = fakeOf({ passes: [{ id: "pass_1", sessionId: "t1", serverId: "server_a", at: 1 }] });
    render(<Live fake={fake}>{(p) => <Access {...p} serverId="server_a" />}</Live>);
    expect(screen.getByText("Fix the shop")).toBeTruthy();
    press("End");
    await waitFor(() => expect(screen.queryByText("Fix the shop")).toBeNull());
  });
});

describe("an act that waits", () => {
  const ask = async (fake: FakeServers, command = "systemctl restart shop-api", sessionId = "t1") => {
    const answer = await fake.call({ method: "servers.run", params: { serverId: "server_a", command }, by: agent(sessionId) });
    if (!("waits" in answer)) throw new Error("it did not wait");
    return answer.waits;
  };

  it("shows a long command whole, names what would not show, and runs nothing until he allows it", async () => {
    const fake = fakeOf();
    const long = `rm -rf /tmp/a\u202e${"x".repeat(1_500)}\u200bend`;
    await ask(fake, long);
    render(<Live fake={fake}>{(p) => <Waits {...p} />}</Live>);
    const card = screen.getByRole("group", { name: /web-1/ });
    expect(card.textContent).toContain("x".repeat(1_500));
    expect(card.querySelectorAll("[data-odd]")).toHaveLength(2);
    expect(card.innerHTML).not.toMatch(/[\u202e\u200b]/);
    expect(card.textContent).toContain("Fix the shop");
    expect(fake.state().runs[0]!.state).toBe("waiting");
    press("Allow once");
    await waitFor(() => expect(fake.state().waits).toHaveLength(0));
    expect(fake.state().passes).toHaveLength(0);
  });

  it("allowed for this thread, the thread's next act there asks no more; denied, it never runs", async () => {
    const fake = fakeOf();
    await ask(fake);
    render(<Live fake={fake}>{(p) => <Waits {...p} />}</Live>);
    press("Allow for this thread");
    await waitFor(() => expect(fake.state().passes).toHaveLength(1));
    expect("done" in (await fake.call({ method: "servers.run", params: { serverId: "server_a", command: "uptime" }, by: agent("t1") }))).toBe(true);
    await act(async () => void (await ask(fake, "reboot", "t2")));
    press("Deny");
    await waitFor(() => expect(fake.state().runs.at(-1)!.state).toBe("refused"));
  });

  it("one of his own acts has a yes for that act alone, on a server that is free to agents too", async () => {
    const fake = fakeOf();
    // one that no other is reached through
    const { id } = fake.state().servers.find((s) => s.id === "server_b")!;
    await fake.call({ method: "servers.access.set", params: { of: { at: "server", id }, access: "free" }, by: HIM });
    await fake.call({ method: "servers.remove", params: { id }, by: agent("t1") });
    render(<Live fake={fake}>{(p) => <Waits {...p} />}</Live>);
    const card = within(screen.getByRole("group"));
    expect(card.getAllByRole("button").map((b) => b.textContent)).toEqual(["Fix the shop", "Allow", "Deny"]);
    expect(card.getByText(/^Remove .* from Docket/)).toBeTruthy();
    press("Allow", card);
    await waitFor(() => expect(fake.state().servers.some((s) => s.id === id)).toBe(false));
    expect(fake.state().passes).toHaveLength(0);
  });

  it("a password or a passphrase is typed on the card, for what the ask names, and an answer that is wrong stays", async () => {
    const fake = fakeOf();
    const key = fake.state().keys[0]!;
    await fake.call({ method: "servers.secret.ask", params: { of: { at: "key", id: key.id } }, by: agent("t1") });
    servers.store.setState({ env: "env_box", state: fake.state(), linked: true, refused: null });
    const call = vi.spyOn(servers, "call").mockRejectedValueOnce(new Error("servers/wrong-login: That passphrase does not open it.")).mockResolvedValue(null as never);
    render(<ThreadWaits threadId="t1" />);
    expect(screen.queryByRole("button", { name: /^Allow/ })).toBeNull();
    const field = screen.getByLabelText(`The passphrase of the key ${key.name}`) as HTMLInputElement;
    expect(field.type).toBe("password");
    press("Save");
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("checkbox"));
    press("Save");
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"));
    expect(field.value).toBe("hunter2");
    press("Save");
    await waitFor(() => expect(field.value).toBe(""));
    expect(call).toHaveBeenLastCalledWith("servers.secret.set", { of: { at: "key", id: key.id }, secret: "hunter2", keep: false });
    press("Deny");
    expect(call).toHaveBeenLastCalledWith("servers.waits.decide", { waitId: fake.state().waits[0]!.id, allow: false });
  });

  it("stands with its own thread, whichever computer that runs on, and its presses never reach the row under it", async () => {
    const fake = fakeOf();
    await ask(fake, "uptime", "env_mac:t1");
    await ask(fake, "reboot", "t2");
    servers.store.setState({ env: "env_box", state: fake.state(), linked: true, refused: null });
    const row = vi.fn();
    const call = vi.spyOn(servers, "call").mockResolvedValue(null as never);
    render(
      <div onClick={row}>
        <ThreadWaits threadId="t1" />
      </div>,
    );
    expect(waitsOf(fake.state().waits, "t1")).toHaveLength(1);
    expect(screen.getAllByRole("group")).toHaveLength(1);
    press("Deny");
    expect(call).toHaveBeenCalledWith("servers.waits.decide", { waitId: fake.state().waits[0]!.id, allow: false });
    expect(row).not.toHaveBeenCalled();
  });

  it("with home out of reach it says so and takes no press; with no state yet it draws what stood there", async () => {
    const fake = fakeOf();
    await ask(fake);
    servers.store.setState({ state: fake.state(), linked: false });
    const { rerender } = render(<ThreadWaits threadId="t1" fallback={<i>waits</i>} />);
    expect((screen.getByRole("button", { name: "Allow once" }) as HTMLButtonElement).disabled || screen.getByRole("button", { name: "Allow once" }).getAttribute("aria-disabled") === "true").toBe(true);
    act(() => servers.store.setState({ state: null, linked: true }));
    rerender(<ThreadWaits threadId="t1" fallback={<i>waits</i>} />);
    expect(screen.getByText("waits")).toBeTruthy();
    act(() => servers.store.setState({ state: null, linked: false }));
    expect(document.body.textContent).toContain("out of reach");
  });
});

describe("a changed host key", () => {
  it("shows both fingerprints and what it may mean, and trusts the new one only at his press", async () => {
    const fake = fakeOf();
    fake.offerHostKey("server_a", "SHA256:another");
    const { rerender } = render(<Live fake={fake}>{(p) => <ChangedKey {...p} serverId="server_a" />}</Live>);
    const text = screen.getByRole("alert").textContent!;
    expect(text).toContain("web-1 answered with a different key");
    expect(text).toContain("SHA256:sample-server_a");
    expect(text).toContain("SHA256:another");
    expect(text).toContain("Docket has not signed in");
    expect(text).toContain(fingerprintCommand("ssh-ed25519"));
    press("Trust the new key");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(fake.state().hostKeys.find((k) => k.serverId === "server_a")?.trusted.fingerprint).toBe("SHA256:another");
    fake.offerHostKey("server_a", "SHA256:third");
    const closed = vi.fn();
    rerender(<Live fake={fake}>{(p) => <ChangedKeyDialog {...p} serverId="server_a" onClose={closed} />}</Live>);
    expect((await screen.findByRole("dialog")).textContent).toContain("SHA256:third");
  });
});

describe("the record", () => {
  it("says what ran where and by whom, and finds it by word", async () => {
    const fake = fakeOf();
    await fake.call({ method: "servers.run", params: { serverId: "server_a", command: "uptime" }, by: HIM });
    await fake.call({ method: "servers.run", params: { serverId: "server_c", command: "whoami" }, by: agent("t1") });
    render(<Live fake={fake}>{(p) => <Record {...p} />}</Live>);
    await waitFor(() => expect(screen.getByText("uptime")).toBeTruthy());
    const row = screen.getByText("whoami").closest("li")!;
    expect(row.textContent).toContain("staging");
    expect(row.textContent).toContain("Fix the shop");
    fireEvent.change(screen.getByRole("textbox", { name: "Find in the record" }), { target: { value: "upti" } });
    await waitFor(() => expect(screen.queryByText("whoami")).toBeNull());
    expect(screen.getByText("uptime")).toBeTruthy();
  });
});

describe("setting the service up", () => {
  it("one act: the box's command to copy, else a press, and none where home is another computer", () => {
    expect(setupFace("Servers is not set up on this computer.", { name: "this Mac", headless: false })).toEqual({ title: "Servers is not set up on this computer", act: "Set up" });
    expect(setupFace(null, { name: "the box", headless: true })).toMatchObject({ command: expect.stringContaining("apply.sh") as string });
    expect(setupFace("Servers is kept on Box.", { name: "this Mac", headless: false })).toEqual({ title: "Servers is kept on Box" });
  });

  it("runs its act and says why it failed", async () => {
    const call = vi.fn().mockRejectedValue(new Error("no room"));
    render(<ServiceSetup env="env_box" service={{ state: "absent", why: null, build: null, updateWaits: false, startedAt: null }} call={call as never} />);
    press("Set up");
    expect(call).toHaveBeenCalledWith("servers.service.restart", {});
    await waitFor(() => expect(document.body.textContent).toMatch(/no room/i));
  });

  it("looks for the service as it opens and as he comes back to the window", () => {
    const call = vi.fn().mockResolvedValue({});
    const { unmount } = render(<ServiceSetup env="env_box" service={{ state: "absent", why: null, build: null, updateWaits: false, startedAt: null }} call={call as never} />);
    expect(call.mock.calls).toEqual([["servers.state", {}]]);
    fireEvent.focus(window);
    expect(call).toHaveBeenCalledTimes(2);
    unmount();
    fireEvent.focus(window);
    expect(call).toHaveBeenCalledTimes(2);
  });
});

describe("his ssh config", () => {
  const host = (configHost: string, more: Partial<ImportList["hosts"][number]> = {}): ImportList["hosts"][number] => ({ configHost, host: "10.0.0.9", port: 22, user: "root", via: null, keyFiles: ["~/.ssh/id_ed25519"], needsOpenssh: false, have: null, ...more });
  const list: ImportList = { own: true, hosts: [host("web", { via: "gate", port: 2222 }), host("gate"), host("github.com", { user: "git" }), host("old", { have: "server_a" })], lines: [{ file: "~/.ssh/config", line: 4, text: "RemoteCommand tmux attach", why: "A terminal opens a shell", hosts: ["web"] }] };
  const open = (answer: ImportTaken | Error, read: ImportList | Error = list) => {
    const asked: [string, unknown][] = [];
    const onServer = vi.fn();
    const call = (async (method: string, params: unknown) => {
      asked.push([method, params]);
      const said = method === "servers.import.read" ? read : answer;
      if (said instanceof Error) throw said;
      return said;
    }) as unknown as ServersPartProps["call"];
    render(
      <Modal title="From SSH config" onClose={() => {}}>
        <Import env="env_box" state={sampleServers()} call={call} serverId={null} onServer={onServer} />
      </Modal>,
    );
    return { asked, onServer };
  };

  it("shows the new ones, takes what he ticked, and copies no key he did not ask for", async () => {
    const { asked, onServer } = open({ servers: [], left: [] });
    const web = await screen.findByRole("checkbox", { name: "web" });
    expect(screen.getByText("root@10.0.0.9:2222, through gate")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "old" })).toBeNull();
    expect(screen.getByText(/1 here already/)).toBeTruthy();
    // a forge's login is there to tick, and not ticked for him
    expect(screen.getByRole("checkbox", { name: "github.com" }).getAttribute("aria-checked")).toBe("false");
    expect(asked.map(([m]) => m)).toEqual(["servers.import.read"]);
    fireEvent.click(web);
    press("Add 1");
    await waitFor(() => expect(onServer).toHaveBeenCalledWith(null));
    expect(asked[1]).toEqual(["servers.import.take", { env: null, hosts: ["gate"], withKeys: false }]);
  });

  it("copies the keys on his tick, names what it leaves out, and says what still needs him", async () => {
    const { asked, onServer } = open({ servers: [], left: [{ configHost: "web", words: "id_ed25519 was not copied." }] });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Copy 1 private key into Docket" }));
    press("1 line left out");
    expect(await screen.findByText("A terminal opens a shell")).toBeTruthy();
    expect(screen.getByText("config:4")).toBeTruthy();
    press("Add 2");
    expect(await screen.findByText("id_ed25519 was not copied.")).toBeTruthy();
    expect(asked[1]![1]).toMatchObject({ withKeys: true });
    expect(onServer).not.toHaveBeenCalled();
  });

  it("says why a config could not be read, and reads it again", async () => {
    const { asked } = open({ servers: [] }, new Error("servers/unreachable: MacBook Pro is not connected."));
    expect(await screen.findByText("MacBook Pro is not connected.")).toBeTruthy();
    press("Retry");
    await waitFor(() => expect(asked).toHaveLength(2));
  });
});

describe("a sign-in that waits for him", () => {
  const asking = (kind: "touch" | "pin" | "code", what: string) => {
    const state = sampleServers();
    const fake = fakeOf({ waits: [], live: [{ serverId: "server_a", state: "connecting", error: null, latencyMs: null, since: 1, asks: { id: "ask_1", kind, what, until: Date.now() + 60_000 } }] });
    render(<Live fake={fake}>{(props) => <Waits {...props} />}</Live>);
    return { fake, name: state.servers.find((s) => s.id === "server_a")!.name };
  };

  it("asks for a touch with the time that is left, and Cancel ends it", async () => {
    const { fake, name } = asking("touch", "");
    const card = within(screen.getByRole("group", { name: `Touch your security key to sign in to ${name}` }));
    expect(card.queryByRole("textbox")).toBeNull();
    press("Cancel", card);
    await waitFor(() => expect(screen.queryByText(/Touch your security key/)).toBeNull());
    expect(fake.state().live.find((l) => l.serverId === "server_a")?.error?.code).toBe("not-answered");
  });

  it("takes what he types, hidden, and shows a server's question as the server's", async () => {
    asking("code", "Verification code");
    const field = screen.getByLabelText("Verification code", { selector: "input" });
    expect(field.getAttribute("type")).toBe("password");
    fireEvent.change(field, { target: { value: "123456" } });
    press("Sign in");
    await waitFor(() => expect(screen.queryByText("Verification code")).toBeNull());
  });
});
