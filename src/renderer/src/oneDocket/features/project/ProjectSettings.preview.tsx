import type { WorkspaceLink } from "@shared/contract-work-links";
import { workspaceIdentity } from "../../identity";
import type { WorkspaceLinks } from "../combine";
import { registry } from "../../../lib/connection";
import { KeepThreadsSwitch } from "./KeepThreadsSwitch";
import { OneKindSwitch } from "./OneKindSwitch";
import { SettingsSheet, UnusedStandIn } from "./ProjectSettings";
import type { Homes } from "./homes";

type Scene = "readonly" | "owner" | "offline" | "missing" | "second" | "standIn" | "oneKind" | "purdue" | "reading" | "unread";
const computer = "preview-box";
const sector = "garden";
const name = "Garden";
const job = { environmentId: computer, id: sector, name, path: "/garden", kind: "work", git: false, sector, createdAt: 1 } as const;
const repos = ["Plant guide", "Seed library"].map((label, index) => ({
  id: "repo" + index, environmentId: computer, name: label, path: "/sites/" + index, git: true, createdAt: 1,
}));
const links: WorkspaceLink[] = repos.map(repo => ({
  id: repo.id, workHost: computer, workWorkspaceId: sector, workName: name, workSector: sector,
  codeHost: computer, codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: null, madeAt: 1,
}));
const idle = () => {};

// The home's answer for its switches, in this preview alone.
const answer = { mayUseDesktop: [], voice: false, windowsVm: true, oneKind: true };
const switches = ["oneKind", "purdue", "reading", "unread"];
const answerSwitches = (scene: Scene) => {
  (registry as unknown as { link: unknown }).link = () => ({
    connected: true,
    request: () => scene === "reading" ? new Promise(() => {}) : scene === "unread" ? Promise.reject(new Error("offline")) : Promise.resolve(answer),
  });
};

export function ProjectSettingsPreview({ scene = "owner" }: { scene?: Scene }) {
  if (switches.includes(scene)) answerSwitches(scene);
  const identity = workspaceIdentity({
    primary: "local", box: computer, reachable: new Set([computer]), workOn: new Set([computer]),
    ownOrder: [], workspaces: [job, ...repos], links,
  });
  const model: WorkspaceLinks = {
    identity, links, state: () => scene === "readonly" ? "readonly" : scene === "offline" ? "offline" : "ready",
    add: async () => {}, remove: async () => {}, retry: idle,
  };
  const status = scene === "missing" || scene === "offline" ? scene : undefined;
  const homes: Homes = {
    list: {
      homes: [{ sector, home: computer, name: "garden-srv.local", status }],
      copies: scene === "second" ? [{ sector, home: computer, computer: "desk", workspaceId: "garden2" }] : [],
    },
    loading: false, releaseOn: computer, own: scene === "standIn", local: "local", reload: idle,
  };
  return (
    <SettingsSheet name={name} sector={sector} job={identity.tabs.find(t => t.job)?.job ?? undefined}
      homes={homes} links={model} close={idle} onAdded={idle}>
      {scene === "standIn" && <UnusedStandIn name={name} onRemove={async () => {}} done={idle} />}
      {switches.includes(scene) && (
        <div className="grid gap-2">
          {scene !== "purdue" && <OneKindSwitch environmentId={computer} workspaceId={sector} />}
          <KeepThreadsSwitch environmentId={computer} workspaceId={sector} sector={scene === "purdue" ? "purdue" : sector} />
        </div>
      )}
    </SettingsSheet>
  );
}
