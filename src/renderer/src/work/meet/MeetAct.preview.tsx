import type { OutboxItem } from "@shared/contract-work-outbox";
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
  "Booking page: Intro call",
  "Note: Meet the esports staff and ask about the spring season.",
  "Lengths: 30 minutes, a Google Meet link made with the meeting (1 question); 60 minutes, in person at Room 204, Esports Center",
  "Rules: 15 minutes free before and 15 after, at least 4 hours ahead, up to 30 days ahead, at most 4 a day (America/Chicago)",
  "Before they answer: name, email required, confirmed by a code mailed to it.",
  "  1. Which team are you with? (short, required)",
  "A person who picks a time is booked at once: the meeting is made on his calendar with no further press.",
  "They may move or cancel until 12 hours before.",
  "Mail it sends by itself: a confirmation code. Booked, moved and cancelled notices are the calendar's own invitations.",
  "Its address will be https://meet.example.com/b/intro-call",
];
const POLL_WORDS = [
  "Poll: Captains check-in",
  "When: Mon, Dec 14, Tue, Dec 15, Wed, Dec 16; 9:00 AM to 5:00 PM, in 30-minute slots (America/Chicago)",
  "The meeting: 30 minutes, a Google Meet link made with the meeting",
  "Asked: Dana Lee <dana.lee@example.com> (must attend), Sam Ortiz <sam.ortiz@example.com>; only they may answer",
  "Before they answer: name, email required, confirmed by a code mailed to it.",
  "Offers only times he is free. People see each other's names, never addresses.",
  "Closes Fri, Dec 18, 5:00 PM. Answers are kept 30 days after it closes.",
  "Once published it takes answers by itself and mails only a confirmation code. It makes no meeting: picking the time is his press.",
  "Its address will be https://meet.example.com/p/Xq3vT9bLmA2kR7sQ",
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
      <h3 className="text-sm font-medium">{rowWords(held).act}</h3>
      <ItemInPlace item={{ ...held, environmentId: "local" }} host="The box" />
    </section>
  );
}
