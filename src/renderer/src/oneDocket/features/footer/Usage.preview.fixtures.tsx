// bun run ui:preview src/renderer/src/oneDocket/features/footer/Usage.preview.tsx#UsagePreview
import { previewClock } from "./Usage.preview";

// A press on the line, then a wait while the view's chunk loads.
const open = async (root: HTMLElement): Promise<void> => {
  root.querySelector<HTMLButtonElement>(".one-status button")?.click();
  await new Promise(resolve => setTimeout(resolve, 300));
};

export default [
  { name: "His accounts: Fable and Opus at work", props: {} },
  { name: "His accounts, the Usage view open", props: {}, prepare: open },
  { name: "No account has Fable room", props: { spent: true } },
].map(fixture => ({ ...fixture, now: previewClock }));
