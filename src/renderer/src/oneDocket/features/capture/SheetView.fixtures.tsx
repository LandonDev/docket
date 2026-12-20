import type { ProposedTarget } from "@shared/aimTarget";
import type { ListRow, SheetViewProps } from "./SheetView";

/** The marks sheet's states for `bun run ui:preview src/renderer/src/oneDocket/features/capture/SheetView.tsx#SheetView`. */
const tide: ProposedTarget = { kind: "thread", environmentId: "box", sessionId: "tide", title: "Tide chart", type: "implementation", why: "open" };
const master: ProposedTarget = { kind: "thread", environmentId: "box", sessionId: "master", title: "Harbor master", type: "chat", why: "master" };
const ferries: ProposedTarget = { kind: "thread", environmentId: "box", sessionId: "ferries", title: "Ferry timetable page", type: "implementation", why: "recent" };
const late: ProposedTarget = { kind: "thread", environmentId: "box", sessionId: "late", title: "How the ferries run late", type: "research", why: "recent" };
const newThread: ProposedTarget = { kind: "new-thread", environmentId: "box", workspaceId: "harbor", workspace: "Harbor", projectId: "p1" };
const newChat: ProposedTarget = { kind: "new-chat" };
const rows = (targets: ProposedTarget[]): ListRow[] => targets.map((target, i) => ({ target, id: `row-${i}` }));

type Data = Omit<SheetViewProps, "onNote" | "onSend" | "onCancel" | "onList" | "onQuery" | "onSearchKey" | "onActive" | "onPick" | "search">;

const base: Data = {
  phase: "aiming",
  marks: [{ n: 1, what: 'button "Book a mooring"' }],
  notes: {},
  target: tide,
  listOpen: false,
  rows: [],
  query: "",
  active: 0,
};

const five: Data = {
  ...base,
  marks: [
    { n: 1, what: 'button "Book a mooring"' },
    { n: 2, what: "row 3 of the sailings" },
    { n: 3, what: 'heading "Ferries from Port Ellis"' },
    { n: 4, what: 'link "Moorings"' },
    { n: 5, what: "area 240 × 96 at 1136, 318 · picture only" },
  ],
  notes: {
    1: "Make this the one filled button on the page.",
    2: "Cancelled sailings sink to the bottom.",
    3: "Too close to the bar above. Give it 24px.",
    4: "This goes nowhere yet.",
    5: "Empty on a wide window. Put tomorrow's tide here.",
  },
  target: ferries,
};

export const fixtures = [
  { name: "One mark, no words yet", props: { ...base, search: { current: null } } },
  { name: "One quick note", props: { ...base, notes: { 1: "Label this bar with its time and height." }, search: { current: null } } },
  { name: "Five marks on one screen", props: { ...five, search: { current: null } } },
  { name: "A long note and a long name", props: { ...base, marks: [{ n: 1, what: 'paragraph "From January 4 the 4:45 PM sailing to Tern Island will not run on weekdays"' }], notes: { 1: "Does this break our Tern Island row? The harbour board says the 2:20 PM boat will wait ten minutes for the school bus, so the late column may need a second line." }, target: { ...late, title: "How the ferries run late on weekdays in winter" }, search: { current: null } } },
  { name: "A game gives no names", props: { ...base, marks: [{ n: 1, what: "area 124 × 92 at 880, 214 · picture only" }], target: { ...tide, title: "Minimap and scoring" }, search: { current: null } } },
  { name: "A password field", props: { ...base, marks: [{ n: 1, what: "a password field" }], notes: { 1: "The dots clip at the right edge." }, search: { current: null } } },
  { name: "A whole window", props: { ...base, marks: [], window: { app: "TextEdit", title: "Winter timetable" }, windowNote: "", search: { current: null } } },
  { name: "Nothing to send it to: a new chat", props: { ...base, target: newChat, search: { current: null } } },
  { name: "Where it can go, not yet answered", props: { ...base, target: null, search: { current: null } } },
  { name: "The list", props: { ...base, notes: { 1: "Show me the numbers behind this." }, target: late, listOpen: true, rows: rows([{ ...late, why: "made" }, master, ferries, tide, newThread, newChat]).map((r, i) => (i === 3 ? { ...r, target: { ...r.target, why: "recent" as const } } : r)), leads: 2, search: { current: null } } },
  { name: "The list, searching", props: { ...base, target: tide, listOpen: true, query: "ferr", rows: rows([{ ...ferries, why: undefined }, { ...late, why: undefined }]), search: { current: null } } },
  { name: "The list, nothing found", props: { ...base, target: tide, listOpen: true, query: "zzz", rows: [], search: { current: null } } },
  { name: "The send did not go", props: { ...base, phase: "failed", notes: { 1: "Label this bar with its time and height." }, error: "Not sent. The box did not answer.", search: { current: null } } },
  { name: "Screen Recording is off", props: { ...base, phase: "refused", marks: [], refused: "screen-recording", onPane: "fn", search: { current: null } } },
  { name: "Accessibility is off", props: { ...base, phase: "refused", marks: [], refused: "accessibility", onPane: "fn", search: { current: null } } },
];
