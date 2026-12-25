import type { FsPage } from "@shared/contract-fsgit";
import type { CanvasSource } from "@shared/work";
import { ONE_KIND_WITHHELD } from "@shared/work/oneKind";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import type { PageGrant } from "../../surfaces/LivePage";
import { filesLink } from "./farLink";

/** Where an HTML file of the Files place lies: the computer, and the file as that computer names it. */
export interface PageLies {
  link: string;
  ref: CanvasSource;
}

/**
 * What lets a view read an HTML file and what its page needs (`work.files.page`). A Files tab's copy of a file on another
 * computer is asked for where the file lies first, since its styles and pictures lie beside it there; where that computer
 * does not answer, the page is the copy alone. A job with its own rules has no web, whichever computer answered.
 */
export async function grantFilePage(env: string, workspaceId: string, here: { source: CanvasSource; itemId?: string }, lies: PageLies | null): Promise<PageGrant | null> {
  const ask = (link: string, params: { ref: CanvasSource; itemId?: string }): Promise<PageGrant> =>
    filesLink(link)
      .request<FsPage>("work.files.page", { workspaceId, ...params })
      .then((page) => ({ ...page, host: link, web: page.web && !ONE_KIND_WITHHELD.includes(workspaceStore.workspace(workspaceId)?.sector ?? "") }));
  const far = lies && lies.link !== env ? await ask(lies.link, { ref: lies.ref }).catch(() => null) : null;
  return far ?? ask(env, { ref: here.source, ...(here.itemId ? { itemId: here.itemId } : {}) });
}
