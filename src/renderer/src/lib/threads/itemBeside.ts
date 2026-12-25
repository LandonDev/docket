import { createContext, useContext } from "react";

/**
 * Whether a file, or another thing the canvas holds, stands on screen beside the thread this is read in: what holds the
 * two side by side says so (work/canvas/CanvasSeat.tsx, and a file's own tab with the thread docked beside it). It is
 * what he sees, never what is kept: false with no item, and false where the thread lies over the item because the pane
 * is too narrow for both. One Docket's master page reads it (oneDocket/features/master/MasterPage.tsx).
 */
const ItemBesideContext = createContext(false);

export const ItemBeside = ItemBesideContext.Provider;
export const useItemBeside = (): boolean => useContext(ItemBesideContext);
