/**
 * What main and a window's page share of the window watch (src/main/windowWatch.ts,
 * docs/agents/renderer-over-time.md "A window that stops answering").
 */

/** Main's pulse to a window's page, and the page's answer (the preload's own, src/preload/index.ts). */
export const WINDOW_PULSE = 'window:pulse'
export const WINDOW_PULSE_ACK = 'window:pulse-ack'

/** The most a page says of itself with a pulse. */
export const PULSE_WORDS_MAX = 600

/** Words for a log line: ids, methods and numbers pass, anything else reads as `_`, so no title or text gets in. */
export function safeWords(text: unknown, max = PULSE_WORDS_MAX): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[^A-Za-z0-9:_\-.,=@/+%()[\]|;# ]/g, '_')
    .trim()
    .slice(0, max)
}

/**
 * What lies in or over a page, as that page says it: run in the page by main with `executeJavaScript`, only at a
 * reload, a quit or a hang's record, so it costs nothing until then. Tags, roles and boxes only: never text, a
 * title or an address.
 *
 * It is text, not a function turned to text: the bundler wraps a function's inner functions in a helper of its own
 * (`keepNames`), which the page does not have, so a probe made with `toString()` threw in every built app and passed
 * every test. The page runs exactly these characters.
 */
export const PAGE_PROBE = `(function () {
  var box = function (el) {
    var r = el.getBoundingClientRect();
    return Math.round(r.left) + "," + Math.round(r.top) + "," + Math.round(r.width) + "x" + Math.round(r.height);
  };
  var name = function (el) {
    var style = getComputedStyle(el);
    var said = [el.tagName.toLowerCase()];
    var keys = ["role", "data-slot", "data-state"];
    for (var i = 0; i < keys.length; i++) {
      var value = el.getAttribute(keys[i]);
      if (value) said.push((keys[i] === "role" ? "role" : keys[i].slice(5)) + ":" + value.slice(0, 24));
    }
    if (style.position === "fixed") said.push("fixed");
    if (style.zIndex !== "auto") said.push("z:" + style.zIndex);
    return said.join(".") + "@" + box(el);
  };
  var all = function (selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector));
  };
  var boxes = function (selector) {
    return all(selector).slice(0, 6).map(box).join(";");
  };
  var width = window.innerWidth;
  var height = window.innerHeight;
  var points = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  var top = [];
  for (var p = 0; p < points.length; p++) {
    var el = typeof document.elementFromPoint === "function" ? document.elementFromPoint(Math.round(width * points[p][0]), Math.round(height * points[p][1])) : null;
    var on = el ? name(el) : "none";
    if (top.indexOf(on) < 0) top.push(on);
  }
  var body = document.body;
  var active = document.activeElement;
  var hidden = Array.prototype.slice.call(body.children).filter(function (child) {
    return child.getAttribute("aria-hidden") === "true";
  }).length;
  return [
    "size=" + width + "x" + height,
    "modal=" + all('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]').length,
    "inert=" + all("[inert]").length,
    "hidden=" + hidden,
    "pointer=" + getComputedStyle(body).pointerEvents + "/" + getComputedStyle(document.documentElement).pointerEvents,
    "scroll=" + getComputedStyle(body).overflow + "/" + getComputedStyle(document.documentElement).overflow,
    "busy=" + all('[aria-busy="true"]').length,
    "webviews=" + all("webview").length + "[" + boxes("webview") + "]",
    "iframes=" + all("iframe").length + "[" + boxes("iframe") + "]",
    "focus=" + (active ? active.tagName.toLowerCase() : "none"),
    "seen=" + document.visibilityState,
    "top=" + top.join("|")
  ].join(" ");
})()`
