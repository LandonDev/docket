/** A repo's image for the pictures: its first letter on a ground of its own. Made up, as every name in them. */
export const repoImage = (name: string, index: number) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="hsl(${(index * 67 + 20) % 360} 45% 42%)"/>` +
  `<text x="16" y="22" text-anchor="middle" font-family="system-ui" font-size="17" font-weight="600" fill="hsl(0 0% 100%)">${name[0]}</text></svg>`);

/** Opens the paused line and the finished line, as his presses would. */
const paused = (container: HTMLElement) => {
  for (const word of ["paused", "finished"])
    [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.endsWith(word))?.click();
};

export default [
  // Eleven projects across four repos: more than five live sections, so each opens on what runs alone.
  { name: "atlas", props: { scene: "atlas" } },
  // Every section open, the paused projects and the finished one listed under their lines.
  { name: "atlas-open", props: { scene: "atlas", folds: "open", finished: true }, prepare: paused },
  { name: "atlas-closed", props: { scene: "atlas", folds: "closed" } },
  { name: "harbour", props: { scene: "harbour" } },
  { name: "kitchen", props: { scene: "kitchen" } },
  // The + beside each heading: a long name with work, a folded project, one with no threads yet.
  { name: "quay", props: { scene: "quay", folds: { "radio-log": "closed" } } },
  // Nothing applied yet: by repo, as before.
  { name: "unapplied", props: { scene: "unapplied" } },
];
