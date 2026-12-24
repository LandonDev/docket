import type { OpenFileFn } from "../search";
import type { Found } from "./find";

/** A folder of another computer looked at where it lies (chrome/FolderLook.tsx), since it is too big to copy here. */
export type FolderLook = { folder: Found; onOpenFile: OpenFileFn; tooBig: boolean };

let shown: FolderLook | null = null;
const listeners = new Set<() => void>();
const put = (next: FolderLook | null): void => {
  shown = next;
  for (const listener of listeners) listener();
};

export const lookAtFolder = (folder: Found, onOpenFile: OpenFileFn, tooBig: boolean): void => put({ folder, onOpenFile, tooBig });
export const closeFolderLook = (): void => put(null);
export const folderLook = (): FolderLook | null => shown;
export function onFolderLook(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
