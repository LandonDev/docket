export default [
  ...["loading", "empty", "project", "chats", "offline", "mixed"].map(scene => ({ name: scene, props: { scene } })),
  { name: "states", props: { scene: "states", selected: "Sort the photo credits" } },
  { name: "states-finished", props: { scene: "states", selected: "Sort the photo credits", finished: true } },
  { name: "projects", props: { scene: "projects", selected: "Find the ferry timetable", finished: true } },
  {
    name: "projects-open",
    props: { scene: "projects", selected: "Find the ferry timetable", finished: true },
    // The master's threads shown: the one that runs in the other repo keeps that repo's mark and name.
    prepare: (container: HTMLElement) =>
      container.querySelector<HTMLButtonElement>('[aria-label="Threads in Publish the guide"]')?.click(),
  },
  { name: "job", props: { scene: "job", selected: "Find the ferry timetable", finished: true } },
  { name: "many", props: { scene: "many", selected: "Sort the photo credits", finished: true } },
  // A tab of eleven places: by default each shows what is at work alone, under the group of what needs him.
  { name: "eleven", props: { scene: "eleven", finished: true } },
  { name: "eleven-open", props: { scene: "eleven", finished: true, folds: "open" } },
  { name: "eleven-closed", props: { scene: "eleven", finished: true, folds: "closed" } },
  { name: "eleven-moved", props: { scene: "eleven", finished: true, order: ["code:preview-box:shop", "code:preview-box:ferry"] } },
  {
    name: "batch",
    props: { scene: "batch" },
    // The master's fold lists the three at work under one Finished row.
    prepare: (container: HTMLElement) =>
      container.querySelector<HTMLButtonElement>('[aria-label="Threads in Proof every chapter"]')?.click(),
  },
  {
    name: "batch-finished",
    props: { scene: "batch" },
    prepare: (container: HTMLElement) => {
      container.querySelector<HTMLButtonElement>('[aria-label="Threads in Proof every chapter"]')?.click();
      container.querySelector<HTMLButtonElement>('[aria-label="Finished threads in Proof every chapter"]')?.click();
    },
  },
  { name: "masters", props: { scene: "masters" } },
];
