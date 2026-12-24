import type { FileNote } from "./layout";
import { invokeOn } from "./native";

export type ProjectSearchMatch = {
  path: string;
  relative: string;
  line: number;
  column: number;
  preview: string;
  /** The file's modification time (ms) when the host could stat it. */
  mtime?: number;
};

export type ProjectSearchResult = {
  matches: ProjectSearchMatch[];
  truncated: boolean;
};

export type ProjectSearchOptions = {
  cwd: string;
  query: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  include?: string;
  exclude?: string;
};

export type EditorNavigation = {
  line: number;
  column?: number;
};

export type EditorNavigationTarget = EditorNavigation & {
  /** A named tab confines a search jump to the selected computer's copy. */
  fileId?: string;
  path: string;
  token: number;
};

export type OpenFileOptions = {
  /** A search result already has an absolute path on this exact connection. */
  searchHost?: string;
  editor?: "monaco" | "codemirror";
  /** The file was found on this computer: its tab reads there, whatever the path alone would say (lib/links/open.ts). */
  onHost?: string;
  /** Show without edits, with a line above saying why (lib/openInEditor.ts). */
  readOnly?: true;
  note?: FileNote;
  /** The host of the thread that named the path (lib/pathHost.ts decides the file's host from it). */
  environmentId?: string;
};

export type OpenFileFn = (
  path: string,
  navigation?: EditorNavigation,
  options?: OpenFileOptions,
) => void;

export function normalizeEditorPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "") || path;
}

export function editorPathsEqual(a: string, b: string): boolean {
  return normalizeEditorPath(a) === normalizeEditorPath(b);
}

export function navigationForFile(file: { id: string; path: string }, target?: EditorNavigationTarget | null) {
  return target && (!target.fileId || target.fileId === file.id) && editorPathsEqual(file.path, target.path) ? target : null;
}

/** `signal`: a newer query replaced this one; the host drops or stops it (`request.cancel`). */
export function searchProject(environmentId: string, options: ProjectSearchOptions, signal?: AbortSignal,
): Promise<ProjectSearchResult> {
  return invokeOn<ProjectSearchResult>(environmentId, "search_project", { options }, signal ? { signal } : undefined);
}
