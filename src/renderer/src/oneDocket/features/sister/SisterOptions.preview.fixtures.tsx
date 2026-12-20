// bun run ui:preview src/renderer/src/oneDocket/features/sister/SisterOptions.preview.tsx#SisterFieldPreview --fresh --shot
import { previewClick } from "../../../lib/previewHost.preview";

/** The picker, opened by its own button in her row; the menu lands a turn after the press. */
const prepare = async (root: HTMLElement) => {
  previewClick(root, "[data-composer-bar] button[aria-keyshortcuts]");
  for (let i = 0; i < 40 && !root.ownerDocument.querySelector("[data-model-picker]"); i++) await new Promise((r) => setTimeout(r, 25));
};
export default [
  { name: "Following the master, narrow", props: { narrow: true }, prepare },
  { name: "Following the master, wide", props: {}, prepare },
  { name: "Fable 5.2 at Max, 1M and Fast, narrow", props: { pick: "fable", narrow: true }, prepare },
  { name: "Fable 5.2 at Max, 1M and Fast, wide", props: { pick: "fable" }, prepare },
  { name: "Closed, narrow", props: { narrow: true } },
];
