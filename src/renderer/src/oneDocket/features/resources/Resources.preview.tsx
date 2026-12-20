// Preview frames for `bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/resources/Resources.preview.tsx#List --fresh --shot`
// (and #Previews): the list and the previews with one of each kind a thread files. The 864px shot is the Resources
// page; the 400px shot is a master's narrow face. The computer is stood in for: one open link that answers the list.
import type { MadeList, MadeRow } from "@shared/contract-resources-made";
import { registry } from "../../../lib/connection";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { FramePorts } from "../../ports";
import { keepView } from "./model";
import { Resources } from "./Resources";
import { MADE_FEATURE } from "./useMade";

const hour = 3_600_000;
const now = Date.now();
const by = (title: string, model: string) => ({ sessionId: title, title, provider: "claude", model, reasoning: "high" });
const house = { masterId: "m", projectId: null, workspaceId: null };
const row = (id: string, kind: MadeRow["kind"], title: string, ago: number, maker: MadeRow["by"], more: Partial<MadeRow> = {}): MadeRow => ({
  id,
  kind,
  title,
  by: maker,
  house,
  madeAt: now - ago,
  changedAt: now - ago,
  open: { at: "saved" },
  ...more,
});
const sister = by("Sister", "claude-opus-5-5");
const builder = by("Checkout rework", "claude-fable-5-2");
const LIST: MadeList = {
  rows: [
    row("1", "page", "What changed this week", 0.2 * hour, sister),
    row("2", "board", "Checkout plan", 1.1 * hour, builder),
    row("3", "looks", "Empty cart states", 2.4 * hour, builder, { count: { n: 6, noun: "pictures" } }),
    row("4", "document", "Release notes draft", 26 * hour, builder),
    row("5", "sheet", "Price tiers", 27 * hour, by("Pricing pass", "gpt-6.3-astra")),
    row("6", "file", "Card terms", 28 * hour, by("Pricing pass", "gpt-6.3-astra")),
  ],
  counts: { page: 1, board: 1, looks: 1, document: 1, sheet: 1, file: 1 },
};

Object.assign(registry, {
  holds: () => true,
  statusOf: () => ({ transport: "open", lastHello: { features: [MADE_FEATURE] } }),
  linkOf: () => ({ request: async () => LIST }),
});

// The still page has no observers; a tile that is never near draws its kind's glyph or an empty stage.
class Still {
  observe() {}
  disconnect() {}
}
globalThis.IntersectionObserver ??= Still as unknown as typeof IntersectionObserver;
globalThis.ResizeObserver ??= Still as unknown as typeof ResizeObserver;

const ports = { getRoute: () => ({}), openThread() {}, identity: () => null } as unknown as Pick<FramePorts, "openThread" | "identity">;
const asks = [{ environmentId: "local", scope: { master: "m" } }];

function Frame({ viewKey }: { viewKey: string }) {
  return (
    <TooltipProvider>
      <div className="@container/pane flex h-[760px] min-w-0 flex-col bg-background">
        <Resources ports={ports} asks={asks} viewKey={viewKey} />
      </div>
    </TooltipProvider>
  );
}

export function List() {
  keepView("preview:list", "list");
  return <Frame viewKey="preview:list" />;
}

export function Previews() {
  keepView("preview:previews", "previews");
  return <Frame viewKey="preview:previews" />;
}
