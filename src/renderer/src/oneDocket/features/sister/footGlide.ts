import { cubicBezier, DUR, EASE_DRAWER, EASE_OUT } from "../../../lib/ease";
import { reducedMotion } from "../../../lib/motion";

/**
 * Her page's own scrolling, on the values the transcript scrolls by (docs/DESIGN.md "Motion values": a scroll glide
 * is `DUR.drawer` on `EASE_OUT`, the park on send `DUR.drawer` on `EASE_DRAWER`, a glide longer than 2.5 screens
 * starts that far short; surfaces/AgentTranscript.tsx `GLIDE`, `PARK`). The transcript's engine is part of its row
 * window and cannot be lent, so the values are shared and this is the small glide her one scroller needs: to the
 * page's foot while her reads land, his question to the pane's top when he sends it, and back to it when her words
 * begin. The place it goes is read again each frame, so a foot that moves is followed without a new start. His hand
 * ends it at once (`stopGlide`: a wheel, a touch, a key, a press on the bar). Under reduced motion, or with nothing
 * laid out to glide over, the page is there in the same pass.
 */
export type GlideMotion = { ms: number; curve: (t: number) => number };
/** Following her reads, and a jump back to his question. */
export const GLIDE: GlideMotion = { ms: DUR.drawer * 1000, curve: cubicBezier(EASE_OUT) };
/** His question riding to the pane's top on a send. */
export const PARK: GlideMotion = { ms: DUR.drawer * 1000, curve: cubicBezier(EASE_DRAWER) };
/** A glide never travels more than this many panes: from farther it starts this far short, as every long jump does. */
const MAX_GLIDE_VIEWPORTS = 2.5;
/** What a row keeps over it at the pane's top: a jump's 12px (`scroll-mt-3`). */
const ROW_TOP_PX = 12;

type Glide = { frame: number; from: number; start: number; motion: GlideMotion; to: () => number };
const glides = new WeakMap<HTMLElement, Glide>();

export const gliding = (el: HTMLElement): boolean => glides.has(el);

export function stopGlide(el: HTMLElement): void {
  const glide = glides.get(el);
  if (glide) cancelAnimationFrame(glide.frame);
  glides.delete(el);
}

const footOf = (el: HTMLElement): number => el.scrollHeight - el.clientHeight;
const within = (el: HTMLElement, to: number): number => Math.max(0, Math.min(to, footOf(el)));

/** Glides the scroller to `to()` on `motion`. One under way on the same motion takes the new place and keeps its clock. */
function glide(el: HTMLElement, to: () => number, motion: GlideMotion): void {
  if (reducedMotion() || el.clientHeight === 0 || typeof requestAnimationFrame !== "function") {
    stopGlide(el);
    el.scrollTop = to();
    return;
  }
  const under = glides.get(el);
  if (under && under.motion === motion) {
    under.to = to;
    return;
  }
  stopGlide(el);
  const target = within(el, to());
  const cap = MAX_GLIDE_VIEWPORTS * el.clientHeight;
  if (Math.abs(target - el.scrollTop) > cap) el.scrollTop = target + Math.sign(el.scrollTop - target) * cap;
  const state: Glide = { frame: 0, from: el.scrollTop, start: performance.now(), motion, to };
  const step = (now: number): void => {
    const t = Math.min(1, Math.max(0, now - state.start) / motion.ms);
    const end = within(el, state.to());
    el.scrollTop = state.from + (end - state.from) * motion.curve(t);
    if (t >= 1) {
      glides.delete(el);
      return;
    }
    state.frame = requestAnimationFrame(step);
  };
  state.frame = requestAnimationFrame(step);
  glides.set(el, state);
}

/** To the page's foot, wherever it goes: her reads landing (`GLIDE`), or his question on its runway (`PARK`). */
export function glideToFoot(el: HTMLElement, motion: GlideMotion = GLIDE): void {
  // With nothing laid out the foot is the whole height, as a scroller set past its end rests there.
  glide(el, () => (el.clientHeight === 0 ? el.scrollHeight : footOf(el)), motion);
}

/** A row's head to the pane's top, where a jump puts it. */
export function glideToRow(el: HTMLElement, row: HTMLElement): void {
  glide(el, () => el.scrollTop + row.getBoundingClientRect().top - el.getBoundingClientRect().top - ROW_TOP_PX, GLIDE);
}
