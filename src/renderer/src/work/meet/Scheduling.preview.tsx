// A preview page for `bun run ui:preview src/renderer/src/work/meet/Scheduling.preview.tsx#SchedulingPreview --props '{"state":"full"}'`:
// meeting pickers' screens in their frame, over a LifeOS that answers from made-up polls and people at example.com.
// States: `full` (Scheduling with polls and booking pages), `row-menu` (a draft row's menu open from its ⋯), `empty`, `loading`, `agenda` (Agenda's header with the
// Scheduling press wearing the wait mark), `menu` (Agenda's New menu open), `maker` (a new poll), `maker-weekly`,
// `maker-days`, `maker-errors` (Publish pressed on an empty title and no days), `maker-people` (people asked and a
// question), `maker-draft` (a draft to finish), `maker-open` (an open poll: its shape fixed), `question` (the gate's
// Add question dialog over the maker), `share` (after Publish), `share-qr`, `share-none` (no public origin on any
// host), `share-unchecked` (no host found an address and one did not answer), `share-failed` (the poll's read refused,
// with Retry), `share-gone` (the poll deleted), `report` (a poll's report: best times, the people asked, the grid), `report-person` (a person pressed),
// `report-cell` (a time pressed), `report-picked`, `report-days`, `report-weekly`, `report-loading`, `pick`, `pick-days`
// and `pick-weekly` (the Pick dialog of each kind), `pick-teams` (a poll on an Outlook calendar: a Teams link, made with the meeting),
// `pick-none` (every Invite check cleared: the meeting goes to his calendar alone); a set meeting's report of the other
// two kinds, `report-picked-days` and `report-picked-weekly`, and its Move: `pick-move` (Move… on the best time that
// holds the meeting: it opens on the other start), `pick-move-same` (the meeting's own start chosen back: the press
// off), `pick-move-days` (another hour of the meeting's day), `pick-move-weekly`, `pick-move-none` (a meeting that
// invites no one), `pick-move-off` (every tick of a meeting that invites three cleared: they are told), `pick-move-open`
// (a poll open again: the move closes it), `report-picked-waiting` and `pick-move-waiting` (the meeting's calendar write
// still waits: it is on no calendar yet), `report-picked-refused` (that first write refused: its reason, with Retry),
// `report-picked-move-waiting` and `report-picked-move-refused` (a move of a meeting the calendar already holds, waiting
// or refused), `pick-move-sending` (the calendar writing it this minute: Move off), `report-gone` (the meeting left his
// calendar: Pick again), `report-gone-open` (the same of a poll open again); `page-maker`, `page-maker-live`, `hours` (the job's hours dialog),
// `length` (Add a length), `mails` (Mails this page sends), `page` (a page's screen), `page-paused`, `page-draft`,
// `share-page`, `share-page-long` (a 24-character slug, one length's Copy pressed), `share-page-alike` (three 30-minute
// lengths, two of them alike, named apart), `share-page-90` (30, 60 and 90 minutes: "1 hr 30 min" stacks every row), `personal-link`, and a booking's sheet: `booking`, `booking-asked`, `booking-unconfirmed`,
// `booking-pending`, `booking-failed`, `booking-clash`, `booking-cancelled`; `booking-cancel` (Cancel booking's
// confirm), `booking-cancel-held` (its confirm for a booking that never reached the calendar), `move` (Move over the page's open times), `move-taken` and `move-wait` (its two refusals), `move-none`
// (nothing open), and `page-maker-outlook` (a job whose calendar is Outlook's: Teams links alone). Rendered by
// nothing in the app.
import { useEffect } from "react";
import { MotionGlobalConfig } from "motion/react";
import { keepPlace } from "../shell/place";
import { JOB, standUpView, ViewAt } from "../kit.preview";
import { WORK_VIEWS } from "../views/registry";
import { layersChunk, meetLayer, setPlace } from "./place";
import { AT, BOOKINGS, DAYS_REPORT, DRAFT, FULL_LIST, JOB_HOURS, OUTLOOK_TARGETS, PAGE, PEOPLE, POLL, REPORT, TARGETS, WEEKLY_REPORT } from "./samples";
import { LIVE } from "./data";
import { ConfirmHost } from "../../chrome/ConfirmDialog";

/** The page's clock: Monday Dec 14 2026, 10:00 AM Central, the poll's first morning. */
export const previewClock = AT(0, 10);

