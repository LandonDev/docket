// Fixtures for `bun run ui:preview src/renderer/src/chrome/AwayRow.preview.tsx#AwayFootPreview`:
// the foot in each of Away's three states.
const at = Date.UTC(2026, 10, 5, 14, 14);
export default [
  { name: "Off: muted like the foot's other rows", props: {} },
  { name: "All workspaces away: the track on", props: { all: true, at } },
  { name: "Some away: the moon and the label say so, the track stays off", props: { some: true } },
];
