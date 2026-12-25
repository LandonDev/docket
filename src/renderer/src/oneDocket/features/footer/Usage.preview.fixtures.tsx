import { previewClock } from "./Usage.preview";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// A press on the line, then a wait while the view's chunk loads.
const open = async (root: HTMLElement): Promise<void> => {
  root.querySelector<HTMLButtonElement>(".one-status button")?.click();
  await wait(300);
};
// The second account's segment, reached as the keyboard reaches it.
const tip = async (root: HTMLElement): Promise<void> => {
  await open(root);
  document.querySelector<HTMLElement>("[data-part]")?.focus();
  await wait(300);
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await wait(900);
};

export default [
  { name: "Fifteen Claude accounts and two Codex", props: {} },
  { name: "One account", props: { scene: "one" } },
  { name: "Plans with no price", props: { scene: "unpriced" } },
  { name: "Every Claude account out", props: { scene: "out" } },
  { name: "Nearly out", props: { scene: "low" } },
  { name: "Four providers", props: { scene: "four" } },
  { name: "The view open", props: { height: 560 }, prepare: open },
  { name: "The view, a segment's tip", props: { height: 560 }, prepare: tip },
  { name: "The view, plans with no price", props: { scene: "unpriced", height: 560 }, prepare: open },
  { name: "The view, every Claude account out", props: { scene: "out", height: 560 }, prepare: open },
].map(fixture => ({ ...fixture, now: previewClock }));