type State =
  | "full" | "row-menu" | "empty" | "loading" | "agenda" | "menu"
  | "maker" | "maker-weekly" | "maker-days" | "maker-errors" | "maker-people" | "maker-draft" | "maker-open" | "question"
  | "share" | "share-qr" | "share-none" | "share-unchecked" | "share-failed" | "share-gone"
  | "report" | "report-person" | "report-cell" | "report-picked" | "report-days" | "report-weekly" | "report-loading" | "pick" | "pick-days" | "pick-weekly" | "pick-teams" | "pick-none"
  | "report-picked-days" | "report-picked-weekly" | "pick-move" | "pick-move-same" | "pick-move-days" | "pick-move-weekly" | "pick-move-none" | "pick-move-off" | "pick-move-open" | "report-picked-waiting" | "pick-move-waiting" | "report-gone"
  | "report-picked-refused" | "report-picked-move-waiting" | "report-picked-move-refused" | "pick-move-sending" | "report-gone-open"
  | "page-maker" | "page-maker-live" | "hours" | "length" | "mails" | "page" | "page-paused" | "page-draft" | "share-page" | "share-page-long" | "share-page-alike" | "share-page-90" | "personal-link"
  | "booking" | "booking-asked" | "booking-unconfirmed" | "booking-pending" | "booking-failed" | "booking-clash" | "booking-cancelled"
  | "booking-cancel" | "booking-cancel-held" | "move" | "move-taken" | "move-wait" | "move-none" | "page-maker-outlook";

let ready = false;

/** Where the pick's calendar change stands in the states that say so: a first write or a move, waiting, on its way, or refused. */
const REFUSED = "The calendar needs a new sign-in.";
const OP: Partial<Record<State, { kind: "create" | "update"; status: string; error?: string }>> = {
  "report-picked-waiting": { kind: "create", status: "queued" },
  "pick-move-waiting": { kind: "create", status: "queued" },
  "report-picked-refused": { kind: "create", status: "failed", error: REFUSED },
  "report-picked-move-waiting": { kind: "update", status: "queued" },
  "report-picked-move-refused": { kind: "update", status: "failed", error: REFUSED },
  "pick-move-sending": { kind: "create", status: "sending" },
};

/** Who a set meeting invites, as the pick saved them: the three whose address is confirmed. */
const INVITED = ["sam.ortiz@example.com", "dana.lee@example.com", "priya@example.com"];

const MAKER: Partial<Record<State, string | null>> = { maker: null, "maker-weekly": null, "maker-days": null, "maker-errors": null, "maker-people": null, "maker-draft": DRAFT._id, "maker-open": POLL._id, question: null };

