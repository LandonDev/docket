// Fixtures for `bun run ui:preview src/hosted/guest/GuestApp.preview.tsx#GuestPagePreview --width 864`.
const wait = async (until: () => boolean): Promise<void> => {
  for (let i = 0; i < 80 && !until(); i++) await new Promise((done) => setTimeout(done, 50));
};
const text = (root: HTMLElement, words: string): boolean => (root.textContent ?? "").includes(words);

/** Types into a field as a person would, so React hears it. */
const type = (el: HTMLInputElement | null | undefined, value: string): void => {
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const press = (root: HTMLElement, words: string): void => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === words)?.click();
/** The gate's first screen, filled and sent: the code step, or what the ask answered. */
const ask = async (root: HTMLElement): Promise<void> => {
  await wait(() => !!root.querySelector("input[type=email]"));
  type(root.querySelector<HTMLInputElement>("input[autocomplete=name]"), "Dana Lee");
  type(root.querySelector<HTMLInputElement>("input[type=email]"), "dana@purdue.edu");
  await new Promise((done) => setTimeout(done, 50));
  press(root, "Continue");
};
const code = async (root: HTMLElement, digits: string, until: () => boolean): Promise<void> => {
  await ask(root);
  await wait(() => !!root.querySelector("input[autocomplete=one-time-code]"));
  type(root.querySelector<HTMLInputElement>("input[autocomplete=one-time-code]"), digits);
  await wait(until);
};

export default [
  { name: "A project's link: the line and its screens", props: { moment: "project" }, prepare: (root: HTMLElement) => wait(() => text(root, "Book the ballroom")) },
  {
    name: "A project's document that did not open",
    props: { moment: "child-failed" },
    prepare: async (root: HTMLElement) => {
      await wait(() => text(root, "Run of show"));
      const row = [...root.querySelectorAll<HTMLElement>("button, [role=button], a")].find((el) => el.textContent?.includes("Run of show"));
      row?.click();
      await wait(() => text(root, "Couldn't open this document"));
    },
  },
  { name: "An Edit link's document, waiting for its socket", props: { moment: "doc" }, prepare: (root: HTMLElement) => wait(() => !root.querySelector("main [aria-busy=true]")) },
  { name: "An Edit link's sheet, waiting for its socket", props: { moment: "sheet" }, prepare: (root: HTMLElement) => wait(() => !root.querySelector("main [aria-busy=true]")) },
  {
    name: "A download the host refused",
    props: { moment: "download-failed" },
    prepare: async (root: HTMLElement) => {
      await wait(() => !!root.querySelector("[data-guest-download]"));
      root.querySelector<HTMLElement>("[data-guest-download]")?.click();
      await wait(() => !!document.querySelector("[data-download-format=pdf]"));
      document.querySelector<HTMLElement>("[data-download-format=pdf]")?.click();
      await wait(() => !!root.querySelector("[data-download-failed]"));
    },
  },
  { name: "The gate: a domain rule", props: { moment: "gate" }, prepare: (root: HTMLElement) => wait(() => text(root, "shared this with certain people")) },
  { name: "The gate: named people", props: { moment: "gate-named" }, prepare: (root: HTMLElement) => wait(() => text(root, "shared this with certain people")) },
  { name: "The gate: Google and Microsoft turned on", props: { moment: "gate-signin" }, prepare: (root: HTMLElement) => wait(() => text(root, "Continue with Google")) },
  { name: "The gate: sign-in alone, where no code can be sent", props: { moment: "gate-signin-only" }, prepare: (root: HTMLElement) => wait(() => text(root, "Continue with Google")) },
  { name: "The gate: back from an account that does not prove its address", props: { moment: "gate-signin-refused" }, prepare: (root: HTMLElement) => wait(() => text(root, "Use a code instead")) },
  { name: "The gate: back from an account whose name is in use", props: { moment: "gate-signin-name" }, prepare: (root: HTMLElement) => wait(() => text(root, "in use here")) },
  { name: "The gate: no code can be sent on this link", props: { moment: "gate-no-code" }, prepare: (root: HTMLElement) => wait(() => text(root, "We can’t send a code")) },
  { name: "The gate: the fields left empty", props: { moment: "gate" }, prepare: async (root: HTMLElement) => (await wait(() => !!root.querySelector("input[type=email]")), press(root, "Continue"), wait(() => text(root, "Enter your email."))) },
  { name: "The gate: no code can be mailed now", props: { moment: "gate-unavailable" }, prepare: async (root: HTMLElement) => (await ask(root), wait(() => text(root, "We can’t send a code"))) },
  { name: "The gate: the code step", props: { moment: "gate-code" }, prepare: async (root: HTMLElement) => (await ask(root), wait(() => !!root.querySelector("input[autocomplete=one-time-code]"))) },
  { name: "The gate: the code step under named people", props: { moment: "gate-named" }, prepare: async (root: HTMLElement) => (await ask(root), wait(() => !!root.querySelector("input[autocomplete=one-time-code]"))) },
  { name: "The gate: a wrong code", props: { moment: "gate-wrong" }, prepare: (root: HTMLElement) => code(root, "111111", () => text(root, "not right")) },
  { name: "The gate: too many wrong codes", props: { moment: "gate-locked" }, prepare: (root: HTMLElement) => code(root, "111111", () => text(root, "Too many wrong codes")) },
  { name: "The gate: the mail could not be sent", props: { moment: "gate-mail-failed" }, prepare: async (root: HTMLElement) => (await ask(root), wait(() => text(root, "could not be sent"))) },
  { name: "The gate: the name is in use", props: { moment: "gate-name" }, prepare: (root: HTMLElement) => code(root, "418203", () => text(root, "in use here")) },
  { name: "A person he removed", props: { moment: "gate-removed" }, prepare: (root: HTMLElement) => code(root, "418203", () => text(root, "no longer have access")) },
  { name: "A link that is full", props: { moment: "gate-full" }, prepare: (root: HTMLElement) => code(root, "418203", () => text(root, "This link is full")) },
];
