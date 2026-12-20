import { lazy } from "react";
import { SisterMark, SisterUnseen } from "./mark";

/**
 * The sister's face for the master page's side pane (docs/agents/sister.md): the page's `bindSideFace("sister", …)`
 * takes this once at load (oneDocket/root/OneApp.tsx). The body loads on first open.
 */
export const sisterFace = {
  Body: lazy(() => import("./SisterFace")),
  Mark: SisterMark,
  Unseen: SisterUnseen
};
