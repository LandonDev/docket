// bun run ui:preview src/renderer/src/oneDocket/features/sister/SisterOptions.preview.tsx#SisterFieldPreview --fresh --shot
// Her field as the master page draws it, at the pane's narrow width (400px, beside the master's log) and its wide one,
// the picker open (SisterOptions.preview.fixtures.tsx). Choosing in it is covered by SisterOptions.dom.test.tsx.
import type { SisterView } from "@shared/contract-sister";
import { CATALOG } from "@server/shared/catalog";
import { registerBuiltinHarnesses } from "../../../lib/harness/register";
import { addPreviewHost } from "../../../lib/previewHost.preview";
import { saveModelPickerTab } from "../../../lib/models";
import { refreshCatalog } from "../../../lib/tcserver/catalog";
import { Loaded } from "./SisterFace";

const HOST = "preview-sister";
registerBuiltinHarnesses();
// Fable 5.2 serves fast mode on this host, as the probed CLI says (applyClaudeTiers); Opus 5.5 does not.
const claude = { ...CATALOG.claude, models: CATALOG.claude.models.map((m) => (m.id === "claude-fable-5-2" ? { ...m, speedTiers: ["fast"] } : m)) };
await addPreviewHost({ id: HOST, name: "This computer", answers: { "doctor.get": () => ({ claude: { found: true } }), "catalog.get": () => ({ claude }) } });
await refreshCatalog(HOST);
saveModelPickerTab("claude");

const runs: Record<"following" | "fable", Pick<SisterView, "pick" | "runsOn">> = {
  following: { pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false } },
  fable: { pick: { same: false, model: "claude-fable-5-2", reasoning: "max", context1m: true, fast: true }, runsOn: { provider: "claude", model: "claude-fable-5-2", reasoning: "max", context1m: true, fast: true } },
};

/** `narrow`: the pane beside the master's log (400px); else the pane alone, its field at full width. */
export function SisterFieldPreview({ pick = "following", narrow = false }: { pick?: keyof typeof runs; narrow?: boolean }) {
  const view: SisterView = { masterId: "m", exists: false, refusal: null, ...runs[pick], exchanges: [], more: false, seenTo: 0 };
  return (
    <div className="flex flex-col justify-end bg-background pt-[420px]" style={{ width: narrow ? 400 : 860, height: 640 }}>
      <Loaded view={view} masterId="m" environmentId={HOST} />
    </div>
  );
}
