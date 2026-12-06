import { createElement } from "react";
import { CalendarCheck } from "../../chrome/icons";
import { defineChunk } from "../../lib/lazyChunk";
import type { WorkViewDef } from "../views/registry";
import { SchedulingSkeleton } from "./bones";

/**
 * Scheduling (docs/agents/work-meet.md "Scheduling"): a job's polls and booking pages, and a poll's report. A view of
 * the workspace with no row of its own: it is reached from Agenda's header (its Scheduling press, its New menu),
 * stands inside Agenda, and Agenda's row reads as open while it shows. A poll's report is a place within it
 * (`meet/place.ts`), as a person's page is within People, so Back walks report, list, Agenda.
 */
export const schedulingView: WorkViewDef = {
  id: "scheduling",
  label: "Scheduling",
  icon: CalendarCheck,
  order: 2.2,
  fact: () => null,
  readsLifeos: true,
  inside: "agenda",
  bones: () => createElement(SchedulingSkeleton),
  chunk: defineChunk("work-scheduling-view", () => import("./SchedulingView")),
};
