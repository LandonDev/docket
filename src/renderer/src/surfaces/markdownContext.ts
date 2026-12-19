import { createContext } from "react";
import type { OpenFileFn } from "../lib/search";

/** Where a row's file links open: the thread's folder and its opener (AgentMarkdown provides it, the body reads it). */
export const FileOpenContext = createContext<{
  cwd?: string;
  onOpenFile?: OpenFileFn;
}>({});

/** How a `@thread:<id>` chip opens its thread; the transcript provides it once. */
export const SelectSessionContext = createContext<((sessionId: string) => void) | undefined>(
  undefined,
);

/**
 * Whether a link that is not a thread's may be drawn as one: off where the words may quote anything a thread read
 * (a master's sister, oneDocket/features/sister): every other href then draws as its words alone, never an anchor.
 */
export const LinksOutContext = createContext(true);
