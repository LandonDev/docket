import type { GuestAddress } from "@shared/contract-work-guests";
import { DOWNLOAD_NAMES } from "@shared/work/guestDownloads";
import { accessWords, gated, PURDUE_SECTOR } from "@shared/work/guestAccess";
import type { GuestLinkActs, GuestLinkInfo } from "work-kit/mail";
import { loadToast } from "../../components/ui/toaster";
import { copyText } from "../../lib/clipboard";
import { registry } from "../../lib/connection";
import { openUrl } from "../../lib/native";
import { shared } from "../tasks/store";
import { isLive, linkItem, type GuestLinkRow, type GuestSource } from "./api";
import { chipLinkOf, dropKeptLinks } from "./chipLinks";

/**
 * What a guest link's chip does, in an answer and in a draft (docs/agents/work-guests.md "A thread's link"): Copy
 * address and Open ask the host that holds the link for its address each time, with his own key, and hand it to his
 * clipboard or his browser alone; Manage… opens the Share sheet on that link; Revoke… asks once.
 */

/** The address, asked of the host that holds the link each time, handed to one use and kept nowhere. */
export async function withAddress(home: string, id: string, use: (url: string) => unknown, done?: string): Promise<void> {
  const toast = await loadToast();
  try {
    const { url } = await registry.linkOf(home).request<GuestAddress>("work.guests.address", { linkId: id });
    if (!url) return void toast.error("This link's address was not kept. Replace its address in Settings, Files, Guests.");
    await use(url);
    if (done) toast.message(done);
  } catch {
    toast.error("Couldn't reach the computer that holds this link");
  }
}

/** The Share sheet Manage… asked for: the link's thing on the host that holds it, open on that link. */
/** `purdue`: the item is in Purdue's job, as the host read it (`GuestLinkRow.sector`). */
export type ManageAsk = { n: number; env: string; source: GuestSource; title: string; linkId: string; purdue: boolean };
export const manageAsk = shared<ManageAsk | null>(null);
let asks = 0;

/** The thing a link's row names, as the Share sheet takes it: a file's row drops the id the list keys it by. */
export function sourceOfRow(source: GuestLinkRow["source"]): GuestSource {
  return source.at === "file" ? { at: "file", host: source.host, path: source.path } : source;
}

/**
 * A link's row as the composer's chip reads it (work-kit's `GuestLinkInfo`): its downloads in words. The kit's chip has
 * no field for a rule, so a gated link's rule rides its name as a clause ("Ken Ito, anyone at purdue.edu").
 */
export function chipInfo(l: GuestLinkRow, now = Date.now()): GuestLinkInfo {
  return {
    name: gated(l.access) ? `${l.name}, ${accessWords(l.access)}` : l.name,
    title: linkItem(l),
    role: l.role,
    expiresAt: l.expiresAt,
    live: isLive(l, now),
    ...(l.downloads ? { downloads: l.downloads.map((d) => DOWNLOAD_NAMES[d]) } : {}),
  };
}

const watched = new Set<string>();
/** A link changed on its host (revoked, its access or downloads): every chip on screen reads again. */
function watch(home: string, forget: () => void): void {
  if (watched.has(home)) return;
  watched.add(home);
  registry.linkOf(home).onPush((push) => {
    if (push.push !== "work.guests") return;
    dropKeptLinks();
    forget();
  });
}

/** Mail's chip presses (`MailKit.guestLinkActs`); `forget` is work-kit's `forgetGuestLinks`. */
export function chipLinkActs(forget: (id?: string) => void): GuestLinkActs {
  const holding = async (id: string): Promise<{ link: GuestLinkRow; home: string } | null> => {
    const got = await chipLinkOf(id);
    if (got?.link) {
      watch(got.home, forget);
      return { link: got.link, home: got.home };
    }
    (await loadToast()).error("Couldn't find this guest link on a connected computer");
    return null;
  };
  return {
    copy: async (id) => {
      const got = await holding(id);
      if (got) await withAddress(got.home, id, copyText, "Address copied");
    },
    open: async (id) => {
      const got = await holding(id);
      if (got) await withAddress(got.home, id, openUrl);
    },
    manage: (id) =>
      void holding(id).then((got) => {
        if (got) manageAsk.set({ n: ++asks, env: got.home, source: sourceOfRow(got.link.source), title: linkItem(got.link), linkId: id, purdue: got.link.sector === PURDUE_SECTOR });
      }),
    revoke: async (id) => {
      const got = await holding(id);
      if (!got) return false;
      const { confirmRevoke } = await import("./Share");
      if (!(await confirmRevoke(got.link.name))) return false;
      try {
        await registry.linkOf(got.home).request("work.guests.revoke", { linkId: id });
      } catch {
        (await loadToast()).error("Couldn't revoke the link");
        return false;
      }
      dropKeptLinks();
      return true;
    },
  };
}
