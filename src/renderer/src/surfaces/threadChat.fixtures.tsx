// bun run ui:preview src/renderer/src/surfaces/threadChat.tsx#JumpToLatest
// Scroll position and the jump's motion are covered by the thread chat DOM test.
export const JumpToLatestFixtures = [
  { name: "Jump to latest", props: { onClick: "fn" } },
  { name: "New activity below", props: { onClick: "fn", fresh: true } },
];
