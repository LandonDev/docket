import { keepsThreads } from "@shared/work";
import { PROJECT_KEEP_THREADS } from "../../../lib/settings/map";
import { JobSwitch } from "./JobSwitch";

/** His limit on who reads this job's threads (docs/agents/workspace-links.md "Who reads what"). Off but for a job with
 *  its own rules (Purdue), which starts with it on. */
export function KeepThreadsSwitch({ sector, ...home }: { environmentId: string; workspaceId: string; sector: string }) {
  return (
    <JobSwitch {...home} setting={PROJECT_KEEP_THREADS} line="Only this job and its linked repos read them"
      read={s => keepsThreads(s ?? {}, sector)} patch={keepThreads => ({ keepThreads })} />
  );
}
