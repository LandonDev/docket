// bun run ui:preview src/renderer/src/chrome/ModelPicker.preview.tsx#ModelPickerPreview
// Static capture opens the picker. Search and choosing a model are covered by DOM tests.
import { previewClick } from "../lib/previewHost.preview";

const prepare = (root: HTMLElement) => previewClick(root, 'button[aria-keyshortcuts]');
/** The menu, then its Effort select: the menu lands a turn after the press, the select's body a chunk later. */
const openEffort = async (root: HTMLElement) => {
  prepare(root);
  const effort = '[data-model-settings-rows] [aria-label="Effort"]';
  for (let i = 0; i < 40 && !root.ownerDocument.querySelector(effort); i++) await new Promise((r) => setTimeout(r, 25));
  previewClick(root.ownerDocument, effort);
  for (let i = 0; i < 40 && !root.ownerDocument.querySelector('[role="option"]'); i++) await new Promise((r) => setTimeout(r, 25));
};
export default [
  { name: "Model menu open", props: {}, prepare },
  { name: "Harness unavailable", props: { missing: true }, prepare },
  { name: "No provider account", props: { noAccount: true }, prepare },
  { name: "A new profile, no star: the current model's provider", props: { fresh: true }, prepare },
  { name: "GPT-6.3 Astra at Persistent, the last effort", props: { codex: { model: "codex:gpt-6.3-astra", effort: "persistent" } }, prepare: openEffort },
  { name: "GPT-6.2 Sol: no Persistent", props: { codex: { model: "codex:gpt-6.2-sol", effort: "ultra" } }, prepare: openEffort },
];
