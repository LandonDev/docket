import { giveComposerFiles, type ComposerDraft } from "../../lib/composerDrafts";
import { segmentsText, serializeComposer } from "../../lib/composerText";

/** An open split still owns its field after focus leaves it. The normal
 * Add to chat event targets the focused pane, so it cannot deliver a
 * refusal. Closed panes read the saved record on their next mount. */
export function restoreRefusedDraft(id: string, draft: ComposerDraft) {
  const field = Array.from(document.querySelectorAll<HTMLElement>("[data-session-drop] [data-composer-input]"))
    .find(el => el.closest<HTMLElement>("[data-session-drop]")?.dataset.sessionDrop === id && !el.closest("[data-watch-column]"));
  if (!field) return;
  const text = segmentsText(draft.segments);
  if (text) {
    // Keep later input, including inline chips and the current selection.
    field.prepend(document.createTextNode(text + (serializeComposer(field) ? "\n\n" : "")));
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (draft.attachments.length) giveComposerFiles(id, draft.attachments);
}
