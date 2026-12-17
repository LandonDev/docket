import { editorTabKey, type EditorPane, type FilePaneTab } from "../../../lib/layout";

// The normal tab key is path-only. Reuse the answering computer's copy,
// even when another pane earlier in the layout holds the same path.
export function searchFileTab(
  panes: EditorPane[],
  file: FilePaneTab,
  inferHost: (path: string) => string,
) {
  const key = editorTabKey(file);
  let split = false;
  for (const pane of panes) {
    for (const entry of pane.files) {
      if (editorTabKey(entry) !== key) continue;
      if ((entry.environmentId ?? inferHost(entry.path)) === file.environmentId) {
        return { split: false, existing: { paneId: pane.id, fileId: entry.id } };
      }
      split = true;
    }
  }
  return { split };
}
