import { lazy } from "react";
import type { SideFace } from "../master/faces";

/**
 * A master's Resources as the master page's side face (docs/agents/one-docket.md "The master page"): OneApp's
 * `bindSideFace("resources", …)` takes it once at load. Its body loads on first open. It has no mark: what a master's
 * threads made waits on the shelf, and nothing there asks to be seen.
 */
export const resourcesFace: SideFace = { Body: lazy(() => import("./ResourcesFace")) };
