// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { registry, type Link } from "../../../lib/connection";
import { IDLE_STATUS, type EnvironmentStatus } from "../../../lib/connection/types";

/**
 * Another computer's page (docs/agents/settings.md "The pages: computers"): its rows ask that computer over its own
 * link and write nowhere else; a key that may only read sees words; its line says how this window reaches it; Work
 * leads to the Work page's switch; Forget… asks first and drops only this Mac's record.
 */

const confirms: { title: string; body?: string }[] = [];
vi.mock("../../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string; body?: string }) => {
    confirms.push(request);
    return true;
  },
}));
const asked: unknown[][] = [];
vi.mock("../../../lib/monaco/debugTab", async (original) => ({
  ...(await original<typeof import("../../../lib/monaco/debugTab")>()),
  requestSettings: (...args: unknown[]) => asked.push(args),
}));
const jobs = vi.hoisted(() => ({ list: [] as { id: string; name: string; kind: string; environmentId: string }[] }));
vi.mock("../../../lib/tcserver/workspaces", async (original) => ({ ...(await original<object>()), useWorkspaces: () => jobs.list }));
vi.mock("../Work", () => ({ ComputerJobs: ({ computer }: { computer: string }) => <div data-computer-jobs={computer} /> }));
vi.mock("../../../lib/devicesClient", () => ({ readComputers: async () => ({ giver: null, box: null, computers: [] }), onDevicesPush: () => () => {}, actOnComputer: async () => ({ ok: true }), readSetupRun: async () => ({ run: null }), leaveSetup: async () => ({ ok: true }) }));
vi.mock("../../../lib/tcserver/link", async (original) => ({ ...(await original<typeof import("../../../lib/tcserver/link")>()), loadSavedEnvironments: async () => {} }));

const { ComputerLine, OtherComputerPage, behindWords, computerLineWords } = await import("./ComputerPage");
const { workSwitch } = await import("../../../lib/workSwitch");
const { resetCatalogProbes } = await import("../../../lib/tcserver/catalog");
const { Page } = await import("../../../components/page");

const admission = { cap: 120, pinned: null, default: 120, running: 118, queued: 7, memory: { budgetMB: 1, reserveMB: 1, perProcessMB: 1, freeMB: 1, floorMB: 1 } };
const status = { environmentId: "env_box", name: "box", enabled: true, port: 7677, configuredPort: 7677, running: true, error: null, origin: "https://d.example", publicOrigin: "", learnedOrigin: null, contract: 1, stuckMinutes: 10 };
const ANSWERS: Record<string, Record<string, unknown>> = {
  env_box: {
    "admission.get": admission,
    "admission.set": { ...admission, pinned: 90, cap: 90 },
    "remote.status": status,
    "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
    "limits.settings": { resume: true, fableFallback: true },
    "userServers.get": { servers: [{ name: "convex", apps: ["claude"], missing: false, rule: [] }], workspaces: [] },
    "doctor.get": { claude: { found: true, version: "2.4.1" } },
    "remote.keys.list": [],
    "remote.sessions.list": [],
    "remote.pairings.list": [],
    "host.deployStatus": { phase: "idle", installed: true, installHint: "", version: "1.0.397" },
    "work.get": { enabled: false },
    "host.name.get": { name: "box", chosen: null, fallback: "box" },
    "host.name.set": { name: "studio", chosen: "studio", fallback: "box" },
  },
  local: {
    "remote.environments.list": [{ id: "env_box", name: "The box", routes: [{ url: "wss://d.example/ws", kind: "tunnel" }], addedAt: 1, caps: ["admin"], keyName: "Mac" }],
    "remote.environments.remove": { ok: true },
    "remote.environments.update": { ok: true },
    "macBridge.policy.get": [],
  },
};
const requests: { env: string; method: string; params: unknown }[] = [];
let hello: { caps: string[]; key?: unknown } | null = null;
let transport: EnvironmentStatus["transport"] = "open";

