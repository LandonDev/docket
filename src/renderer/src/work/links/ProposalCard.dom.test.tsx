// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { LinkProposal } from "@shared/linkProposal";
import { foldAll } from "../../lib/tcserver/fold";
import { ProposalCard } from "./ProposalCard";
import { LinkDialog } from "./LinkDialog";

const request = vi.hoisted(() => vi.fn());
const may = vi.hoisted(() => vi.fn(() => true));
vi.mock("../../surfaces/settings/parts/hostRpc", () => ({ hostRequest: request }));
vi.mock("../shell/actions", () => ({ localHostId: async () => "here", linkIdOfHost: (host: string) => host === "here" ? "local" : host }));
vi.mock("../../lib/tcserver/workspaces", () => ({
  useWorkspaceCatalog: () => ({ workspaces: [] }),
  useWorkspaceIcon: () => null,
}));
const transports = vi.hoisted(() => new Map<string, { transport: string }>());
vi.mock("../../lib/connection/status", () => ({
  useEnvironmentStatuses: () => transports,
  useEnvironments: () => [{ id: "local", name: "The box" }, { id: "mac", name: "Studio" }],
}));
vi.mock("../../lib/linkMay", () => ({ useLinksMay: () => may }));

const job = { key: "job:lab", sector: "lab", host: "here", workspaceId: "j", name: "Lab" };
const repos = ["Site", "App", "Docs"].map(name => ({ host: "here", workspaceId: name, name, linkId: name, key: "code:" + name }));
const proposal: LinkProposal = {
  id: "61b7e910-a345-4e48-960d-79661a616227",
  rows: repos.map((repo, i) => ({ job, repo, rest: false, linked: i === 2 })),
  unresolved: ["Unknown repo"], missed: [],
};

afterEach(() => {
  cleanup();
  request.mockReset();
  transports.clear();
  may.mockReturnValue(true);
});

function home(failOnce?: number) {
  const links = new Map([[2, "existing"]]);
  const receipts: { index: number; grant: string }[] = [];
  request.mockImplementation(async (env, method, params) => {
    if (env !== "local") throw new Error("Wrong computer");
    if (method === "workspace.list") return repos.map(r => ({ ...r, id: r.workspaceId }));
    if (method === "work.links.set") {
      const index = params.proposal.index;
      if (failOnce === index) {
        failOnce = undefined;
        throw new Error("Connection lost");
      }
      if (params.linked) {
        receipts.push({ index, grant: "new" });
        links.set(index, "new");
      } else links.delete(index);
    }
    return { receipts, links: [...links].map(([i, id]) => ({
      id, workHost: "here", workWorkspaceId: "j", codeLinkId: repos[i].linkId,
    })) };
  });
  return links;
}

