import { readFileSync } from "node:fs";
import type { AccountsSnapshot } from "@server/shared/accounts";
import { Popover, PopoverTrigger } from "../../../components/ui/lazy-menus";
import { UsageView } from "./Usage";
import { UsageLine } from "./UsageBars";
import { FIFTEEN_CLAUDE, madeShape, TWO_CODEX, type Made } from "./usageShape.fixtures";
import { usageRows } from "./usageWords";

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const styles = readFileSync(new URL("./footer.css", import.meta.url), "utf8");
/** A held clock, so the sums and resets read the same in every capture. */
export const previewClock = Date.UTC(2026, 11, 20, 18, 0);

const MUSE: Made[] = [{ name: "muse-01", plan: { name: "Muse Pro" }, used: { "5h": 12, Weekly: 30 } }, { name: "muse-02", used: { Weekly: 64 } }];
const each = (used: Record<string, number>): Made[] => FIFTEEN_CLAUDE.map(row => ({ ...row, used: { ...row.used, ...used } }));

/** Made-up accounts, by what each is drawn to show. */
const SCENES = {
  wide: { claude: FIFTEEN_CLAUDE, codex: TWO_CODEX },
  one: { claude: FIFTEEN_CLAUDE.slice(1, 2) },
  unpriced: {
    codex: [...TWO_CODEX, { name: "codex-03", plan: { name: "Team" }, used: { week: 60 }, hours: 12 }, { name: "codex-04", plan: { name: "Plus", monthlyUsd: 20 }, used: { week: 80 }, expired: true }, { name: "codex-05", unread: true }],
    muse: MUSE,
  },
  low: { claude: each({ Weekly: 94 }), codex: TWO_CODEX },
  out: { claude: each({ Weekly: 100 }), codex: TWO_CODEX },
  four: { claude: FIFTEEN_CLAUDE, codex: TWO_CODEX, muse: MUSE, antigravity: [{ name: "google-01", used: { "5h": 3, Weekly: 22 } }] },
} satisfies Record<string, Parameters<typeof madeShape>[1]>;

/** The usage on the status line, at the window's foot so the view a press opens has room above it. */
export function UsagePreview({ scene = "wide", height = 72 }: { scene?: keyof typeof SCENES; height?: number }) {
  const snapshot: AccountsSnapshot = madeShape(previewClock, SCENES[scene]);
  const rows = usageRows([snapshot], previewClock);
  return (
    <div data-preview-stage="" className="one-window grid content-end bg-background" style={{ height }}>
      <style>{styles}</style>
      <footer className="one-status justify-end">
        <Popover>
          <PopoverTrigger render={<UsageLine rows={rows} now={previewClock} />} />
          <UsageView rows={rows} now={previewClock} onAccounts={() => {}} />
        </Popover>
      </footer>
    </div>
  );
}
// bun run ui:preview src/renderer/src/oneDocket/features/footer/Usage.preview.tsx#UsagePreview
