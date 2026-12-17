const dialogs = ["job", "code"].flatMap((side) =>
  ["loading", "list", "offline", "failed", "confirm", "empty", "longTitle", "error"].map((scene) => ({
    name: (side === "job" ? "Add code" : "Add to a project") + " / " + scene,
    props: { side, scene },
    prepare: () => {
      if (scene === "error") document.querySelector<HTMLButtonElement>("[data-dialog-confirm]")?.click();
    },
  })),
);

export default [
  ...dialogs,
  ...["sectionLoading", "linked", "readonly", "longRow", "remove", "removeError", "partial", "menu", "toast"].map((scene) => ({
    name: "Code / " + scene,
    props: { scene },
    prepare: async (container: HTMLElement) => {
      if (scene === "menu") container.querySelector("button")?.click();
      if (scene === "remove" || scene === "removeError" || scene === "partial") {
        container.querySelector<HTMLButtonElement>('[aria-label="Remove Site"]')?.click();
        if (scene === "removeError" || scene === "partial") {
          await new Promise((done) => setTimeout(done, 0));
          document.querySelector<HTMLButtonElement>('[role="alertdialog"] [data-variant="destructive"]')?.click();
        }
      }
    },
  })),
];
