import type { BesideState } from "./Beside.preview";

/** One fixture a state of the two pickers (docs/DESIGN.md "Open beside chat"). */
const fixtures: { name: string; props: { state: BesideState } }[] = [
  { name: "Nothing typed: this chat's items, Recent, this computer", props: { state: "empty" } },
  { name: "His words: files, forms, this computer", props: { state: "typed" } },
  { name: "Open beside a chat…: the job's chats", props: { state: "chats" } },
];
export default fixtures;
