import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ServerPorts, ServersMethod, ServersParams, ServersState, ServerWeb } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { webAddress } from "@shared/servers/web";
import { browserPanePort } from "../../lib/browserPanePort";
import { registry } from "../../lib/connection/registry";
import { pickServer, serverRows } from "./menus";
import type { ServersPartProps } from "./parts";
import { Body as Web } from "./parts/Web";
import { Body as Ports } from "./parts/WebPorts";
import { page, pageStore } from "./tabs";

const HERE = "env_mac";
let fake: FakeServers;
let sent: { method: string; params: Record<string, unknown> }[];
let opened: string[];
let copied: string[];
let off: () => void = () => {};
/** The host's part of the call: it listens, and answers with where. A low number moves up, as it does there. */
const call = (async (method: ServersMethod, params: Record<string, unknown>) => {
  sent.push({ method, params });
  const did = (await fake.call({ method, params: params as ServersParams<"servers.web.open">, by: { who: "owner", via: "window" } })) as { done: ServerWeb };
  if (method !== "servers.web.open") return did.done;
  const web = { ...did.done, at: [{ env: params.on as string, port: did.done.port < 1024 ? did.done.port + 8000 : did.done.port, error: null }] };
  fake.put({ web: fake.state().web.map((w) => (w.id === web.id ? web : w)) });
  return web;
}) as ServersPartProps["call"];
const state = (): ServersState => fake.state();
const show = (Body: (p: ServersPartProps) => React.ReactNode, over: Partial<ServersPartProps> = {}) => {
  const draw = () => <Body env="env_box" state={state()} call={call} serverId="server_a" onServer={() => {}} {...over} />;
  const { rerender } = render(draw());
  off = fake.onPush(() => act(() => rerender(draw())));
};
const press = (name: string | RegExp): void => void fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  fake = new FakeServers({ state: sampleServers() });
  sent = [];
  opened = [];
  copied = [];
  vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { environmentId: HERE } } as never);
  vi.spyOn(window, "open").mockImplementation((url) => (opened.push(String(url)), null));
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: async (text: string) => void copied.push(text) } }));
});
afterEach(() => {
  cleanup();
  browserPanePort.openPort = null;
  page.ask(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("reads the ports once, opens a page in one press on this computer, and closes", async () => {
  const onServer = vi.fn();
  show(Ports, { onServer });
  await screen.findByText("Next.js dev server");
  press("Open Next.js dev server, Port 3000");
  await waitFor(() => expect(opened).toHaveLength(1));
  const [web] = state().web;
  expect(sent.at(-1)).toEqual({ method: "servers.web.open", params: { serverId: "server_a", port: 3000, host: "127.0.0.1", name: "Next.js dev server", on: HERE } });
  // its own name, so no other server's app reads its cookies
  expect(opened[0]).toBe(webAddress(web, 3000, state().servers));
  expect(opened[0]).toMatch(/^http:\/\/web-1-\w+\.localhost:3000\/$/);
  await waitFor(() => expect(onServer).toHaveBeenCalledWith(null));
  expect(sent.filter((s) => s.method === "servers.web.ports")).toHaveLength(1);
});

it("copies a database's address, and opens a port on a machine the server reaches", async () => {
  show(Ports);
  await screen.findByText("PostgreSQL");
  press("Copy address of PostgreSQL, Port 5432");
  await screen.findByRole("button", { name: "Copied" });
  expect(copied).toEqual(["127.0.0.1:5432"]);
  expect(opened).toEqual([]);

  const other = within(screen.getByRole("region", { name: "Another port" }));
  expect(other.getByRole("button", { name: "Open" })).toHaveProperty("disabled", true);
  fireEvent.change(other.getByLabelText("Port"), { target: { value: "443" } });
  fireEvent.change(other.getByLabelText("Machine"), { target: { value: " 10.0.0.5 " } });
  fireEvent.click(other.getByRole("button", { name: "Open" }));
  await waitFor(() => expect(opened).toHaveLength(1));
  expect(sent.at(-1)!.params).toEqual({ serverId: "server_a", port: 443, host: "10.0.0.5", on: HERE });
  expect(opened[0]).toMatch(/:8443\/$/);
});

it("says why the ports could not be read, and reads them again on Refresh", async () => {
  let ports: () => Promise<ServerPorts> = () => Promise.reject(new Error("web-1 is offline"));
  const refusing = ((method: ServersMethod, params: never) => (method === "servers.web.ports" ? ports() : call(method, params))) as ServersPartProps["call"];
  show(Ports, { call: refusing });
  await screen.findByText("Web-1 is offline.");
  ports = async () => ({ ports: [] });
  press("Refresh");
  await screen.findByText("Nothing listens on it");
});

it("beside a thread it opens in Docket's browser, and in his own where the server is Off for that thread", async () => {
  const pane: [string, number][] = [];
  browserPanePort.openPort = (id, port) => (pane.push([id, port]), true);
  const thread = { id: "t1", key: "env_box:t1" };
  show(Ports, { thread });
  await screen.findByText("Prometheus");
  press("Open Prometheus, Port 9090");
  await waitFor(() => expect(pane).toEqual([["t1", 9090]]));
  expect(sent.at(-1)!.params).toMatchObject({ sessionId: "env_box:t1" });
  expect(opened).toEqual([]);
  off();
  cleanup();

  const refusing = (async (method: ServersMethod, params: Record<string, unknown>) => {
    if (params.sessionId) throw new Error("servers/refused: web-1 is Off for that thread");
    return call(method, params as never);
  }) as ServersPartProps["call"];
  show(Ports, { thread, call: refusing });
  await screen.findByText("Prometheus");
  press("Open Prometheus, Port 9090");
  await waitFor(() => expect(opened).toHaveLength(1));
  expect(pane).toHaveLength(1);
});

it("keeps what he opened in the server's settings and its menu, and not what a thread opened", async () => {
  await call("servers.web.open", { serverId: "server_a", port: 3000, name: "Shop", on: HERE });
  fake.put({ web: [...state().web, { ...state().web[0]!, id: "web_t", port: 9090, name: null, kept: false, openedBy: { who: "agent", sessionId: "t1", jobs: [] } as never }] });
  show(Web);
  await screen.findByText("Port 3000, open at localhost:3000");
  expect(screen.queryByText(/9090/)).toBeNull();
  const web = state().web.find((w) => w.openedBy.who === "owner")!;
  expect(serverRows(state(), ["server_a"]).find((r) => r.kind === "sub" && r.id === "webs")).toMatchObject({ items: [{ id: `web:${web.id}`, label: "Shop" }, { kind: "sep" }, { id: "web" }] });
  expect(serverRows(state(), ["server_b"]).find((r) => r.kind === "item" && r.id === "web")).toMatchObject({ label: "Open a port…" });
  pickServer(state(), ["server_a"], "web");
  expect(pageStore.getState().asked).toEqual({ is: "web", serverId: "server_a" });

  await act(async () => void (await call("servers.web.close", { id: web.id })));
  // closed, it stays, and one press opens it again
  await screen.findByText("Port 3000");
  press("Open Shop, Port 3000");
  await screen.findByText("Port 3000, open at localhost:3000");
  expect(opened).toHaveLength(1);

  // two called the same are told apart by their ports
  await act(async () => void (await call("servers.web.open", { serverId: "server_a", port: 8080, name: "Shop", on: HERE })));
  expect(serverRows(state(), ["server_a"]).find((r) => r.kind === "sub" && r.id === "webs")).toMatchObject({ items: [{ label: "Shop, Port 3000" }, { label: "Shop, Port 8080" }, { kind: "sep" }, { id: "web" }] });
  expect(await screen.findByRole("button", { name: "Open Shop, Port 8080" })).toBeTruthy();
});
