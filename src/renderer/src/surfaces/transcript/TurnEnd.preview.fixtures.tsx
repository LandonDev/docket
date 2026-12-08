// bun run ui:preview src/renderer/src/surfaces/transcript/TurnEnd.preview.tsx#PendingTurnEnd
// This capture waits for the closing words. Transition timing is covered by the DOM test.
import { waitForPreview } from "../../lib/previewHost.preview";

/** #GateLine: the line at rest, then its age hovered: "Since 3:40 PM" on the reader's clock. */
export const GateLineFixtures = [
  {
    name: "A master watching its gate: the line and its age",
    props: {},
    prepare: async (root: HTMLElement) => void (await waitForPreview(() => root.querySelector('[data-slot="line-age"]'))),
  },
  {
    name: "Its age hovered: the start on his clock",
    props: { hovered: true },
    prepare: async () => void (await waitForPreview(() => (document.body.textContent?.includes("Since ") ? true : null))),
  },
];

export default [{
  name: "Worked, waiting for the time",
  props: {},
  prepare: async (root: HTMLElement) => {
    await waitForPreview(() => root.textContent?.includes("Worked") ? true : null);
  },
}];
