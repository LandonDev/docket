// A preview page for `bun run ui:preview src/renderer/src/work/meet/Scheduling.preview.tsx#SchedulingPreview --props '{"state":"full"}'`:
// meeting pickers' screens in their frame, over a LifeOS that answers from made-up polls and people at example.com.
// States: `full` (Scheduling with polls and booking pages), `empty`, `loading`, `agenda` (Agenda's header with the
// Scheduling press wearing the wait mark), `menu` (Agenda's New menu open), `maker` (a new poll), `maker-weekly`,
// `maker-days`, `maker-errors` (Publish pressed on an empty title and no days), `maker-people` (people asked and a
// question), `maker-draft` (a draft to finish), `maker-open` (an open poll: its shape fixed), `question` (the gate's
// Add question dialog over the maker), `share` (after Publish), `share-qr`, `share-none` (no public origin on any
// host), `report` (a poll's report: best times, the people asked, the grid), `report-person` (a person pressed),
// `report-cell` (a time pressed), `report-picked`, `report-days`, `report-weekly`, `report-loading`, `pick`, `pick-days`
// and `pick-weekly` (the Pick dialog of each kind). Rendered by nothing in the app.
import { useEffect } from "react";
import { keepPlace } from "../shell/place";
import { JOB, OverFrame, standUpView, usePressNamed, ViewAt } from "../kit.preview";
import { WORK_VIEWS } from "../views/registry";
import { layersChunk, meetLayer, setPlace } from "./place";
import { AT, DAYS_REPORT, DRAFT, FULL_LIST, PEOPLE, POLL, REPORT, SOURCES, WEEKLY_REPORT } from "./samples";

/** The page's clock: Monday Dec 14 2026, 10:00 AM Central, the poll's first morning. */
export const previewClock = AT(0, 10);

type State =
  | "full" | "empty" | "loading" | "agenda" | "menu"
  | "maker" | "maker-weekly" | "maker-days" | "maker-errors" | "maker-people" | "maker-draft" | "maker-open" | "question"
  | "share" | "share-qr" | "share-none"
  | "report" | "report-person" | "report-cell" | "report-picked" | "report-days" | "report-weekly" | "report-loading" | "pick" | "pick-days" | "pick-weekly";

let ready = false;

const MAKER: Partial<Record<State, string | null>> = { maker: null, "maker-weekly": null, "maker-days": null, "maker-errors": null, "maker-people": null, "maker-draft": DRAFT._id, "maker-open": POLL._id, question: null };

export function SchedulingPreview({ state = "full" }: { state?: State }) {
  const agenda = state === "agenda" || state === "menu";
  const reportOf = state === "report-days" || state === "pick-days" ? DAYS_REPORT : state === "report-weekly" || state === "pick-weekly" ? WEEKLY_REPORT : state === "report-picked" ? { ...REPORT, poll: { ...POLL, state: "picked" as const, picked: { start: AT(1, 11), end: AT(1, 11, 30) } } } : REPORT;
  const onReport = state.startsWith("report") || state.startsWith("pick");
  if (!ready) {
    ready = true;
    void layersChunk.load();
    void WORK_VIEWS.agenda.chunk.load();
    setPlace(JOB.id, { poll: onReport ? reportOf.poll._id : null });
    keepPlace(JOB.id, "agenda", { view: "list", day: Date.now(), on: Date.now() });
    if (state === "maker-weekly") keepPlace(JOB.id, "meet-maker", { mode: "weekly" });
    if (state === "maker-days") keepPlace(JOB.id, "meet-maker", { mode: "days" });
    standUpView(
      agenda ? "agenda" : "scheduling",
      {
        "meet:list": state === "loading" ? undefined : state === "empty" ? { polls: [], pages: [] } : FULL_LIST,
        "meet:poll": (args: Record<string, unknown>) => (args.id === DRAFT._id ? DRAFT : onReport ? reportOf.poll : POLL),
        "meet:report": state === "report-loading" ? undefined : reportOf,
        "people:directory": PEOPLE,
        "sources:list": SOURCES,
        "events:range": [],
      },
      (method) => (method === "work.meet.origin" ? { origin: state === "share-none" ? null : "https://meet.example.com" } : undefined),
    );
  }
  // The layer the state shows, opened once the page has painted, as his press would.
  useEffect(() => {
    const t = setTimeout(() => {
      if (state in MAKER) meetLayer.set({ workspaceId: JOB.id, kind: "maker", ...(MAKER[state] ? { poll: MAKER[state]! } : {}) });
      if (state === "share" || state === "share-qr" || state === "share-none") meetLayer.set({ workspaceId: JOB.id, kind: "share", poll: POLL._id, path: `/p/${POLL.publicId!}` });
    }, 60);
    return () => clearTimeout(t);
  }, [state]);
  usePressNamed(state === "maker-errors" ? "Publish" : state === "question" ? "Add question" : null, 240);
  useQr(state === "share-qr");
  usePeople(state === "maker-people" || state === "question");
  useMenu(state === "menu");
  useClick(state === "report-person" ? '[aria-label^="Sam Ortiz,"]' : state === "report-cell" ? `[data-cell="${16 + 2}"]` : state.startsWith("pick") ? 'button[aria-label^="Pick "]' : null);
  const height = state.startsWith("maker") || state === "question" ? 1500 : onReport ? 720 : 560;
  if (state === "menu") return <OverFrame height={420} maxWidth={864} place={{ top: 44, right: 16 }}><MenuPage /></OverFrame>;
  return <ViewAt view={agenda ? "agenda" : "scheduling"} height={height} />;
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

function useQr(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => document.querySelector<HTMLElement>('[aria-label="QR code"]')?.click(), 220);
    return () => clearTimeout(t);
  }, [on]);
}

/** Two people asked, one of them must attend, and a question of his, typed in as he would. */
function usePeople(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => {
      const title = document.querySelector<HTMLInputElement>("[data-meet-maker] input");
      const typeInto = (field: HTMLInputElement | null, text: string) => {
        if (!field) return;
        const view = field.ownerDocument.defaultView!;
        Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, "value")?.set?.call(field, text);
        field.dispatchEvent(new view.Event("input", { bubbles: true }));
      };
      typeInto(title, "Spring planning call");
      const add = document.querySelector<HTMLInputElement>('[aria-label="Add people"]');
      for (const who of ["sam.ortiz@example.com", "dana.lee@example.com", "priya@example.com"]) {
        typeInto(add, who);
        add?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      }
      document.querySelector<HTMLElement>('[aria-label="Sam Ortiz must attend"]')?.click();
    }, 200);
    return () => clearTimeout(t);
  }, [on]);
}
