/** A repo's image for the pictures: its first letter on a ground of its own. Made up, as every name in them. */
export const repoImage = (name: string, index: number) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="hsl(${(index * 67 + 20) % 360} 45% 42%)"/>` +
  `<text x="16" y="22" text-anchor="middle" font-family="system-ui" font-size="17" font-weight="600" fill="hsl(0 0% 100%)">${name[0]}</text></svg>`);

const paused = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => /paused$/.test(button.textContent ?? ""))?.click();

export default [
  // Eleven projects across four repos: more than five live sections, so each opens on what runs alone.
  { name: "atlas", props: { scene: "atlas" } },
  // Every section open, the paused projects listed and the finished one shown.
  { name: "atlas-open", props: { scene: "atlas", folds: "open", finished: true }, prepare: paused },
  { name: "atlas-closed", props: { scene: "atlas", folds: "closed" } },
  { name: "harbour", props: { scene: "harbour" } },
  { name: "kitchen", props: { scene: "kitchen" } },
  // Nothing applied yet: by repo, as before.
  { name: "unapplied", props: { scene: "unapplied" } },
];
