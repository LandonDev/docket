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
];