function linkFor(env: string): Link {
  return {
    environmentId: env,
    connected: true,
    onOpen: () => () => {},
    onPush: () => () => {},
    onClose: () => () => {},
    request: (method: string, params: unknown) => {
      requests.push({ env, method, params });
      const answer = ANSWERS[env]?.[method];
      if (answer === undefined && method === "drain.settings") return Promise.reject(new Error(`unknown method: ${method}`));
      return answer === undefined ? Promise.reject(new Error(`no ${method}`)) : Promise.resolve(answer);
    },
  } as unknown as Link;
}
const links = { local: linkFor("local"), env_box: linkFor("env_box"), env_pc: linkFor("env_pc") } as Record<string, Link>;

beforeEach(() => {
  Object.assign(registry, {
    primary: () => links.local,
    link: (id: string) => links[id],
    linkOf: (id: string) => links[id],
    environment: () => undefined,
    environmentsSnapshot: () => ENVIRONMENTS,
    statusOf: (id: string) => (id === "env_box" ? boxStatus() : OPEN),
    statuses: () => statuses,
  });
});
const NO_STATUSES: ReadonlyMap<string, EnvironmentStatus> = new Map();
let statuses = NO_STATUSES;
const ENVIRONMENTS = [
  { id: "local", name: "This Mac", routes: [] },
  { id: "env_box", name: "The box", routes: [] },
  { id: "env_pc", name: "PURDUE-LT", routes: [] },
];
const OPEN: EnvironmentStatus = { ...IDLE_STATUS, transport: "open" };
let cached: EnvironmentStatus | null = null;
const boxStatus = (): EnvironmentStatus => (cached ??= { ...IDLE_STATUS, transport, lastHello: hello as EnvironmentStatus["lastHello"] });

