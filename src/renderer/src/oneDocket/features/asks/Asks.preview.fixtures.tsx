import type { Scene } from "./Asks.preview";

const scenes: [Scene, string][] = [
  ["list", "One workspace"],
  ["all", "All workspaces, an ask open"],
  ["open", "An ask said four times"],
  ["wrong", "Still wrong, just pressed"],
  ["edit", "Edit an ask"],
  ["burst", "Fourteen notes, a minute on"],
  ["proposed", "A thread says drop one"],
  ["empty", "Nothing asked yet"],
  ["loading", "First read"],
  ["offline", "The computer is not answering"],
];

const one = (scene: Scene) => [{ name: scenes.find(([id]) => id === scene)![1], props: {} }];

/** Every scene on one page for `AsksPreview`; one scene a page for the export named after it. */
export const fixturesByExport = {
  AsksPreview: scenes.map(([scene, name]) => ({ name, props: { scene } })),
  AsksList: one("list"),
  AsksAll: one("all"),
  AsksOpen: one("open"),
  AsksWrong: one("wrong"),
  AsksEdit: one("edit"),
  AsksBurst: one("burst"),
  AsksProposed: one("proposed"),
  AsksEmpty: one("empty"),
  AsksLoading: one("loading"),
  AsksOffline: one("offline"),
};
