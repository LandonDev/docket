import { useEffect, useRef, useState } from "react";
import type { GuestPicture } from "@shared/work/guestResource";
import { OpenFailed, type Opened, type Session } from "./session";

/**
 * A page or picture set shared from Resources (docs/agents/resources.md "Share"), read only. The host drew it: a page
 * is the kit's own markup, made again from its parts and sealed; a set is its pictures with their labels and
 * captions, every one inline. Nothing here asks for anything more, runs anything of the page's own or links
 * anywhere of his. The link is asked again every 30 seconds and when the window comes forward, so a link revoked or
 * ended leaves the page for the end at once, and a page he changed shows its new drawing.
 */
export function ResourcePage({ session, opened, onGone }: { session: Session; opened: Opened; onGone(): void }) {
  const [now, setNow] = useState(opened);
  useEffect(() => {
    let live = true;
    const ask = (): void =>
      void session.refresh().then(
        (o) => live && setNow(o),
        // Gone: revoked, ended or no longer shareable. Anything else keeps what is shown.
        (err: unknown) => live && err instanceof OpenFailed && err.why === "gone" && onGone(),
      );
    const timer = setInterval(ask, 30_000);
    const back = (): void => void (document.visibilityState === "visible" && ask());
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [session, onGone]);
  return now.kind === "pictures" ? <Pictures pictures={now.pictures ?? []} /> : <KitPage html={now.html ?? ""} />;
}

/** Elements a kit page never has; dropped again here whatever the host sent. */
const NEVER = "script,iframe,frame,object,embed,link,meta,base,form,input,button,textarea,select,template,noscript,math";
/** What a kit mark's drawing is made of (a callout's icon): shapes only, nothing that loads or moves. */
const SHAPES = new Set(["svg", "path", "circle", "line", "polyline", "polygon", "rect", "ellipse", "g"]);

/**
 * A kit page's sealed markup: parsed inert, its own stylesheet and body put in a shadow root, so the kit's classes
 * meet the guest page's theme variables and nothing of the guest page's own styles. No script, frame, form or
 * handler goes in, and a link goes only to a web address, opened apart from this page.
 */
export function kitFragment(html: string): { css: string; body: DocumentFragment } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const css = [...doc.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
  for (const el of doc.body.querySelectorAll(NEVER)) el.remove();
  for (const el of doc.body.querySelectorAll("svg *")) if (!SHAPES.has(el.localName)) el.remove();
  for (const el of doc.body.querySelectorAll("*")) {
    // A style attribute stays: the kit sets its bars' and pictures' sizes through it, and a style reaches nothing under the page's policy.
    for (const a of [...el.attributes]) if (/^on/i.test(a.name) || a.name === "srcset" || (/href$/i.test(a.name) && !(el instanceof HTMLAnchorElement))) el.removeAttribute(a.name);
    if (el instanceof HTMLImageElement && !/^data:image\/(png|jpeg|gif|webp|avif);base64,/i.test(el.getAttribute("src") ?? "")) el.remove();
    if (el instanceof HTMLAnchorElement) {
      if (!/^https?:\/\//i.test(el.getAttribute("href") ?? "")) el.removeAttribute("href");
      else {
        el.target = "_blank";
        el.rel = "noopener noreferrer";
      }
    }
  }
  const body = document.createDocumentFragment();
  body.append(...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
  return { css, body };
}

function KitPage({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const { css, body } = kitFragment(html);
    const style = document.createElement("style");
    style.textContent = css;
    root.replaceChildren(style, body);
  }, [html]);
  return (
    <article data-guest-page className="mx-auto w-full max-w-[816px] px-4 pt-6 pb-10 sm:px-8">
      <div ref={host} />
    </article>
  );
}

function Pictures({ pictures }: { pictures: GuestPicture[] }) {
  if (!pictures.length) return <p className="mx-auto w-full max-w-[816px] px-4 pt-6 text-sm text-muted-foreground sm:px-8">No pictures.</p>;
  return (
    <div data-guest-pictures className="mx-auto grid w-full max-w-[1152px] grid-cols-1 gap-x-6 gap-y-8 px-4 pt-6 pb-10 sm:grid-cols-2 sm:px-8">
      {pictures.map((p, i) => (
        <figure key={i} className="flex min-w-0 flex-col gap-2">
          <img src={p.src} alt={p.label ?? p.caption ?? ""} width={p.w} height={p.h} className="h-auto w-full rounded-md bg-muted outline outline-1 -outline-offset-1 outline-(--border)" />
          {p.label || p.caption ? (
            <figcaption className="flex flex-col">
              {p.label ? <span className="text-sm font-medium">{p.label}</span> : null}
              {p.caption ? <span className="text-sm text-muted-foreground">{p.caption}</span> : null}
            </figcaption>
          ) : null}
        </figure>
      ))}
    </div>
  );
}