afterEach(() => {
  cleanup();
  resetCatalogProbes();
  requests.length = 0;
  confirms.length = 0;
  asked.length = 0;
  hello = null;
  transport = "open";
  cached = null;
  statuses = NO_STATUSES;
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

describe("another computer's page", () => {
  it("writes a change to that computer's link and to no other", async () => {
    render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    const field = screen.getByLabelText("Threads at once") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "90" } });
    fireEvent.blur(field);
    await flush();
    const writes = requests.filter((r) => r.method.endsWith(".set"));
    expect(writes).toEqual([{ env: "env_box", method: "admission.set", params: { cap: 90 } }]);
    // This Mac is asked only for its own record of the box; PURDUE-LT is never asked.
    expect(requests.filter((r) => r.env === "local").map((r) => r.method).sort()).toEqual(expect.arrayContaining(["remote.environments.list"]));
    // The window's one host feed (lib/hostFacts.ts) asks hosts.facts of each link; the page asks PURDUE-LT nothing.
    expect(requests.filter((r) => r.env === "env_pc" && r.method !== "hosts.facts")).toEqual([]);
    expect(requests.filter((r) => r.env === "local").every((r) => !r.method.startsWith("admission") && !r.method.startsWith("remote.keys"))).toBe(true);
  });

  it("shows a key that may only read its values as words, and asks for nothing that needs more", async () => {
    hello = { caps: ["read", "operate"], key: { id: "k" } };
    const { container } = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(container.querySelector("[data-setting='pc.atOnce'] input")).toBeNull();
    // Who can is said once, under the title; the sign-in list it may not read is not drawn.
    render(<ComputerLine environmentId="env_box" />);
    expect(document.querySelectorAll("[data-managed]")).toHaveLength(1);
    expect(document.querySelector("[data-managed]")?.textContent).toBe(" Its settings are changed from a computer that manages the box.");
    // The list it may not read stands as its heading and one line, never as nothing.
    expect(container.querySelector("[data-setting='pc.signIns']")?.textContent).toContain("Listed on a computer that manages the box");
    expect(screen.queryByText("Add…")).toBeNull();
    // The window's one host feed (lib/hostFacts.ts) asks hosts.facts once a link, for the line's one state: not the page's.
    // Its Load section reads its load, a read any key may make.
    expect(requests.filter((r) => r.env === "env_box" && r.method !== "hosts.facts").map((r) => r.method).sort()).toEqual(["admission.get", "admission.get", "antigravity.path", "attachment.settings", "doctor.get", "doctor.get", "drain.settings", "eta.report", "limits.settings", "load.get", "userServers.get", "work.get"].sort());
  });

  it("reached through the box, sets what plan one's manage table lets this window set there (D1b), and asks nothing else of it", async () => {
    hello = { caps: ["admin", "read", "operate", "approve"], key: { id: "k" } };
    Object.assign(registry, { environment: (id: string) => (id === "env_box" ? { id, name: "The box", routes: [], credentialRef: "env_hub", via: "env_hub" } : undefined) });
    const kindIs = (kind: "own" | "managed" | "given") => {
      statuses = new Map([["env_hub", { ...OPEN, lastHello: { environmentId: "env_hub", contract: 1, caps: ["admin"], kinds: { env_box: { kind } } } }]]);
    };
    // No link says its kind: its controls stay words.
    const unknown = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(unknown.container.querySelector("[data-setting='pc.atOnce']")?.textContent).toContain("120");
    expect(unknown.container.querySelector("[data-setting='pc.atOnce'] input")).toBeNull();
    cleanup();
    // One of his own: the giver's window sets it, through its relayed lane.
    kindIs("own");
    const own = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    const field = own.container.querySelector("[data-setting='pc.atOnce'] input") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "90" } });
    fireEvent.blur(field);
    await flush();
    expect(requests.filter((r) => r.method.endsWith(".set"))).toEqual([{ env: "env_box", method: "admission.set", params: { cap: 90 } }]);
    expect(requests.filter((r) => r.env === "env_box").map((r) => r.method).filter((m) => m.startsWith("remote."))).toEqual([]);
    cleanup();
    // A managed computer takes its name alone.
    kindIs("managed");
    const managed = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(managed.container.querySelector("[data-setting='pc.atOnce'] input")).toBeNull();
  });

  it("leads to the Work page's switch, and forgets the box after asking, on this Mac alone", async () => {
    render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(document.querySelector("[data-setting='pc.work']")?.textContent).toContain("Off");
    fireEvent.click(screen.getByRole("button", { name: "Work on the box" }));
    // Setup, at the box's own row of Work is on for.
    expect(asked).toEqual([["work", "work.on:env_box"]]);
    fireEvent.click(screen.getByText("Forget…"));
    await flush();
    expect(confirms[0]).toEqual(expect.objectContaining({ title: "Forget the box?", body: "This Mac drops its link. The box still lets this Mac in until you remove it there." }));
    expect(requests.filter((r) => r.method === "remote.environments.remove")).toEqual([{ env: "local", method: "remote.environments.remove", params: { id: "env_box" } }]);
  });
});

describe("its kind", () => {
  it("says it as the box's host list does, in words with no control, and draws nothing where no link says one", async () => {
    const hub: EnvironmentStatus = { ...OPEN, lastHello: { environmentId: "env_hub", contract: 1, caps: ["admin"], kinds: { env_box: { kind: "managed", managed: { by: "Purdue", sector: "purdue" } } } } };
    statuses = new Map([["env_hub", hub]]);
    const { container } = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    const row = container.querySelector("[data-setting='pc.kind']");
    expect(row?.textContent).toBe("KindManaged by Purdue");
    expect(row?.querySelector("button, input")).toBeNull();
    // Nothing on the page writes a kind: only the giver's devices.kind on the box sets one.
    expect(requests.some((r) => r.method === "devices.kind")).toBe(false);
    cleanup();
    statuses = NO_STATUSES;
    const again = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(again.container.querySelector("[data-setting='pc.kind']")).toBeNull();
  });
});

