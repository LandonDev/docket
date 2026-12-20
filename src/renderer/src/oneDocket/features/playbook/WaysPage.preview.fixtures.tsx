/** One export a scene, so `ui:preview --shot` writes one picture each. */
export const fixturesByExport = {
  WaysPagePreview: ["page", "empty", "over", "readonly", "loading", "failed", "everywhere"].map((scene) => ({ name: scene, props: { scene } })),
  WaysList: [{ name: "list", props: { scene: "page" } }],
  WaysEmpty: [{ name: "empty", props: { scene: "empty" } }],
  WaysOver: [{ name: "over", props: { scene: "over" } }],
  WaysReadonly: [{ name: "readonly", props: { scene: "readonly" } }],
  WaysLoading: [{ name: "loading", props: { scene: "loading" } }],
  WaysDialog: [{ name: "dialog", props: {} }],
  WaysNewLine: [{ name: "new line", props: {} }],
};
