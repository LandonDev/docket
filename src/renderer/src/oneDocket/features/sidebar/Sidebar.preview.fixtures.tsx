export default [
  ...["loading", "empty", "project", "chats", "offline", "mixed"].map(scene => ({ name: scene, props: { scene } })),
  { name: "states", props: { scene: "states", selected: "Sort the photo credits" } },
  { name: "states-finished", props: { scene: "states", selected: "Sort the photo credits", finished: true } },
  { name: "projects", props: { scene: "projects", selected: "Find the ferry timetable", finished: true } },
];