describe("its jobs", () => {
  it("lists a computer's own jobs on its page, each to its New threads, and none without jobs", async () => {
    ANSWERS.env_box!["work.get"] = { enabled: true };
    jobs.list = [
      { id: "j1", name: "Cosmic", kind: "work", environmentId: "env_box" },
      { id: "j2", name: "Purdue Esports", kind: "work", environmentId: "env_box" },
      { id: "j3", name: "Unify", kind: "work", environmentId: "local" },
    ];
    try {
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      // The jobs' own rows, the box's alone (work/shell/WorkPage.tsx JobsAccess), in place of a row to Setup.
      expect(document.querySelector("[data-computer-jobs]")!.getAttribute("data-computer-jobs")).toBe("env_box");
      expect(document.querySelector("[data-setting='work.access']")).toBeNull();
      cleanup();
      jobs.list = [];
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      expect(document.querySelector("[data-computer-jobs]")).toBeNull();
    } finally {
      ANSWERS.env_box!["work.get"] = { enabled: false };
      jobs.list = [];
      workSwitch.reset();
    }
  });
});

describe("a computer whose id another machine registers under", () => {
  const was = ANSWERS.env_box["doctor.get"];
  const shared = { ...(was as object), identity: { hardware: "a".repeat(64), model: "Mac17,11", unverified: false, copied: false, shared: { name: "Sixteen", model: "Mac16,5", at: 5 }, peers: [] } };
  afterEach(() => {
    ANSWERS.env_box["doctor.get"] = was;
  });

  it("says so under its title on a line of its own, in amber, with no press", async () => {
    ANSWERS.env_box["doctor.get"] = shared;
    const { container } = render(<Page title="The box" description={<ComputerLine environmentId="env_box" />}>{null}</Page>);
    await flush();
    const line = container.querySelector("[data-identity-shared]");
    expect(line?.textContent).toBe("Another computer is using this computer's identity.");
    expect(line?.className).toBe("block text-warning");
    // Under the connection's words, in the title's own paragraph; the line adds no button.
    expect(line?.previousElementSibling?.hasAttribute("data-computer-line")).toBe(true);
    expect(container.querySelectorAll("header button")).toHaveLength(0);
  });

  it("says nothing while its id is its own, on a Docket from before the stamp, or when its doctor does not answer", async () => {
    for (const answer of [{ ...shared, identity: { ...shared.identity, shared: null } }, was, undefined]) {
      if (answer === undefined) delete ANSWERS.env_box["doctor.get"];
      else ANSWERS.env_box["doctor.get"] = answer;
      resetCatalogProbes();
      const { container, unmount } = render(<ComputerLine environmentId="env_box" />);
      await flush();
      expect(container.querySelector("[data-identity-shared]")).toBeNull();
      expect(container.textContent).toBe("Connected.");
      unmount();
    }
  });

  it("asks nothing of a computer out of reach", async () => {
    ANSWERS.env_box["doctor.get"] = shared;
    transport = "offline";
    const { container } = render(<ComputerLine environmentId="env_box" />);
    await flush();
    expect(container.querySelector("[data-identity-shared]")).toBeNull();
    expect(requests.some((r) => r.env === "env_box" && r.method === "doctor.get")).toBe(false);
  });
});

