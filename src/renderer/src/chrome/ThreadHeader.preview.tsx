import { EllipsisIcon, PanelRightIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import { HeaderEnd } from "./ThreadHeader";
import { ThreadHeaderStrip, type StripChip } from "./ThreadHeaderStrip";
const none = () => {};
const sample = (title: string): StripChip => ({
  id: "h", tabId: "tab-h", live: true, status: "running", unread: false, updatedAt: 0,
  thread: { id: "h", title, status: "running", updatedAt: 0, projectId: "p1", parentId: null, archived: false, threadType: "chat" },
});
const buttons = [PanelRightIcon, EllipsisIcon].map((Icon, i) => (
  <Button key={i} variant="ghost" size="icon-sm" aria-label={i ? "More" : "Panel"}><Icon /></Button>
));

/**
 * The bar with a status at its end, at several widths, for `bun run ui:preview
 * src/renderer/src/chrome/ThreadHeader.preview.tsx#HeaderStatusRoom`
 * (a window 960px or wider: below it the bar draws no status). `former` draws
 * the rule the status had before, a cap of 22% of the window, to measure against.
 */
export function HeaderStatusRoom({ former = false, widths = [1160, 900, 640, 420], title = "Tidy the top row, banners and thread header", step = "Measuring the header at four widths before the proof window opens" }: {
  former?: boolean; widths?: number[]; title?: string; step?: string;
}) {
  return (
    <div className="flex flex-col gap-3 p-3">
      {widths.map((width) => (
        <div key={width} data-bar={width} className="bg-sidebar pe-3" style={{ width }}>
          <ThreadHeaderStrip
            model={{ activeId: "h", live: [], dormant: [], heading: sample(title), list: [] }}
            planReady={{}} renamingId={null} stripRef={none} activeRef={none} onSelect={none}
            onStartRename={none} onRename={none}
            end={former ? (
              <div className="flex shrink-0 items-center gap-0.5">
                <span data-project-step className="me-2 hidden max-w-[22vw] truncate text-xs text-muted-foreground min-[960px]:block">{step}</span>
                {buttons}
              </div>
            ) : <HeaderEnd step={step}>{buttons}</HeaderEnd>}
          />
        </div>
      ))}
    </div>
  );
}
