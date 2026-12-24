import { useEffect, useRef, useState } from "react";
import type { BlindPage } from "@shared/contract-modelTests";
import { MADE_KEY_METHOD, MADE_WEB_METHOD } from "@shared/modelTests";
import { Bone, Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { cn } from "../../../lib/cn";
import { assetHref } from "../../../lib/nativeWeb";
import { HtmlRenderDocument } from "../../../surfaces/HtmlRenderFrame";
import { ANSWER_WAIT_MS, REACH_WAIT_MS } from "../resources/page";
import { pageNames } from "./judgeKeys";

/** The frame's height until the page has said its own, and the most it takes in the pane: past it the page scrolls in its frame. */
const FIRST_HEIGHT = 480;
const MOST_HEIGHT = 2_000;

/**
 * A page a model made, drawn in the app's fenced frame as a thread's page is
 * (HtmlRenderDocument), from the host's scrubbed copy, which fetches nothing
 * (modelTests/drawn.ts). `fill` takes the box it is in; else its own height.
 */
export function JudgedPage({ page, fill = false, onStep, onEscape, onRetry }: { page: BlindPage; fill?: boolean; /** An arrow the page did not use, pressed inside it. */ onStep: (by: -1 | 1) => void; onEscape: () => void; onRetry: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(FIRST_HEIGHT);
  const [loaded, setLoaded] = useState(false);
  const [web, setWeb] = useState(false);
  // A page that is there says its height as it loads: a frame that says nothing holds none.
  const [reach, setReach] = useState<"loading" | "shown" | "gone">("loading");
  useEffect(() => {
    if (reach !== "loading") return;
    const timer = setTimeout(() => setReach("gone"), loaded ? ANSWER_WAIT_MS : REACH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [reach, loaded]);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      const frame = box.current?.querySelector("iframe");
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data as { method?: unknown; params?: { key?: unknown } } | null;
      if (data?.method === MADE_WEB_METHOD) setWeb(true);
      // Only his own press in this frame: a page's script may post what it likes, and it may do no more than turn a letter.
      if (data?.method !== MADE_KEY_METHOD || document.activeElement !== frame || navigator.userActivation?.isActive === false) return;
      if (data.params?.key === "ArrowLeft") onStep(-1);
      else if (data.params?.key === "ArrowRight") onStep(1);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [onStep]);
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", fill ? "min-h-0 flex-1" : null)}>
      <div ref={box} className={cn("relative", fill ? "min-h-0 flex-1" : null)} style={fill ? undefined : { height }}>
        <HtmlRenderDocument
          src={assetHref(page.url)}
          title={page.title}
          kit={page.kit}
          className={cn("block size-full", reach === "shown" ? null : "opacity-0")}
          onLoad={() => setLoaded(true)}
          onContentHeight={(h) => {
            setReach("shown");
            setHeight(Math.min(MOST_HEIGHT, Math.ceil(h)));
          }}
          onEscape={onEscape}
        />
        {reach === "shown" ? null : (
          <div className="absolute inset-0 flex flex-col">
            {reach === "loading" ? (
              <Bones label="Loading the page" fill>
                <Bone className="w-full flex-1 rounded-lg" />
              </Bones>
            ) : (
              <div role="alert" className={cn("flex min-h-7 items-center gap-3", fill ? "p-4" : null)}>
                <span className="min-w-0 flex-1 text-muted-foreground">This page could not be read.</span>
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  Retry
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      {web && reach === "shown" ? <p className={cn("m-0 text-xs text-muted-foreground", fill ? "px-4 pb-2" : null)}>Parts of this page come from the web and are left out.</p> : null}
    </div>
  );
}

const GROUPS = [
  { from: "shown", label: "Shown" },
  { from: "file", label: "Files" },
  { from: "draft", label: "Drafts" },
] as const;

/** Which of a result's pages is in front; drawn only where there is a choice. */
export function PagePicker({ pages, value, onChange, className }: { pages: readonly BlindPage[]; value: number; onChange: (index: number) => void; className?: string }) {
  if (pages.length < 2) return null;
  const names = pageNames(pages);
  const groups = GROUPS.map((g) => ({ ...g, rows: pages.flatMap((p, i) => (p.from === g.from ? [i] : [])) })).filter((g) => g.rows.length);
  return (
    <Select items={names.map((label, i) => ({ value: String(i), label }))} value={String(value)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger size="sm" aria-label="Page" className={cn("min-w-0", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" className="w-max min-w-(--anchor-width) max-w-80">
        {groups.map((g) => (
          <SelectGroup key={g.from}>
            {groups.length > 1 ? <SelectLabel>{g.label}</SelectLabel> : null}
            {g.rows.map((i) => (
              <SelectItem key={i} value={String(i)}>
                {names[i]}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