describe("a copy's ask to take a computer's identity", () => {
  const was = ANSWERS.env_box["doctor.get"];
  const peer = (request: object) => ({
    ...(was as object),
    identity: { hardware: null, model: null, unverified: false, copied: false, shared: null, peers: [{ environmentId: "env_pc", holder: { stamp: "a".repeat(64), name: "PURDUE-LT", model: "Mac17,11", bundle: null, firstAt: 1, lastAt: 2 }, others: [], request }] },
  });
  const ask = { stamp: "b".repeat(64), name: "Sixteen", model: "Mac16,5", at: 5 };
  afterEach(() => {
    ANSWERS.env_box["doctor.get"] = was;
    delete ANSWERS.env_box["identity.replace.allow"];
    delete ANSWERS.env_box["identity.replace.decline"];
  });

  it("says who asks under that computer's title, and Allow asks once more before the host moves the identity", async () => {
    ANSWERS.env_box["doctor.get"] = peer(ask);
    ANSWERS.env_box["identity.replace.allow"] = { identity: {} };
    hello = { caps: ["admin"] };
    const { container } = render(<Page title="PURDUE-LT" description={<ComputerLine environmentId="env_pc" />}>{null}</Page>);
    await flush();
    const line = container.querySelector("[data-replace-ask]");
    expect(line?.textContent).toBe('"Sixteen" (Mac16,5) asks to take this computer’s identity.');
    expect(line?.className).toBe("block text-warning");
    fireEvent.click(screen.getByRole("button", { name: "Allow…" }));
    await flush();
    expect(confirms.at(-1)?.title).toBe("Let the other computer take this identity?");
    expect(requests.filter((r) => r.method.startsWith("identity.replace"))).toEqual([{ env: "env_box", method: "identity.replace.allow", params: { environmentId: "env_pc" } }]);
  });

  it("Decline answers on the host that holds the ask, with no question", async () => {
    ANSWERS.env_box["doctor.get"] = peer(ask);
    ANSWERS.env_box["identity.replace.decline"] = { identity: {} };
    hello = { caps: ["admin"] };
    render(<Page title="PURDUE-LT" description={<ComputerLine environmentId="env_pc" />}>{null}</Page>);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await flush();
    expect(confirms).toEqual([]);
    expect(requests.filter((r) => r.method.startsWith("identity.replace"))).toEqual([{ env: "env_box", method: "identity.replace.decline", params: { environmentId: "env_pc" } }]);
  });

  it("draws no press for a key that may not answer there, and nothing for a declined ask", async () => {
    ANSWERS.env_box["doctor.get"] = peer(ask);
    hello = { caps: ["read"], key: { id: "k" } };
    const { container, unmount } = render(<Page title="PURDUE-LT" description={<ComputerLine environmentId="env_pc" />}>{null}</Page>);
    await flush();
    expect(container.querySelector("[data-replace-ask]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Allow…" })).toBeNull();
    unmount();
    resetCatalogProbes();
    ANSWERS.env_box["doctor.get"] = peer({ ...ask, declinedAt: 9 });
    const again = render(<ComputerLine environmentId="env_pc" />);
    await flush();
    expect(again.container.querySelector("[data-replace-ask]")).toBeNull();
  });
});

describe("a computer that did not answer", () => {
  it("says so once with one Retry, claims no connection, and keeps this Mac's own record", async () => {
    const was = ANSWERS.env_box["admission.get"];
    delete ANSWERS.env_box["admission.get"];
    try {
      const { container } = render(
        <>
          <ComputerLine environmentId="env_box" />
          <OtherComputerPage environmentId="env_box" />
        </>,
      );
      await flush();
      await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
      expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
      expect(container.textContent).not.toContain("Connected");
      expect(container.querySelector("[data-setting='pc.atOnce']")).toBeNull();
      expect(container.querySelector("[data-setting='pc.work']")).toBeNull();
      expect(container.querySelector("[data-setting='pc.forget']")).not.toBeNull();
    } finally {
      ANSWERS.env_box["admission.get"] = was;
    }
  });
});

describe("while the box has not answered", () => {
  it("holds its version and its title line as bones, claiming nothing", async () => {
    const was = ANSWERS.env_box["admission.get"];
    ANSWERS.env_box["admission.get"] = new Promise(() => {}) as never;
    ANSWERS.env_box["work.get"] = new Promise(() => {}) as never;
    hello = { caps: ["read", "operate", "approve", "admin"], build: { version: "1.0.397", release: 397 } } as never;
    try {
      const { container } = render(
        <>
          <ComputerLine environmentId="env_box" />
          <OtherComputerPage environmentId="env_box" />
        </>,
      );
      await flush();
      expect(container.textContent).not.toContain("Connected");
      expect(container.textContent).not.toContain("1.0.397");
      // Each line and the Update… press drawn from samples, unseen and inert: no press to make yet.
      expect(container.querySelector("[data-computer-line] [data-region][data-inline][data-bones]")).not.toBeNull();
      expect(container.querySelector("[data-setting='pc.version'] [data-region][data-inline][data-bones]")).not.toBeNull();
      expect(container.querySelector("[data-setting='pc.version'] [data-region][data-bones] [skullet-loading] button")).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Update…" })).toBeNull();
      expect(container.querySelector("[data-setting='pc.work'] [data-region][data-inline][data-bones]")).not.toBeNull();
    } finally {
      ANSWERS.env_box["admission.get"] = was;
      ANSWERS.env_box["work.get"] = { enabled: false };
    }
  });
});