it("folds a host notice, calls only the window link method for checked rows, restores Done and undoes the new grant", async () => {
  const links = home();
  const state = foldAll([{ sessionId: "s", seq: 1, ts: 1, event: { type: "notice", kind: "links", message: "forged name", proposal } }], "/");
  const view = render(<ProposalCard proposal={state.blocks[0].notice!.proposal!} />);
  await screen.findByText("Already linked");
  expect(screen.queryByText("forged name")).toBeNull();
  expect(screen.getByText("Unknown repo")).toBeTruthy();
  expect(request.mock.calls.map(c => c[1])).toEqual(["work.links.list"]);
  fireEvent.click(screen.getByRole("checkbox", { name: "App to Lab" }));
  fireEvent.click(screen.getByRole("button", { name: "Link 1" }));
  await screen.findByText("Done");
  view.unmount();
  render(<ProposalCard proposal={proposal} />);
  await screen.findByText("Done");
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByText("Removed");
  expect(screen.queryByText(/No new links/)).toBeNull();
  expect(screen.queryByText("Done")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect([...links]).toEqual([[2, "existing"]]);
  expect(request.mock.calls.filter(c => c[1] === "work.links.set").map(c => [c[0], c[2].code.workspaceId, c[2].linked, c[2].proposal.undo]))
    .toEqual([["local", "Site", true, undefined], ["local", "Site", false, "new"]]);
  expect(request.mock.calls.every(c => ["work.links.set", "work.links.list", "workspace.list"].includes(c[1]))).toBe(true);
});

it.each([{ name: "Renamed" }, { id: "replacement" }, { linkId: "different" }, { kind: "work" }])(
  "sends no link request if the repo changed since the notice %j",
  async change => {
    request.mockImplementation(async (_, method) => method === "workspace.list"
      ? [{ ...repos[0], id: repos[0].workspaceId, ...change }]
      : { links: [], receipts: [] });
    render(<ProposalCard proposal={{ ...proposal, rows: [proposal.rows[0]] }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Link 1" }));
    await screen.findByText("Couldn’t link");
    expect(request.mock.calls.some(c => c[1] === "workspace.list")).toBe(true);
    expect(request.mock.calls.some(c => c[1] === "work.links.set")).toBe(false);
  },
);

it("refuses rest when the repo computer knows a new job on another home", async () => {
  const repo = { ...repos[0], host: "mac" };
  request.mockImplementation(async (env, method) => {
    if (method === "workspace.list") return [{ ...repo, id: repo.workspaceId }];
    const links = env === "mac" ? [{ workHost: "pc", workWorkspaceId: "other", codeLinkId: repo.linkId }] : [];
    return { receipts: [], links };
  });
  render(<ProposalCard proposal={{ ...proposal, rows: [{ repo, job, rest: true, linked: false }] }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Link 1" }));
  await screen.findByText("Couldn’t link");
  expect(request).toHaveBeenCalledWith("mac", "work.links.list", { refresh: true });
  expect(request.mock.calls.some(c => c[1] === "work.links.set")).toBe(false);
});

it("counts each link when the same repo goes to two jobs", async () => {
  home();
  const row = proposal.rows[0];
  const second = { ...row, job: { ...job, workspaceId: "k", name: "Other", key: "job:other" } };
  render(<ProposalCard proposal={{ ...proposal, rows: [row, second] }} />);
  await screen.findByRole("button", { name: "Link 2" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Site to Other" }));
  expect(screen.getByRole("button", { name: "Link 1" })).toBeTruthy();
});

it("identifies distinct rest repos by computer and separates missing computers from unmatched names", async () => {
  home();
  const first = { ...proposal.rows[0], rest: true };
  const second = { ...first, repo: { ...repos[1], name: first.repo.name, host: "mac" } };
  render(<ProposalCard proposal={{ ...proposal, rows: [first, second], unresolved: [], missed: ["Laptop"] }} />);
  await screen.findByRole("checkbox", { name: "Site (The box) to Lab" });
  expect(screen.getByRole("checkbox", { name: "Site (Studio) to Lab" })).toBeTruthy();
  expect(screen.getByText("Studio")).toBeTruthy();
  expect(screen.getByText("Couldn’t check Laptop.")).toBeTruthy();
  expect(screen.queryByText("Couldn’t match")).toBeNull();
});

it("leaves a newly reachable job unchecked and preserves the person's earlier choice", async () => {
  const rows = [proposal.rows[0], { ...proposal.rows[1], job: { ...job, host: "mac" } }];
  let online = false;
  request.mockImplementation(async env => {
    if (env === "mac" && !online) throw new Error("Offline");
    return { receipts: [], links: [] };
  });
  render(<ProposalCard proposal={{ ...proposal, rows }} />);
  await screen.findByText("Couldn’t check links");
  fireEvent.click(screen.getByRole("checkbox", { name: "Site to Lab" }));
  online = true;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("checkbox", { name: "App to Lab", checked: false });
  expect(screen.getAllByRole("checkbox", { checked: false })).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Link 0" }).hasAttribute("disabled")).toBe(true);
});

it("does not increase the count when the repo computer reconnects", async () => {
  home();
  transports.set("mac", { transport: "offline" });
  const data = { ...proposal, rows: [proposal.rows[0], { ...proposal.rows[1], repo: { ...repos[1], host: "mac" } }] };
  const view = render(<ProposalCard proposal={data} />);
  await screen.findByText("Couldn’t check repo");
  transports.set("mac", { transport: "open" });
  view.rerender(<ProposalCard proposal={data} />);
  await screen.findByRole("checkbox", { name: "App to Lab", checked: false });
  expect(screen.getByRole("button", { name: "Link 1" })).toBeTruthy();
});

it("keeps a failed row available without retrying a successful one", async () => {
  home(0);
  render(<ProposalCard proposal={proposal} />);
  fireEvent.click(await screen.findByRole("button", { name: "Link 2" }));
  await screen.findByText("Couldn’t link");
  fireEvent.click(await screen.findByRole("button", { name: "Link 1" }));
  await screen.findByText("Done");
  expect(request.mock.calls.filter(c => c[1] === "work.links.set").map(c => c[2].code.workspaceId))
    .toEqual(["Site", "App", "Site"]);
});

it("offers no write on an older job home without receipts", async () => {
  request.mockResolvedValue({ links: [] });
  render(<ProposalCard proposal={proposal} />);
  await screen.findAllByText("Update Docket");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(request.mock.calls.map(c => c[1])).toEqual(["work.links.list"]);
});

it("a read window lists the rows without offering to link", async () => {
  home();
  may.mockReturnValue(false);
  render(<ProposalCard proposal={proposal} />);
  await screen.findByText("Link on a computer with access.");
  expect(screen.queryByRole("button")).toBeNull();
});

it("distinguishes repos with the same name in the classic picker", async () => {
  render(<LinkDialog title="Link" description="Lab" empty="Empty" onClose={vi.fn()} onLink={vi.fn()}
    choices={["Mac", "PC"].map(host => ({ ...repos[0], host, kind: "code", environmentId: host }))} />);
  expect(await screen.findByRole("checkbox", { name: "Site Mac" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Site PC" })).toBeTruthy();
});

it("the classic dialog keeps checked repos across searches and submits them together", async () => {
  const link = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  render(<LinkDialog title="Link a code workspace" description="Lab" empty="Empty" onClose={close} onLink={link}
    choices={repos.map(repo => ({ ...repo, kind: "code", environmentId: "local" }))} />);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "App" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "App" }));
  expect(link).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Link 2 repos" })));
  await waitFor(() => expect(link).toHaveBeenCalledTimes(2));
  expect(link.mock.calls.map(([r]) => r.name)).toEqual(["Site", "App"]);
});
