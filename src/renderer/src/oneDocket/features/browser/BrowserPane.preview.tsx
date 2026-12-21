// The browser pane's moments (look A) for ui:preview: the real seat and bar on a stand-in bridge, with a sample page
// drawn where main would lay the live view. The thread beside it is a stand-in column, not the transcript.
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { BrowserPage } from "@server/shared/browserPane";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { Session } from "../../../lib/session";
import { BrowserSeat } from "./BrowserSeat";
import { browserStore } from "./store";
import { SamplePage, SignInPage, STILL } from "./BrowserPane.preview.fixtures";
import type { KeyAsk } from "@server/shared/keys";

type Scene = "beside" | "owner" | "pages" | "servers" | "failed" | "loading" | "float" | "narrow" | "narrowFloat" | "web" | "address" | "needs" | "refused" | "crashed" | "saved" | "search" | "missing" | "http" | "signIn" | "signInLong" | "narrowSignIn" | "signInSigning" | "signInFailed" | "driverError" | "driverErrorLong" | "driverErrorWithAsk" | "taking" | "floatTaking";

const SIGN_IN: Scene[] = ["signIn", "signInLong", "narrowSignIn", "signInSigning", "signInFailed", "driverErrorWithAsk"];
/** A thread's ask on his card, as main pushes it: made-up names only. */
const askOf = (scene: Scene): KeyAsk => ({
  id: "k1",
  threadId: "preview",
  threadTitle: "Check the admin's coupon list",
  pageId: "p1",
  itemId: "fern1",
  itemTitle: scene === "signInLong" ? "Fernhill Admin (staging, the shared operations login)" : "Fernhill Admin",
  username: "admin@fernhill.example",
  site: scene === "signInLong" ? "https://admin.eu-west-staging.operations.fernhill.example" : "https://admin.fernhill.example",
  raisedAt: 0,
  ...(scene === "signInSigning" ? { state: "signing" as const } : scene === "signInFailed" ? { state: "failed" as const, outcome: "Couldn't sign in. The site didn't take it." } : {}),
});

const page = (more: Partial<BrowserPage> = {}): BrowserPage => ({ id: "p1", threadId: "preview", url: "http://localhost:5173/checkout", title: "Checkout", port: 5173, state: "live", driver: "agent", ...more });

const fake = (pages: BrowserPage[], scene: Scene) => ({
  bind: async () => {},
  state: async () => ({ refusal: null, pages, servers: [5173, 6006] }),
  open: async () => ({ ok: true as const, pageId: "p1" }),
  go: async () => ({ ok: true as const, pageId: "p1" }),
  reveal: async () => {},
  external: async () => {},
  onNotice: () => () => {},
  show: async () => {},
  hide: async () => {},
  freeze: async () => null,
  navigate: async () => {},
  close: async () => {},
  take: async () => {
    if (scene === "taking" || scene === "floatTaking") return new Promise<void>(() => undefined);
    if (scene === "driverError" || scene === "driverErrorWithAsk") throw new Error("Another window holds this page.");
    if (scene === "driverErrorLong") throw new Error("Another window on MacBook Pro holds this page right now, so hand it back there first before taking over from here.");
  },
  handBack: async () => {},
  scheme: async () => {},
  onPages: () => () => {},
  onOpened: () => () => {},
  onFocus: () => () => {},
  onKey: () => () => {},
  signInAsks: async () => [],
  answerSignIn: async () => null,
  onSignInAsks: () => () => {},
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
  const web = { url: "https://docs.example.com/guide/configuration", title: "Configuration", port: null };
  const pages =
    scene === "pages"
      ? [page(), page({ id: "p2", title: "Coupons", url: "http://localhost:6006/coupons", port: 6006 })]
      : SIGN_IN.includes(scene)
        ? [page({ url: `${askOf(scene).site}/login`, title: "Sign in", port: null })]
        : scene === "web" || scene === "address"
        ? [page(web)]
        : scene === "needs"
          ? [page({ url: "https://accounts.example.com/sign-in", title: "Sign in", port: null, needs: "Example wants you to sign in" })]
          : scene === "search"
            ? [page({ url: "https://duckduckgo.com/?q=vite%20proxy%20config&ia=web", title: "vite proxy config at DuckDuckGo", port: null })]
            : scene === "missing"
              ? [page({ url: "https://fernhil.example/", title: "", port: null, state: "failed", failureKind: "name" })]
              : scene === "http"
                ? [page({ url: "http://legacy.example.com/order-status", title: "Order status", port: null })]
                : scene === "refused"
            ? [page({ url: "http://intranet.example/", title: "", port: null, state: "failed", failureKind: "refused" })]
            : scene === "crashed"
              ? [page({ state: "failed", failureKind: "crashed" })]
              : scene === "saved"
                ? [page({ downloads: [{ name: "report.csv", path: "/tmp/report.csv", state: "saved" }, { name: "invoice-2026-11.pdf", path: "/tmp/invoice.pdf", state: "saved" }] })]
                : [page({ driver: scene === "owner" ? "owner" : "agent", state: scene === "failed" ? "failed" : scene === "loading" ? "loading" : "live", ...(scene === "failed" ? { failureKind: "server" as const } : {}) })];
  const failed = scene === "failed" || scene === "refused" || scene === "crashed" || scene === "missing";
  useLayoutEffect(() => {
    window.tcBrowser = fake(pages, scene) as never;
    browserStore.setPages("preview", pages);
    browserStore.setAsks(SIGN_IN.includes(scene) ? [askOf(scene)] : []);
    browserStore.focus("p1", scene === "owner");
    browserStore.seat("preview", { open: true, float: scene === "float" || scene === "narrowFloat" || scene === "floatTaking", page: "p1" });
    if (scene === "float" || scene === "narrowFloat" || scene === "floatTaking") browserStore.still("p1", STILL);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene]);
  useEffect(() => {
    if (!ready) return;
    setSurface(document.querySelector("[data-browser-page]"));
    if (scene === "servers" || scene === "address") document.querySelector<HTMLButtonElement>("[data-browser-address]")?.click();
    if (scene === "driverError" || scene === "driverErrorLong" || scene === "driverErrorWithAsk" || scene === "taking" || scene === "floatTaking") {
      const btn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Take over");
      btn?.click();
    }
  }, [ready, scene]);
  if (!ready) return null;
  return (
    <TooltipProvider>
      <div className="flex bg-background text-foreground" style={{ height: 720 }}>
        <BrowserSeat session={{ id: "preview" } as Session} narrow={scene === "narrow" || scene === "narrowFloat" || scene === "narrowSignIn"}>
          <Thread />
        </BrowserSeat>
      </div>
      {surface && !failed && scene !== "loading" ? createPortal(SIGN_IN.includes(scene) ? <SignInPage /> : <SamplePage />, surface) : null}
    </TooltipProvider>
  );
}

/** Standalone preview of BrowserSeat's Take over states (inline refusal strip, truncated strip, alongside SignInAsk, busy bar, busy float). */
export function BrowserTakeOverStates({ scene = "driverError" }: { scene?: "driverError" | "driverErrorLong" | "driverErrorWithAsk" | "taking" | "floatTaking" }) {
  return <BrowserPanePreview scene={scene} />;
}

/** The same seat in a row that holds the page alone (a 390px window). */
export function BrowserPaneNarrowPreview({ scene = "narrow" }: { scene?: Scene }) {
  return <BrowserPanePreview scene={scene} />;
}
