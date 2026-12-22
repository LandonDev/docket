/** Wait for the list's answer: the workspace's own switches are drawn with it. */
const answered = async (root: HTMLElement) => {
  for (let i = 0; i < 80 && !root.ownerDocument.querySelector("[data-setting='job.servers'] [role='switch']"); i++) await new Promise(r => setTimeout(r, 25));
};

export default [
  { name: "His own servers and the add-ons, each on unless he switched it off", props: { scene: "open" }, prepare: answered },
  { name: "Sends from his own servers held", props: { scene: "hold" }, prepare: answered },
  { name: "The workspace fenced", props: { scene: "fenced" }, prepare: answered },
  { name: "No server yet", props: { scene: "none" }, prepare: answered },
];
