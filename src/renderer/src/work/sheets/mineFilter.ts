import type { SheetHandle } from "work-kit/sheet";

type View = ReturnType<SheetHandle["rules"]["filter"]["get"]>;
/** By sheet, the filter a window shows for itself alone (Filter for me): what it lays again on a grid made afresh. */
export type MineFilters = Map<string, View>;

/**
 * Keeps a window's Filter for me across the grid being made again (a reload after the sheet changed under
 * it, the editor's grid opened again): what it showed is laid on the new grid, and every change to it after
 * is kept. Never sent anywhere; it ends with the window. Answers the stop.
 */
export function keepMineFilter(handle: SheetHandle, kept: MineFilters): () => void {
  // (a stand-in handle may carry no rules)
  if (!(handle.rules as SheetHandle["rules"] | undefined)?.filter?.mine) return () => undefined;
  for (const [sheet, view] of kept) handle.rules.filter.mine.start(sheet, view);
  const read = (): void => {
    for (const { id } of handle.store.get().sheets) {
      if (handle.rules.filter.mine.on(id)) kept.set(id, handle.rules.filter.get(id));
      else kept.delete(id);
    }
  };
  return handle.rules.onChange((kind) => {
    if (kind === "filter") read();
  });
}
