import { lazy } from "react";
import type { SideFace } from "../master/faces";
import { ResourcesMark, ResourcesUnseen } from "./mark";

/**
 * A master's Resources as the master page's side face (docs/agents/one-docket.md "The master page"): OneApp's
 * `bindSideFace("resources", …)` takes it once at load. Its body loads on first open. Its tab and the pane's fold
 * control wear the kit's dot while the master holds a resource he has not seen (mark.tsx).
 */
export const resourcesFace: SideFace = { Body: lazy(() => import("./ResourcesFace")), Mark: ResourcesMark, Unseen: ResourcesUnseen };