export function SchedulingPreview({ state = "full" }: { state?: State }) {
  const agenda = state === "agenda" || state === "menu";
  // A report by its kind; one with its meeting set: a half hour inside Tuesday's best hour, Wednesday's first two
  // hours, a Tuesday half hour.
  const kind = state.endsWith("-days") ? DAYS_REPORT : state.endsWith("-weekly") ? WEEKLY_REPORT : REPORT;
  const setAt = kind === DAYS_REPORT ? { start: AT(2, 9), end: AT(2, 11) } : kind === WEEKLY_REPORT ? { start: AT(1, 15, 30), end: AT(1, 16) } : { start: AT(1, 11), end: AT(1, 11, 30) };
  const moving = state.startsWith("pick-move");
  const reportOf =
    moving || state.startsWith("report-picked")
      ? { ...kind, poll: { ...kind.poll, state: state === "pick-move-open" ? ("open" as const) : ("picked" as const), picked: { ...setAt, opId: "op_pick", attendees: state === "pick-move-none" ? [] : INVITED } } }
      : state === "report-gone" || state === "report-gone-open"
        ? { ...REPORT, poll: { ...POLL, state: state === "report-gone" ? ("closed" as const) : ("open" as const), picked: { ...setAt, opId: "op_pick", attendees: INVITED, goneAt: AT(0, 9) } } }
      : state === "pick-teams"
        ? { ...REPORT, poll: { ...POLL, place: { kind: "video" as const, video: "teams" as const }, target: { account: OUTLOOK_TARGETS.targets[0]!.account, route: "local" as const } } }
        : kind;
  const onReport = state.startsWith("report") || state.startsWith("pick");
  const bookingOf: Partial<Record<State, string>> = { "booking-cancel": "b_booked", "booking-cancel-held": "b_pending", move: "b_booked", "move-taken": "b_booked", "move-wait": "b_booked", "move-none": "b_booked", booking: "b_booked", "booking-asked": "b_asked", "booking-unconfirmed": "b_unconfirmed", "booking-pending": "b_pending", "booking-failed": "b_failed", "booking-clash": "b_clash", "booking-cancelled": "b_cancelled" };
  const onPage = state.startsWith("page") && state !== "page-maker" && state !== "page-maker-outlook" ? true : state.startsWith("booking") || state.startsWith("move") || state === "share-page" || state === "share-page-long" || state === "share-page-alike" || state === "share-page-90" || state === "personal-link";
  const pageDoc = state === "page-paused" ? { ...PAGE, state: "paused" as const } : state === "page-draft" ? { ...PAGE, state: "draft" as const } : state === "share-page-long" ? { ...PAGE, slug: "weekend-coaching-windows" } : state === "share-page-alike" ? { ...PAGE, types: ALIKE } : state === "share-page-90" ? { ...PAGE, types: NINETY } : PAGE;
  if (!ready) {
    ready = true;
    void layersChunk.load();
    void WORK_VIEWS.agenda.chunk.load();
    if (state === "personal-link") LIVE.personalLink = true;
    // Copy writes to a clipboard the preview's runtime does not have, and its icon swap would be read mid-way: the
    // picture is the settled Copied.
    if (state === "share-page-long") {
      Object.assign(navigator, { clipboard: { writeText: async () => {} } });
      MotionGlobalConfig.skipAnimations = true;
    }
    setPlace(JOB.id, { poll: onReport ? reportOf.poll._id : null, page: onPage && state !== "page-maker-live" ? PAGE._id : null, booking: bookingOf[state] ?? null });
    keepPlace(JOB.id, "agenda", { view: "list", day: Date.now(), on: Date.now() });
    if (state === "maker-weekly") keepPlace(JOB.id, "meet-maker", { mode: "weekly" });
    if (state === "maker-days") keepPlace(JOB.id, "meet-maker", { mode: "days" });
    const convex = standUpView(
      agenda ? "agenda" : "scheduling",
      {
        "meet:list": state === "loading" ? undefined : state === "empty" ? { polls: [], pages: [] } : FULL_LIST,
        "meet:poll": (args: Record<string, unknown>) => {
          if (state === "share-failed") throw new Error("LifeOS is not answering");
          if (state === "share-gone") return null;
          return args.id === DRAFT._id ? DRAFT : onReport ? reportOf.poll : POLL;
        },
        "meet:report": state === "report-loading" ? undefined : reportOf,
        "meet:page": pageDoc,
        "meet:bookings": state === "page-draft" ? [] : BOOKINGS,
        "meet:booking": (args: Record<string, unknown>) => BOOKINGS.find((b) => b._id === args.id) ?? null,
        "meet:hours": JOB_HOURS,
        "people:directory": PEOPLE,
        "meet:targets": state === "page-maker-outlook" ? OUTLOOK_TARGETS : TARGETS,
        "meet:slots": { minutes: 30, slots: state === "move-none" ? [] : [AT(1, 10), AT(1, 10, 30), AT(1, 11), AT(1, 14), AT(2, 9), AT(2, 9, 30), AT(3, 15)] },
        "events:range": [],
        // The meeting's calendar write as LifeOS's row says it stands: still queued in the waiting states, else written.
        "calendarOps:get": OP[state] ?? { kind: "create", status: "done" },
      },
      // A host that does not answer the origin lookup: the preview's host refuses it.
      (method) => (method === "work.meet.origin" && state !== "share-unchecked" ? { origin: state === "share-none" ? null : "https://meet.example.com" } : undefined),
    );
    // Move's refusals, as LifeOS answers them.
    if (state === "move-taken") convex.onWrite("meet:moveBooking", () => ({ ok: false, code: "taken", message: "That time is not open. Here are the next open times.", next: [AT(1, 10, 30), AT(1, 11), AT(1, 14)] }));
    if (state === "move-wait") convex.onWrite("meet:moveBooking", () => ({ ok: false, code: "wait", message: "The calendar is writing this booking now. Try again in a minute." }));
  }
  // The layer the state shows, opened once the page has painted, as his press would.
  useEffect(() => {
    const t = setTimeout(() => {
      if (state in MAKER) meetLayer.set({ workspaceId: JOB.id, kind: "maker", ...(MAKER[state] ? { poll: MAKER[state]! } : {}) });
      if (state === "share" || state === "share-qr" || state === "share-none" || state === "share-unchecked") meetLayer.set({ workspaceId: JOB.id, kind: "share", poll: POLL._id, path: `/p/${POLL.publicId!}` });
      // Share pressed on a report: the address read from the poll itself, which here refuses or is gone.
      if (state === "share-failed" || state === "share-gone") meetLayer.set({ workspaceId: JOB.id, kind: "share", poll: POLL._id });
      if (state === "page-maker" || state === "page-maker-outlook" || state === "hours" || state === "length" || state === "mails") meetLayer.set({ workspaceId: JOB.id, kind: "page-maker" });
      if (state === "page-maker-live") meetLayer.set({ workspaceId: JOB.id, kind: "page-maker", page: PAGE._id });
      if (state === "share-page" || state === "share-page-long" || state === "share-page-alike" || state === "share-page-90" || state === "personal-link") meetLayer.set({ workspaceId: JOB.id, kind: "share-page", page: PAGE._id });
    }, 60);
    return () => clearTimeout(t);
  }, [state]);
  useSteps(state === "maker-errors" ? ERRORS : state === "maker-people" ? PEOPLE_ASKED : state === "question" ? [...PEOPLE_ASKED, press("Add question")] : state === "share-qr" ? QR_SHOWN : state === "pick-none" ? NONE_INVITED : state === "pick-move-same" ? MOVE_SAME : state === "pick-move-off" ? [...MOVE, ...NONE_INVITED] : moving ? MOVE : state === "share-page-long" ? COPY_LONG : null, state);
  usePressDrawn(state === "hours" ? ["Edit"] : state === "length" ? ["Add a length"] : state === "mails" ? ["Read"] : state === "personal-link" ? ["Make…"] : state === "booking-cancel" || state === "booking-cancel-held" ? ["Cancel booking"] : state === "move" || state === "move-none" ? ["Move…"] : state === "move-taken" || state === "move-wait" ? ["Move…", "Move"] : null);
  useMenu(state === "menu");
  useClick(state === "row-menu" ? 'button[aria-label="More for Venue walk-through"]' : state === "report-person" ? '[aria-label^="Sam Ortiz,"]' : state === "report-cell" ? `[data-cell="${16 + 2}"]` : moving ? null : state.startsWith("pick") ? 'button[aria-label^="Pick "]' : null);
  const height = state.startsWith("maker") || state === "question" || state.startsWith("page-maker") || state === "hours" || state === "length" || state === "mails" ? 1700 : onReport ? 1500 : onPage ? 760 : 560;
  // The preview tool lays the open menu's own markup over the stage: no frame of copies around it.
  if (state === "menu") return <MenuPage />;
  return (
    <>
      <ViewAt view={agenda ? "agenda" : "scheduling"} height={height} />
      {state === "booking-cancel" || state === "booking-cancel-held" ? <ConfirmHost /> : null}
      {/* Pick at 400px is taller than the tool's 640px frame for a dialog drawn alone: that frame grows to hold it. */}
      {state.startsWith("pick") ? <style>{".preview-portal[data-preview-window]{min-height:800px}"}</style> : null}
    </>
  );
}

