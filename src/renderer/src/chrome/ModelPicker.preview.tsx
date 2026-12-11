// bun run ui:preview src/renderer/src/chrome/ModelPicker.preview.tsx#ModelPickerPreview
// ModelPickerPreview draws the real menu for two mock hosts. Choosing a model and search keys need interaction.
import { addPreviewHost, previewNoop } from "../lib/previewHost.preview";
import { registerBuiltinHarnesses } from "../lib/harness/register";
import { ModelPicker } from "./ModelPicker";
import { saveFavoriteModels, saveModelPickerTab } from "../lib/models";
import { refreshCatalog } from "../lib/tcserver/catalog";
import { CATALOG } from "@server/shared/catalog";

registerBuiltinHarnesses();
await addPreviewHost({ id: "preview-models", name: "This computer", answers: { "doctor.get": () => ({ claude: { found: true }, codex: { found: true } }) } });
await addPreviewHost({ id: "preview-no-account", name: "Workshop", answers: { "doctor.get": () => ({ claude: { found: true } }) } });
// A host whose catalog has landed: Codex's rows exist only in the live catalog.
await addPreviewHost({
  id: "preview-codex",
  name: "This computer",
  answers: { "doctor.get": () => ({ claude: { found: true }, codex: { found: true } }), "catalog.get": () => ({ claude: CATALOG.claude, codex: CATALOG.codex }) },
});
await refreshCatalog("preview-codex");
await addPreviewHost({ id: "preview-no-cli", name: "Studio", answers: { "doctor.get": () => ({ claude: { found: false } }) } });

/** `fresh`: a new profile's picker, Favorites stored and no star: it opens on the current model's provider. */
/** `codex`: a Codex model at an effort, the Codex tab open: GPT-6.3 Astra's ladder ends in Persistent, no other's does. */
export function ModelPickerPreview({ missing = false, noAccount = false, fresh = false, codex }: { missing?: boolean; noAccount?: boolean; fresh?: boolean; codex?: { model: string; effort: string } }) {
  saveModelPickerTab(fresh ? "favorites" : codex ? "codex" : "claude");
  if (fresh) saveFavoriteModels([]);
  return (
    <ModelPicker
      harness={codex ? "codex" : "claude"} model={codex ? codex.model : "claude:opus-5.5"} onChange={previewNoop}
      environmentId={missing ? "preview-no-cli" : noAccount ? "preview-no-account" : codex ? "preview-codex" : "preview-models"}
      settings={{ values: { effort: codex ? codex.effort : "high" }, onChange: previewNoop }}
    />
  );
}
