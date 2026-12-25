import { defineChunk } from "../lib/lazyChunk";

/** The links of a server step and of a subagent's servers: a transcript with neither loads none of it. */
export const serverLinksChunk = defineChunk("serverLinks", () => import("./ServerLinks"));
export const ServerStepLinks = serverLinksChunk.surface("ServerStepLinks");
export const ChildServerLinks = serverLinksChunk.surface("ChildServerLinks");