/** Agenda under its header, its New menu open as his press opens it. */
function MenuPage() {
  return <ViewAt view="agenda" height={420} />;
}

function useMenu(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => document.querySelector<HTMLElement>('[data-agenda-new="word"]')?.click(), 150);
    return () => clearTimeout(t);
  }, [on]);
}

/** Presses what `selector` finds once the report has landed, as his click would. */
function useClick(selector: string | null): void {
  useEffect(() => {
    if (!selector) return;
    const t = setTimeout(() => document.querySelector<HTMLElement>(selector)?.click(), 220);
    return () => clearTimeout(t);
  }, [selector]);
}

/**
 * One step of a state's presses: what it waits for, drawn and live (never the frame's still copy of a popup), and what
 * it does then (a click, by default).
 */
type Step = { find: () => HTMLElement | null | undefined; act?: (el: HTMLElement) => void };

/** The first live element `selector` finds. */
const drawn = (selector: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => !el.closest("[data-portal-copy]") && !(el as HTMLButtonElement).disabled);
const button = (name: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name && !b.disabled && !b.closest("[data-portal-copy]"));
const press = (name: string): Step => ({ find: () => button(name) });

/** Types `text` as his keys would, through the document's own window. */
function typeInto(field: HTMLElement, text: string): void {
  const view = field.ownerDocument.defaultView!;
  Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, "value")?.set?.call(field, text);
  field.dispatchEvent(new view.Event("input", { bubbles: true }));
}

/** Publish pressed with no title and no days: the maker's faults, each under its field. */
const ERRORS: Step[] = [
  {
    find: () => button("Publish"),
    // Each chosen day pressed off as a key would (a press with no pointer); Publish on the next step.
    act: () => {
      for (const day of document.querySelectorAll<HTMLElement>('[data-meet-maker] button[aria-pressed="true"][data-paint]')) if (!day.closest("[data-portal-copy]")) day.click();
    },
  },
  press("Publish"),
];

