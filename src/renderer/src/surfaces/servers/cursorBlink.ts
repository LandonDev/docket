import type { Terminal } from "@xterm/xterm";
import { modOrCtrl } from "../../lib/keys";

const HALF_MS = 500;
/** The rules of xterm's own three blinks, at their middle, under an attribute in place of an animation. */
const RULES = `
.xterm[data-cursor] .xterm-cursor-blink { animation: none !important; }
.xterm[data-cursor="off"] .xterm-focus .xterm-cursor-blink { box-shadow: none !important; border-bottom-style: hidden !important; }
.xterm[data-cursor="off"] .xterm-focus .xterm-cursor-blink.xterm-cursor-block { background-color: inherit !important; color: inherit !important; }`;

/**
 * Blinks the cursor by a timer. xterm does it with an endless animation, for which Chrome draws every frame of an idle
 * window and, with a frame always asked for, holds what a socket brings after a key until the next one: each echo came
 * a frame late. The look is the same: half a second each way, and whole while anything is drawn.
 */
export function blinkByTimer(term: Pick<Terminal, "element" | "textarea" | "onRender">): () => void {
  const el = term.element!;
  const style = document.createElement("style");
  style.textContent = RULES;
  el.append(style);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (to: "on" | "off"): void => {
    if (el.dataset.cursor !== to) el.dataset.cursor = to;
  };
  const turn = (): void => {
    if (!el.querySelector(".xterm-focus .xterm-cursor-blink")) return show("on");
    show(el.dataset.cursor === "on" ? "off" : "on");
    timer = setTimeout(turn, HALF_MS);
  };
  const again = (): void => {
    clearTimeout(timer);
    show("on");
    timer = setTimeout(turn, HALF_MS);
  };
  // xterm sends a capital at its keypress and lets the browser type it into the hidden field as well, which asks for a frame
  const sent = (event: KeyboardEvent): void => {
    if (/^[a-z]$/i.test(event.key) && !modOrCtrl(event) && !event.altKey) event.preventDefault();
  };
  const drawn = term.onRender(again);
  el.addEventListener("focusin", again);
  term.textarea?.addEventListener("keypress", sent);
  again();
  return () => {
    clearTimeout(timer);
    drawn.dispose();
    el.removeEventListener("focusin", again);
    term.textarea?.removeEventListener("keypress", sent);
    style.remove();
  };
}
