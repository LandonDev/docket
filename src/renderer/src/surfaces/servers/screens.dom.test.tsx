import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerActor, ServersState } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { ConfirmHost } from "../../chrome/ConfirmDialog";
import { servers } from "../../lib/servers";
import { ChangedKey, ChangedKeyDialog, fingerprintCommand } from "./ChangedKey";
import { GroupAccess } from "./AccessChoice";
import type { ServersPartProps } from "./parts";
import { Body as Access } from "./parts/Access";
import { Body as Keys } from "./parts/Keys";
import { Body as Record } from "./parts/Record";
import { Body as Waits } from "./parts/Waits";
import { ServiceSetup, setupFace } from "./ServiceSetup";
import { ThreadWaits, waitsOf } from "./ThreadWaits";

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
    const { id } = fake.state().servers.find((s) => s.access === "free") ?? fake.state().servers[0]!;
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
});
