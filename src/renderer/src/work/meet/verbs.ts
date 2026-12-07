import type { PageRow, PollRow } from "@shared/work/meet";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { CopyPlus, Pencil, Trash2 } from "../../chrome/icons";
import type { MenuRow } from "../../chrome/menuRows";
import { sayError } from "../canvas/frame";
import { Share } from "../icons";
import type { LifeosSession } from "../shell/lifeos";
import { meetErrorWords, meetWrites } from "./data";
import { openMaker, openPageMaker, openShare, setPlace } from "./place";

/**
 * What a poll's and a page's verbs do, wherever they are pressed (docs/agents/work-meet.md "Scheduling"): a list row's
 * menu, the report's and the screen's More, the maker's Delete. One copy of each confirm: a published poll's says its
 * answers go and its link stops, a page's that booked meetings stay; a draft has neither, so its says only its name.
 */

export type PollFacts = Pick<PollRow, "_id" | "title" | "state">;
export type PageFacts = Pick<PageRow, "_id" | "title" | "state">;
type At = { env: string; workspaceId: string; lifeos: LifeosSession };

export const EDIT_ROW: MenuRow = { kind: "item", id: "edit", label: "Edit…", icon: Pencil };
export const DUPLICATE_ROW: MenuRow = { kind: "item", id: "duplicate", label: "Duplicate", icon: CopyPlus };
export const DELETE_ROW: MenuRow = { kind: "item", id: "delete", label: "Delete…", icon: Trash2, danger: true };
const OPEN_ROW: MenuRow = { kind: "item", id: "open", label: "Open" };
const SHARE_ROW: MenuRow = { kind: "item", id: "share", label: "Share…", icon: Share };

/** A list row's menu: a draft's Edit…, Duplicate, Delete…; any other's Open, Share… where it has an address, Duplicate, Delete…. */
export function pollRows(poll: Pick<PollRow, "state" | "publicId">): MenuRow[] {
  if (poll.state === "draft") return [EDIT_ROW, DUPLICATE_ROW, { kind: "sep" }, DELETE_ROW];
  return [OPEN_ROW, ...(poll.publicId ? [SHARE_ROW] : []), DUPLICATE_ROW, { kind: "sep" }, DELETE_ROW];
}

export function pageRows(page: Pick<PageRow, "state">): MenuRow[] {
  if (page.state === "draft") return [EDIT_ROW, DUPLICATE_ROW, { kind: "sep" }, DELETE_ROW];
  return [OPEN_ROW, SHARE_ROW, DUPLICATE_ROW, { kind: "sep" }, DELETE_ROW];
}

const said = (env: string, what: string) => (err: unknown) => sayError(new Error(meetErrorWords(err, what)), meetErrorWords(err, what), env);
/** A refusal inside a confirm is its red line, in his words. */
const refused = (what: string) => (err: unknown) => {
  throw new Error(meetErrorWords(err, what));
};

/**
 * Asks, then deletes the poll; `gone` runs as the delete lands, inside the confirm, so the place that showed the poll
 * leaves it before the dialog does. A refusal stays in the confirm, and the poll with it.
 */
export function removePoll(lifeos: LifeosSession, poll: PollFacts, gone?: () => void): Promise<boolean> {
  const name = poll.title.trim() || "Untitled poll";
  const draft = poll.state === "draft";
  return confirmAction({
    title: draft ? `Delete the draft ${name}?` : `Delete ${name}?`,
    ...(draft ? {} : { body: "Its answers go with it, and its link stops opening." }),
    action: draft ? "Delete draft" : "Delete poll",
    danger: true,
    run: () => meetWrites(lifeos).removePoll(poll._id).then(() => gone?.(), refused("LifeOS did not delete the poll")),
  });
}

export function removePage(lifeos: LifeosSession, page: PageFacts, gone?: () => void): Promise<boolean> {
  const name = page.title.trim() || "Untitled page";
  const draft = page.state === "draft";
  return confirmAction({
    title: draft ? `Delete the draft ${name}?` : `Delete ${name}?`,
    ...(draft ? {} : { body: "Its link stops opening. Meetings already booked stay on your calendar." }),
    action: draft ? "Delete draft" : "Delete page",
    danger: true,
    run: () => meetWrites(lifeos).removePage(page._id).then(() => gone?.(), refused("LifeOS did not delete the page")),
  });
}

/** A poll's shared verbs: Edit…, Open, Share…, Duplicate (a draft copy, opened in the maker) and Delete…, then `gone`. */
export function pickPoll(pick: string, { env, workspaceId, lifeos }: At, poll: PollFacts, gone?: () => void): void {
  if (pick === "edit") return openMaker(workspaceId, poll._id);
  if (pick === "open") return setPlace(workspaceId, { poll: poll._id, page: null, booking: null });
  if (pick === "share") return openShare(workspaceId, { poll: poll._id });
  if (pick === "duplicate") return void meetWrites(lifeos).duplicate(poll._id).then((made) => openMaker(workspaceId, made.id), said(env, "LifeOS did not copy the poll"));
  if (pick === "delete") void removePoll(lifeos, poll, gone);
}

export function pickPage(pick: string, { env, workspaceId, lifeos }: At, page: PageFacts, gone?: () => void): void {
  if (pick === "edit") return openPageMaker(workspaceId, page._id);
  if (pick === "open") return setPlace(workspaceId, { page: page._id, poll: null, booking: null });
  if (pick === "share") return openShare(workspaceId, { page: page._id });
  if (pick === "duplicate") return void meetWrites(lifeos).duplicatePage(page._id).then((made) => openPageMaker(workspaceId, made.id), said(env, "LifeOS did not copy the page"));
  if (pick === "delete") void removePage(lifeos, page, gone);
}
