// bun run ui:preview src/renderer/src/surfaces/settings/computers/Ready.tsx#Ready --shot --fresh
// Ready for work's Checkouts row in each of its states: every project to clone, some that cannot be, and none that can
// (each by name and why, with no press). Made-up computers; a stand-in host answers the read.
import { checkoutsRow, type Readiness, type ReadyRow } from "@server/shared/readiness";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";

const project = (name: string) => ({ projectLinkId: `pl_${name}`, workspaceLinkId: `wl_${name}`, name, branch: null, mode: "local", callerWorkspacePath: `/srv/agents/work/${name}`, callerProjectCwd: `/srv/agents/work/${name}`, workspaceGithubRepo: `LandonDev/${name}` });
const cannot = [
  { name: "SeeTheReaction", why: "no-repo" as const },
  { name: "SchedUni", why: "no-repo" as const },
  { name: "UnifyLeagues-v2", why: "no-repo" as const },
  { name: "CosmicClient", why: "not-git" as const },
];

/** A host whose readiness is the one row. */
function hostWith(row: ReadyRow | null): Host {
  const readiness: Readiness = { platform: "darwin", at: 0, rows: row ? [row] : [] };
  const request = <T,>(): Promise<T> => Promise.resolve(readiness as T);
  const link = { environmentId: "env_mini", connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as unknown as Link;
  return { environmentId: "env_mini", link, connected: true, name: { name: "Mac mini", own: false }, may: () => true, request };
}

export const fixtures = [
  { name: "Every project left can be cloned: Clone all", props: { rows: "pc", host: hostWith(checkoutsRow({ projects: [project("docket"), project("aliax")] }, 31)) } },
  { name: "Some cannot be cloned: by name and why, Clone the rest", props: { rows: "pc", host: hostWith(checkoutsRow({ projects: [project("docket"), project("aliax")], cannot }, 31)) } },
  { name: "None left can be cloned from here: no press", props: { rows: "pc", host: hostWith(checkoutsRow({ projects: [], cannot }, 31)) } },
];
