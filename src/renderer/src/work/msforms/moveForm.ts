import type { MsFormView } from "@shared/contract-work-msforms";
import { registry } from "../../lib/connection";

/**
 * His Move to… on a Microsoft form (docs/agents/work-msforms.md "Moving a form"): the form, by its results workbook, to
 * another folder of its own library, as Files names the folder. The host refuses another library in plain words before
 * anything runs, and every window showing the form hears `work.msforms.moving`, then the view in its new folder.
 */
export const MOVE_MS = 120_000;

export function moveForm(env: string, workspaceId: string, formId: string, folder: { host: string; path: string }): Promise<MsFormView> {
  return registry.linkOf(env).request<MsFormView>("work.msforms.move", { workspaceId, formId, folder: { at: "file", host: folder.host, path: folder.path } }, { timeoutMs: MOVE_MS });
}
