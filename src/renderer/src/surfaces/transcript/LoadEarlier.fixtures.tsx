// The transcript's Load earlier for `bun run ui:preview src/renderer/src/surfaces/transcript/LoadEarlier.tsx#LoadEarlierButton`:
// at rest, and after a read that did not answer (pressed once through the real button).
const props = { variant: "secondary", size: "sm", label: "Load earlier messages", busyLabel: "Loading…" };

const press = async (container: HTMLElement): Promise<void> => {
  const button = container.querySelector<HTMLButtonElement>("button");
  if (!button) throw new Error("Missing preview control: Load earlier messages");
  button.click();
  await new Promise((r) => setTimeout(r, 50));
};

export default [
  { name: "At rest", props: { ...props, onLoad: "fn" } },
  { name: "A read that did not answer: one red line with Retry", props: { ...props, onLoad: () => Promise.reject(new Error("the box is away")) }, prepare: press },
];