/** Three people asked, one of them must attend, under a title, typed in as he would. */
const PEOPLE_ASKED: Step[] = [
  { find: () => drawn("[data-meet-maker] input"), act: (el) => typeInto(el, "Spring planning call") },
  {
    find: () => drawn('[aria-label="Add people"]'),
    act: (add) => {
      for (const who of ["sam.ortiz@example.com", "dana.lee@example.com", "priya@example.com"]) {
        typeInto(add, who);
        add.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      }
    },
  },
  { find: () => drawn('[aria-label="Sam Ortiz must attend"]') },
];

/**
 * The QR toggle pressed, then its picture shown: the preview's runtime never loads an image, so the fade that waits for
 * the load would leave it at `opacity: 0` in the still.
 */
const QR_SHOWN: Step[] = [
  { find: () => drawn('[aria-label="QR code"]') },
  { find: () => drawn('img[alt^="QR code"]'), act: (img) => img.style.removeProperty("opacity") },
];

/** Three 30-minute lengths, two of them alike (Google Meet), and an hour: Share names them apart. */
const ALIKE = [
  { id: "30-min", minutes: 30, place: { kind: "video" as const, video: "meet" as const }, questions: [] },
  { id: "30-min-2", minutes: 30, place: { kind: "place" as const, text: "Room 204", drive: true }, questions: [] },
  { id: "30-min-3", minutes: 30, place: { kind: "video" as const, video: "meet" as const }, questions: [] },
  { id: "60-min", minutes: 60, place: { kind: "video" as const, video: "meet" as const }, questions: [] },
];

/** Half an hour, an hour and an hour and a half: a name wider than the name column. */
const NINETY = [30, 60, 90].map((minutes) => ({ id: `${minutes}-min`, minutes, place: { kind: "video" as const, video: "meet" as const }, questions: [] }));

/** One length's Copy pressed, so its row reads Copied beside the long slug. */
const COPY_LONG: Step[] = [{ find: () => drawn('[aria-label="Copy the address for 30 min"]') }];

/** Pick open, then every Invite check cleared, as his presses would. */
const NONE_INVITED: Step[] = [
  {
    find: () => drawn('[data-meet-pick] [data-slot="checkbox"][data-checked]'),
    act: () => {
      for (const box of document.querySelectorAll<HTMLElement>('[data-meet-pick] [data-slot="checkbox"][data-checked]')) if (!box.closest("[data-portal-copy]")) box.click();
    },
  },
];

/** Move… pressed on the first best time under the set meeting's row. */
const MOVE: Step[] = [{ find: () => drawn('button[aria-label^="Move the meeting to "]') }];

/** Then the meeting's own start chosen back from Starts: nothing would move, so the press is off and says why. */
const MOVE_SAME: Step[] = [
  ...MOVE,
  { find: () => drawn('[data-meet-pick] [role="combobox"]') },
  {
    find: () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.trim() === "11:00 AM" && !o.closest("[data-portal-copy]")),
    act: (option) => {
      option.dispatchEvent(new (window.PointerEvent ?? MouseEvent)("pointerdown", { bubbles: true, pointerType: "mouse" } as PointerEventInit));
      option.click();
    },
  },
];

/** Runs a state's steps in order, each the moment what it waits for is drawn. */
function useSteps(steps: readonly Step[] | null, key: string): void {
  useEffect(() => {
    if (!steps) return;
    let at = 0;
    const tick = setInterval(() => {
      const step = steps[at];
      const el = step?.find();
      if (!step || !el) return;
      (step.act ?? ((e: HTMLElement) => e.click()))(el);
      if (++at >= steps.length) clearInterval(tick);
    }, 10);
    return () => clearInterval(tick);
  }, [steps, key]);
}

/**
 * Presses the button named `name` the moment it is drawn, never the frame's still copy of it: the preview reads its
 * markup once two reads agree, and a sheet from a lazy chunk settles before a timed press would land.
 */
function usePressDrawn(names: readonly string[] | null): void {
  const key = names?.join("\n") ?? "";
  useEffect(() => {
    if (!key) return;
    const left = key.split("\n");
    const tick = setInterval(() => {
      const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === left[0] && !b.disabled && !b.closest("[data-portal-copy]"));
      if (!button) return;
      left.shift();
      button.click();
      if (!left.length) clearInterval(tick);
    }, 10);
    return () => clearInterval(tick);
  }, [key]);
}
