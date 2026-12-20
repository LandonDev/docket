// The browser pane's moments (look A) for ui:preview: the real seat and bar on a stand-in bridge, with a sample page
// drawn where main would lay the live view. The thread beside it is a stand-in column, not the transcript.
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { BrowserPage } from "@server/shared/browserPane";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { Session } from "../../../lib/session";
import { BrowserSeat } from "./BrowserSeat";
import { browserStore } from "./store";
import { SamplePage, STILL } from "./BrowserPane.preview.fixtures";

type Scene = "beside" | "owner" | "pages" | "servers" | "failed" | "loading" | "float" | "narrow" | "narrowFloat";

const page = (more: Partial<BrowserPage> = {}): BrowserPage => ({ id: "p1", threadId: "preview", url: "http://localhost:5173/checkout", title: "Checkout", port: 5173, state: "live", driver: "agent", ...more });

const fake = (pages: BrowserPage[]) => ({
  bind: async () => {},
  state: async () => ({ refusal: null, pages, servers: [5173, 6006] }),
  open: async () => ({ ok: true as const, pageId: "p1" }),
  show: async () => {},
  hide: async () => {},
  freeze: async () => null,
  navigate: async () => {},
  close: async () => {},
  take: async () => {},
  handBack: async () => {},
  scheme: async () => {},
  onPages: () => () => {},
  onOpened: () => () => {},
  onFocus: () => () => {},
  onKey: () => () => {},
});

function Thread() {
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 p-4 text-sm">
      <div className="self-end rounded-xl bg-muted px-3 py-2">The coupon field on checkout rejects SPRING20. Fix it and check it in the preview.</div>
      <div>The check compared the code before it trimmed it, so a pasted code with a space failed. I trim first now.</div>
      <div className="h-20 rounded-xl ring-1 ring-border" />
    </div>
  );
}

export function BrowserPanePreview({ scene = "beside" }: { scene?: Scene }) {
  const [ready, setReady] = useState(false);
  const [surface, setSurface] = useState<Element | null>(null);
  const pages =
    scene === "pages"
      ? [page(), page({ id: "p2", title: "Coupons", url: "http://localhost:6006/coupons", port: 6006 })]
      : [page({ driver: scene === "owner" ? "owner" : "agent", state: scene === "failed" ? "failed" : scene === "loading" ? "loading" : "live" })];
  useLayoutEffect(() => {
    window.tcBrowser = fake(pages) as never;
    browserStore.setPages("preview", pages);
    browserStore.focus("p1", scene === "owner");
    browserStore.seat("preview", { open: true, float: scene === "float" || scene === "narrowFloat", page: "p1" });
    if (scene === "float" || scene === "narrowFloat") browserStore.still("p1", STILL);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene]);
  useEffect(() => {
    if (!ready) return;
    setSurface(document.querySelector("[data-browser-page]"));
    if (scene === "servers") document.querySelector<HTMLButtonElement>('[aria-label="Address"]')?.click();
  }, [ready, scene]);
  if (!ready) return null;
  return (
    <TooltipProvider>
      <div className="flex bg-background text-foreground" style={{ height: 720 }}>
        <BrowserSeat session={{ id: "preview" } as Session} narrow={scene === "narrow" || scene === "narrowFloat"}>
          <Thread />
        </BrowserSeat>
      </div>
      {surface && scene !== "failed" && scene !== "loading" ? createPortal(<SamplePage />, surface) : null}
    </TooltipProvider>
  );
}

/** The same seat in a row that holds the page alone (a 390px window). */
export function BrowserPaneNarrowPreview({ scene = "narrow" }: { scene?: Scene }) {
  return <BrowserPanePreview scene={scene} />;
}
