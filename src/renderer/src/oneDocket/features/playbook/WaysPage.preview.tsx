import type { Fact } from "@shared/playbook/facts";
import type { PlaybookLine, PlaybookPage } from "@shared/playbook/page";
import type { HostRead } from "../../../lib/connection/hostRead";
import type { LearnedHere, Offered } from "./learnedPort";
import type { Ways } from "./useWays";
import { EVERYWHERE, type Level, type Pages } from "./ways";
import { LineDialog } from "./LineDialog";
import { WaysFrame } from "./WaysPage";

/**
 * "Your ways" at rest, for `ui:preview` (docs/agents/ui-standard.md): the list with lines in both parts, a new
 * workspace, the page past a master's share, a window that may not write, the wait and the failure. Made-up words
 * and counts; no host is asked.
 */
type Scene = "page" | "empty" | "over" | "readonly" | "loading" | "failed" | "everywhere";

const line = (id: string, text: string, extra: Partial<PlaybookLine> = {}): PlaybookLine => ({ id, text, reach: "batch", addedAt: Date.UTC(2026, 11, 12), ...extra });
const ALL: Level = { id: EVERYWHERE, title: "Everywhere", environmentId: "box", workspaceId: null, work: false };
const TRAIL: Level = { id: "code:wl_1", title: "Trail guide", environmentId: "box", workspaceId: "w1", work: false };

const EVERY: PlaybookPage = {
  lines: [
    line("l1", "UI gets a look before it is built."),
    line("l2", "Show me the run plan before anything starts."),
    line("l3", "Split the work into threads that can run at once."),
    line("l4", "Ask me nothing while I am away. Decide and note it.", { reach: "master" }),
    line("l5", "Opus alone reviews UI, 9 or more."),
    line("l6", "The master ships at the end. Don't hand it back to me."),
  ],
};
const HERE: PlaybookPage = {
  lines: [
    line("l8", "Every screen change runs the three design skills first."),
    line("l9", "Name the model on every row of a plan.", { reach: "master" }),
    line("l10", "Maps are proven on real trail data, never on samples."),
  ],
};
const LONG = (id: string): PlaybookLine => line(id, `${id.toUpperCase()}: a long way of his that takes room in a master's first request, written out in full so the page passes its share and the cut shows where it falls in the list he keeps.`);

const OFFERED: Offered[] = [
  { id: "a", text: "Start all that can start now and queue the rest.", why: "In 5 masters here", reach: "batch", workspaceId: "w1" },
  { id: "b", text: "Batches here end: land as they finish, gate, release, publish, deploy.", why: "The last 3 batches here ended this way", reach: "master", workspaceId: "w1" },
];
const FACTS: Fact[] = [
  { id: "first-landing", text: "With a look before them: 41 of 58 builds landed at their first try; with neither a plan nor a look: 22 of 61.", cases: 119, days: 60 },
  { id: "reviews", text: "142 reviewed jobs took a median 3 rounds and 18 minutes a round; the longest ran 61 rounds.", cases: 142, days: 60 },
  { id: "limits", text: "Limits stopped threads 33 times in 8 batches; 12 never ran again.", cases: 33, days: 60 },
];

const read = <T,>(value: T | undefined, error: string | null = null): HostRead<T> => ({ value, error, retry: async () => {}, set: () => {} });

function waysOf(scene: Scene): Ways {
  const pages: Pages =
    scene === "empty"
      ? { [EVERYWHERE]: EVERY, [TRAIL.id]: null }
      : scene === "over"
        ? { [EVERYWHERE]: { lines: ["a", "b", "c", "d", "e"].map(LONG) }, [TRAIL.id]: { lines: ["f", "g", "h", "i", "j", "k", "l", "m"].map(LONG) } }
        : scene === "everywhere"
          ? { [EVERYWHERE]: EVERY }
          : { [EVERYWHERE]: EVERY, [TRAIL.id]: HERE };
  const learned: LearnedHere = scene === "empty" ? { facts: [], offered: [] } : { facts: FACTS, offered: OFFERED };
  return {
    levels: scene === "everywhere" ? [ALL] : [ALL, TRAIL],
    pages: scene === "loading" ? read<Pages>(undefined) : scene === "failed" ? read<Pages>(undefined, "The host did not answer") : read(pages),
    learned: scene === "everywhere" ? null : scene === "loading" ? read<LearnedHere>(undefined) : read(learned),
    mayWrite: scene !== "readonly",
    now: () => pages,
    write: async () => {},
    add: async () => {},
    decide: async () => {},
  };
}

export function WaysPagePreview({ scene = "page" }: { scene?: Scene }) {
  return <WaysFrame ways={waysOf(scene)} computer="Box" close={() => {}} onOpenMessage={() => {}} />;
}

/** One scene an export, for a picture each (WaysPage.preview.fixtures.tsx). */
export const WaysList = WaysPagePreview;
export const WaysEmpty = WaysPagePreview;
export const WaysOver = WaysPagePreview;
export const WaysReadonly = WaysPagePreview;
export const WaysLoading = WaysPagePreview;

/** A line open in its dialog over the list, as a press on its row leaves it. */
export function WaysDialog() {
  return (
    <div data-preview-stage="" className="min-h-[640px]">
      <WaysPagePreview scene="page" />
      <LineDialog levels={[ALL, TRAIL]} pages={{ [EVERYWHERE]: EVERY, [TRAIL.id]: HERE }} editing={{ level: EVERYWHERE, line: EVERY.lines[3] }} save={async () => {}} onClose={() => {}} onOpenMessage={() => {}} />
    </div>
  );
}

/** The title line's Add…: a new line for the workspace in front. */
export function WaysNewLine() {
  return (
    <div data-preview-stage="" className="min-h-[640px]">
      <WaysPagePreview scene="empty" />
      <LineDialog levels={[ALL, TRAIL]} pages={{ [EVERYWHERE]: EVERY, [TRAIL.id]: null }} editing={{ level: TRAIL.id }} save={async () => {}} onClose={() => {}} onOpenMessage={() => {}} />
    </div>
  );
}
