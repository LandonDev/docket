import type { OutboxItem } from "@shared/contract-work-outbox";
import { publishEffect } from "@shared/work/meet";
import { setWorkOn } from "../../lib/workSwitch";
import { ACT_VIEWS } from "../acts/registry";
import { ItemInPlace } from "../outbox/HeldDetail";
import { rowWords } from "../outbox/parts";

/**
 * The held `meet.publish` as the Outbox opens it in place, for `bun run ui:preview
 * src/renderer/src/work/meet/MeetAct.preview.tsx#MeetActPreview --props '{"state":"page"}'`: an agent's booking page
 * (`page`) or poll (`poll`) waiting for his Publish, its words as the host writes them (work/meet/words.ts on the
 * host). Made-up people at example.com. Rendered by nothing in the app.
 */

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

const PAGE_WORDS = [
  "Note: Meet the esports staff and ask about the spring season.",
  "Length: 30 min, a Google Meet link made with the meeting.",
  "  1. What would you like to talk about? (Long answer, optional)",
  "Length: 1 h 30 min, in person at Room 204, Esports Center.",
  "Rules: 15 min free before and after, at least 4 hours ahead, up to 30 days ahead, at most 4 a day, Central Time.",
  "Before they book: name, email required, address confirmed.",
  "  1. Which team are you with? (Short answer, required)",
  "Calendar: esports@example.com",
  "Booking: guests book right away. Docket sends the booking to your calendar.",
  "Changes: they may move or cancel until 12 hours before.",
  "Mail: a confirmation code. Your calendar sends invites, updates and cancellations.",
  "Address: meet.example.com/b/intro-call",
];
const POLL_WORDS = [
  "When: Dec 14 to 16, 9:00 AM to 5:00 PM, 30 min slots, Central Time.",
  "Meeting: 30 min, a Google Meet link made with the meeting.",
  "Calendar: esports@example.com",
  "Asked: Dana Lee (dana.lee@example.com, must attend), Sam Ortiz (sam.ortiz@example.com); only they may answer.",
  "Before they answer: name, email required, address confirmed.",
  "  1. Which team are you with? (Short answer, required)",
  "Offers: only times you are free; people see each other's names, never addresses.",
  "Closes: Fri, Dec 18, 5:00 PM; answers kept 30 days after.",
  "Once public: it takes answers and mails only a confirmation code. You pick the time after people answer.",
  "Address: meet.example.com/p/Xq3vT9bLmA2kR7sQ",
];

const item = (kind: "page" | "poll"): OutboxItem => ({
  ref: { at: "host", id: `h_${kind}` },
  kind: "meet.publish",
  workspaceId: "ws",
  sessionId: "t1",
  sector: "purdue",
  summary: kind === "page" ? "Publish the booking page Intro call" : "Publish the poll Captains check-in",
  verb: "Publish",
  account: null,
  state: "held",
  payload: { kind, id: `${kind}_1`, sector: "purdue", rev: 2, title: kind === "page" ? "Intro call" : "Captains check-in", content: kind === "page" ? PAGE_WORDS : POLL_WORDS },
  // The sentence the Outbox draws above the words, as the host's kind says it.
  effect: publishEffect(kind),
  createdAt: at(6, 9, 40),
  decidedBy: null,
  decidedAt: null,
  n: 31,
  why: "pillar",
  grantId: null,
  error: null,
  result: null,
  routineRunId: null,
  updatedAt: at(6, 9, 40),
});

await ACT_VIEWS["meet.publish"].chunk?.load();
let ready = false;

export function MeetActPreview({ state = "page" }: { state?: "page" | "poll" }) {
  if (!ready) {
    ready = true;
    setWorkOn("local", true);
  }
  const held = item(state);
  return (
    <section className="flex w-full max-w-[560px] flex-col gap-1">
      <h2 className="text-sm font-medium">{rowWords(held).act}</h2>
      <ItemInPlace item={{ ...held, environmentId: "local" }} host="The box" />
    </section>
  );
}
