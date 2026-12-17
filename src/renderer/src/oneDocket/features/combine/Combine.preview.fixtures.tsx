export default ["job", "code"].flatMap((side) =>
  ["loading", "list", "offline", "failed", "confirm", "empty"].map((scene) => ({
    name: (side === "job" ? "Add code" : "Add to a job") + " / " + scene,
    props: { side, scene },
  })),
);
