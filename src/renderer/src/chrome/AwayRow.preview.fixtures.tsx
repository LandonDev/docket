// Fixtures for `bun run ui:preview src/renderer/src/chrome/AwayRow.preview.tsx#AwayFootPreview`:
// the foot with a workspace in front, in each of Away's states.
const at = Date.UTC(2026, 10, 5, 14, 14);
export default [
  { name: "Off: muted like the foot's other rows", props: {} },
  { name: "This workspace: the track on", props: { here: true, at } },
  { name: "Another workspace: the moon and the label say so, this one's track stays off", props: { any: true } },
  { name: "Every workspace: the label says everywhere", props: { here: true, all: true, at } },
  { name: "Held: the workspace's key is not known yet", props: { held: true } },
];
