export default [
  { name: "running", props: {} },
  {
    name: "needs-you",
    props: {},
    prepare: (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>("[role=tab]")].find((tab) => tab.textContent?.startsWith("Needs you"))?.click(),
  },
];
