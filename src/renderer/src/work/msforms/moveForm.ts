import type { MsFormView, MsMovePlan } from "@shared/contract-work-msforms";
import { registry } from "../../lib/connection";

/**
 * His Move to… on a Microsoft form (docs/agents/work-msforms.md "Moving a form"): the form, by its results workbook, to
 * another folder of its own library, as Files names the folder. `planMove` reads first what his confirm says, both
 * folders and whether other people open the new one; `moveForm` runs with that word, which the host checks again. The
 * host refuses another library, or folders whose readers it cannot tell, in plain words before anything runs, and
 * every window showing the form hears `work.msforms.moving`, then the view in its new folder.
 */
export const MOVE_MS = 120_000;
const PLAN_MS = 60_000;

type Folder = { host: string; path: string };
const at = (folder: Folder) => ({ at: "file" as const, host: folder.host, path: folder.path });

export function planMove(env: string, workspaceId: string, formId: string, folder: Folder): Promise<MsMovePlan> {
  return registry.linkOf(env).request<MsMovePlan>("work.msforms.movePlan", { workspaceId, formId, folder: at(folder) }, { timeoutMs: PLAN_MS });
}

export function moveForm(env: string, workspaceId: string, formId: string, folder: Folder, audience: MsMovePlan["audience"]): Promise<MsFormView> {
  return registry.linkOf(env).request<MsFormView>("work.msforms.move", { workspaceId, formId, folder: at(folder), audience }, { timeoutMs: MOVE_MS });
}
