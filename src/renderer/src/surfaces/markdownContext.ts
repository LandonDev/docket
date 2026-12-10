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
