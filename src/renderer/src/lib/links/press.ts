import type { LinkAsk } from "./open";

/** The two presses a link takes, for the rows that draw one: what they lead to loads at the first (./open.ts). */
export type { LinkAsk };
export const pressLink = (ask: LinkAsk): void => void import("./open").then((m) => m.openLinked(ask));
export const revealLink = (ask: LinkAsk): Promise<void> => import("./open").then((m) => m.revealLinked(ask));
