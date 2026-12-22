import { PROJECT_ONE_KIND } from "../../../lib/settings/map";
import type { JobKey } from "../../identity";
import { JobSwitch } from "./JobSwitch";
import { putOneKind } from "./oneKind";

/** His flip for one kind of thread (docs/agents/workspace-links.md): a new thread of this job does work and code.
 *  `jobKey` names the job whose screens follow the flip (oneKind.ts). */
export function OneKindSwitch({ jobKey, ...home }: { environmentId: string; workspaceId: string; jobKey?: JobKey }) {
  return (
    <JobSwitch {...home} setting={PROJECT_ONE_KIND} line="New threads do work and code"
      read={s => s?.oneKind === true} patch={oneKind => ({ oneKind })}
      onValue={on => { if (jobKey) putOneKind(jobKey, on); }} />
  );
}