describe("On this Mac's record", () => {
  it("says a failed read of this Mac's record once, naming this Mac, with Retry and nothing under it", async () => {
    const was = ANSWERS.local["remote.environments.list"];
    delete ANSWERS.local["remote.environments.list"];
    try {
      const { container } = render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      const section = [...container.querySelectorAll("section")].find((s) => s.textContent?.startsWith("On this Mac"))!;
      expect(section.querySelectorAll("[data-read-failure]")).toHaveLength(1);
      expect(section.querySelectorAll("button")).toHaveLength(1);
      // Rows that hang on the read are not drawn: no name, no addresses, no Forget… that could not work.
      expect(section.querySelector("[data-setting='pc.name']")).toBeNull();
      expect(section.querySelector("[data-setting='pc.forget']")).toBeNull();
    } finally {
      ANSWERS.local["remote.environments.list"] = was;
    }
  });
});

describe("out of reach", () => {
  it("shows what this Mac knows of it and asks it nothing", async () => {
    transport = "offline";
    const { container } = render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(requests.some((r) => r.env === "env_box")).toBe(false);
    expect(container.querySelector("[data-setting='pc.atOnce']")).toBeNull();
    expect(container.querySelector("[data-setting='pc.work']")).not.toBeNull();
    expect(container.querySelector("[data-setting='pc.forget']")).not.toBeNull();
  });

  it("says Work's last answer as such, and claims no state it never heard", async () => {
    localStorage.removeItem("docket.settings.workSeen");
    // In reach, Work's own read: On, kept as its last answer.
    ANSWERS.env_box["work.get"] = { enabled: true };
    try {
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      expect(document.querySelector("[data-setting='pc.work']")?.textContent).toContain("On");
      cleanup();
      transport = "offline";
      cached = null;
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      expect(document.querySelector("[data-setting='pc.work']")?.textContent).toContain("On when last seen");
      // Never heard, nothing remembered: no state at all, never Off.
      cleanup();
      localStorage.removeItem("docket.settings.workSeen");
      workSwitch.reset();
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      const row = document.querySelector("[data-setting='pc.work']")!;
      expect(row.textContent).not.toContain("Off");
      expect(row.textContent).not.toContain("On");
    } finally {
      ANSWERS.env_box["work.get"] = { enabled: false };
      workSwitch.reset();
    }
  });
});

describe("the title line", () => {
  it("offers Retry to an offline computer", async () => {
    transport = "offline";
    render(
      <Page title="The box" description={<ComputerLine environmentId="env_box" />}>
        {null}
      </Page>,
    );
    await flush();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });
});

