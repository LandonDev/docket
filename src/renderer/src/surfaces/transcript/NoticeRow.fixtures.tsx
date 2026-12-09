// A landing's rows for `bun run ui:preview src/renderer/src/surfaces/transcript/NoticeRow.tsx#NoticeRow`, in the
// host's own words: its detail is a capitalised sentence, a refusal's keeps its full stop (mergeReview.ts).
import type { Block } from "../../lib/session";

type Landing = NonNullable<NonNullable<Block["notice"]>["landing"]>;
const landing = (outcome: Landing["outcome"], detail: string): { block: Block } => ({
  block: { id: `notice:${outcome}`, role: "system", text: "", notice: { kind: "landing", landing: { branch: "fix-rail", target: "master", outcome, detail } } } as Block,
});

export const NoticeRowFixtures = [
  { name: "Landing cancelled by a Stop mid-review", props: landing("cancelled", "The turn that waited on it ended while it was in review by GPT-6.1 Sol") },
  { name: "Landing refused", props: landing("refused", "Master moved while the gate ran, so the commit it checked is not the one that would land.") },
  { name: "Merged but not pushed", props: landing("unpushed", "The push to origin was refused.") },
  { name: "Not known whether it merged", props: landing("unknown", "Git failed and master could not be read afterwards.") },
  {
    name: "An older row with no payload",
    props: { block: { id: "notice:old", role: "system", text: "Landing cancelled: fix-rail into master", notice: { kind: "landing" } } as Block },
  },
];