describe("its name", () => {
  it("is written on the box itself, from Advanced, and never kept on this Mac", async () => {
    render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    const field = screen.getByLabelText("Name") as HTMLInputElement;
    // Empty means the name it has on its own, shown in its place.
    expect(field.value).toBe("");
    expect(field.placeholder).toBe("box");
    expect(field.closest("[data-fold]")).not.toBeNull();
    fireEvent.change(field, { target: { value: "studio" } });
    fireEvent.blur(field);
    await flush();
    expect(requests.filter((r) => r.method === "host.name.set")).toEqual([{ env: "env_box", method: "host.name.set", params: { name: "studio" } }]);
    expect(field.value).toBe("studio");
    expect(requests.some((r) => r.method === "remote.environments.update")).toBe(false);
    expect(document.querySelector("[data-setting='pc.addresses']")?.textContent).toContain("d.example");
  });

  it("goes back to its own name when cleared", async () => {
    ANSWERS.env_box["host.name.get"] = { name: "studio", chosen: "studio", fallback: "box" };
    ANSWERS.env_box["host.name.set"] = { name: "box", chosen: null, fallback: "box" };
    try {
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      const field = screen.getByLabelText("Name") as HTMLInputElement;
      expect(field.value).toBe("studio");
      fireEvent.change(field, { target: { value: "" } });
      fireEvent.blur(field);
      await flush();
      expect(requests.filter((r) => r.method === "host.name.set").map((r) => r.params)).toEqual([{ name: null }]);
    } finally {
      ANSWERS.env_box["host.name.get"] = { name: "box", chosen: null, fallback: "box" };
      ANSWERS.env_box["host.name.set"] = { name: "studio", chosen: "studio", fallback: "box" };
    }
  });

  it("has no row where its key may not rename it, or on a computer from before the setting", async () => {
    hello = { caps: ["read", "operate"], key: { id: "k" } };
    render(<OtherComputerPage environmentId="env_box" />);
    await flush();
    expect(document.querySelector("[data-setting='pc.name']")).toBeNull();
    cleanup();
    hello = null;
    cached = null;
    // A Docket from before it answers as the server does any method it lacks.
    ANSWERS.env_box["host.name.get"] = undefined;
    links.env_box = { ...linkFor("env_box"), request: (method: string, params: unknown) => (method === "host.name.get" ? Promise.reject(new Error("unknown method host.name.get")) : linkFor("env_box").request(method, params)) } as Link;
    try {
      render(<OtherComputerPage environmentId="env_box" />);
      await flush();
      expect(document.querySelector("[data-setting='pc.name']")).toBeNull();
      // Nor a failure line: it has nothing to say.
      expect(document.body.textContent).not.toMatch(/did not answer|unknown method/i);
    } finally {
      links.env_box = linkFor("env_box");
      ANSWERS.env_box["host.name.get"] = { name: "box", chosen: null, fallback: "box" };
    }
  });
});

describe("its words", () => {
  it("says how this window reaches it", () => {
    expect(computerLineWords({ transport: "open", url: "wss://docket.landonhale.com/ws", lastSeen: null, word: null, web: false })).toBe("Connected at docket.landonhale.com.");
    // Not reached, the computer's one state's word: the title names it.
    const at = new Date(2026, 11, 10, 9, 14).getTime();
    expect(computerLineWords({ transport: "offline", url: undefined, lastSeen: at, word: "Offline", web: false, now: at + 2 * 60_000 })).toBe("Offline since 9:14 AM.");
    expect(computerLineWords({ transport: "offline", url: undefined, lastSeen: null, word: "Offline since 9:14 AM", web: false })).toBe("Offline since 9:14 AM.");
    expect(computerLineWords({ transport: "offline", url: undefined, lastSeen: null, word: null, web: false })).toBe("Offline.");
    expect(computerLineWords({ transport: "unauthorized", url: undefined, lastSeen: null, word: "Signed out", web: false })).toBe("Signed out.");
    expect(computerLineWords({ transport: "reconnecting", url: undefined, lastSeen: at, word: "Reconnecting…", web: false })).toBe("Reconnecting…");
    // The box sees it asleep while this window's link still stands: the state wins; locked is still reached.
    expect(computerLineWords({ transport: "open", url: undefined, lastSeen: null, word: "Asleep", web: false })).toBe("Asleep.");
    expect(computerLineWords({ transport: "open", url: undefined, lastSeen: null, word: "Locked", web: false })).toBe("Connected.");
  });

  it("says how far behind it is", () => {
    expect(behindWords(2)).toBe("2 releases behind");
    expect(behindWords(1)).toBe("1 release behind");
    expect(behindWords(0)).toBe("Up to date");
    expect(behindWords(null)).toBeUndefined();
  });
});
