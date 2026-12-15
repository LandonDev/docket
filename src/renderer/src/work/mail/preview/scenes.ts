import { join } from "node:path";
import type { Chromium, Page } from "work-kit/mail/proof";

/**
 * The review shots of Mail: one scene for each surface the design names, each
 * shot dark and light, at 1280 by 800 and 640 by 800. A scene is an address
 * (the fixture client's settings) and what to do once the page stands.
 */

export interface Scene {
  name: string;
  /** Added to the page's address. */
  query?: string;
  /** Runs once the list has drawn, to open what the scene shows. */
  set?: (page: Page) => Promise<void>;
  /** True once the scene has settled and can be shot. */
  ready?: string;
}

/** Every mail frame on the page has been measured and shown, and every picture it may show has landed. */
const FRAMES = `[...document.querySelectorAll("iframe[data-mail]")]`;
const FRAMES_SHOWN = `${FRAMES}.length > 0 && ${FRAMES}.every((f) => f.classList.contains("opacity-100"))`;
/** Every picture among a mail's files shows itself in its chip's tile (the reader fetches them as the mail opens). */
const TILES_READY = `[...document.querySelectorAll("[data-mail-pane] button[aria-label^='View ']")].every((b) => b.querySelector("img"))`;
const FRAMES_READY = `${FRAMES_SHOWN} && ${FRAMES}.every((f) => !f.contentDocument.querySelector("img[data-pic-held]")) && ${TILES_READY}`;
/** A real click on the first element the selector finds, once it is there. */
const press = (selector: string) => async (page: Page) => {
  await page.until(`document.querySelector(${JSON.stringify(selector)})`, selector);
  // The thread is still settling as its frames are measured: press where the control comes to rest.
  await page.until(FRAMES_SHOWN.replace(".length > 0 &&", ".length >= 0 &&"), "the frames");
  await page.wait(250);
  await page.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`);
  const at = await page.centre(selector);
  if (at) await page.click(at.x, at.y);
};
const then =
  (...steps: ((page: Page) => Promise<void>)[]) =>
  async (page: Page) => {
    for (const step of steps) await step(page);
  };
/** The draft with a link and a chip (`?links=1`), opened in the full composer. */
const draftOpen = async (page: Page) => {
  await page.eval(`window.__mail.compose({ open: { kind: "row", id: "c-links" }, full: true })`);
  await page.until(`document.querySelector("[aria-label=Compose] [data-guest-chip]")`, "the draft");
};
const POPOVER = `document.querySelector("[data-mail-link-popover][data-open]")`;
/** A row of the list, and the list once its rows have drawn. */
const ROW = "[data-mail-list] [role=option]";
const ROWS = `document.querySelectorAll(${JSON.stringify(ROW)}).length > 5`;
/** The pointer over an element, so a row shows what it shows under it. */
function hover(selector: string) {
  return async (page: Page) => {
    await page.until(`document.querySelector(${JSON.stringify(selector)})`, selector);
    const at = await page.centre(selector);
    if (at) await page.hover(at.x, at.y);
  };
}
/** A real click, with the mod key held, on the nth row: it ticks the row. */
function tick(n: number) {
  return async (page: Page) => {
    const at = await page.centre(`${ROW}:nth-of-type(${n})`);
    if (at) await page.click(at.x, at.y, { meta: true });
    await page.wait(60);
  };
}
/** Words typed into the search field with real keys. */
function typed(text: string) {
  return async (page: Page) => {
    // The rows are on the page a moment before the page's key listener is: a person is never that quick.
    await page.wait(150);
    await page.press("/");
    await page.until(`document.activeElement?.getAttribute("aria-label") === "Search mail"`, "the search field");
    await page.type(text);
  };
}
/** A real click on the first element under `selector` whose words are exactly `text`. */
function pressText(selector: string, text: string) {
  const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`;
  return async (page: Page) => {
    await page.until(find, `${text} in ${selector}`);
    await page.wait(400);
    const at = await page.eval<{ x: number; y: number }>(`(() => { const r = ${find}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
    await page.click(at.x, at.y);
  };
}
/** A real click on the first element under `selector` whose words start with `text` (a menu row with its time after). */
function pressLead(selector: string, text: string) {
  const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.trim().startsWith(${JSON.stringify(text)}))`;
  return async (page: Page) => {
    await page.until(find, `${text} in ${selector}`);
    await page.wait(400);
    const at = await page.eval<{ x: number; y: number }>(`(() => { const r = ${find}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
    await page.click(at.x, at.y);
  };
}
/** A real key, once the page's key listener is there. */
function keyed(key: string, modifiers: { shift?: boolean } = {}) {
  return async (page: Page) => {
    await page.wait(150);
    await page.press(key, modifiers);
  };
}
const opened = (id: string) => async (page: Page) => {
  await page.eval(`window.__mail.open(${JSON.stringify(id)})`);
  await page.until(`document.querySelector("[data-mail-pane] h2")`, "the thread's subject");
};

/** The preset the Send later scenes press: tomorrow morning is offered at every hour of the day. */
const SCHEDULE_PRESET = "Tomorrow morning";

export const SCENES: Scene[] = [
  { name: "reader-designed", set: opened("c-receipt"), ready: FRAMES_READY },
  { name: "reader-pictures-held", query: "pictures=ask", set: opened("c-newsletter"), ready: FRAMES_SHOWN },
  { name: "reader-details", set: then(opened("c-receipt"), press("[data-mail-pane] [data-slot=popover-trigger]")), ready: `${FRAMES_READY} && document.querySelector("[data-slot=popover-content]")` },
  { name: "reader-more", set: then(opened("c-invoice"), press("[data-mail-pane] button[aria-label=More]")), ready: `document.querySelector("[role=menu]")` },
  { name: "reader-message-menu", set: then(opened("c-invoice"), press("[data-mail-pane] button[aria-label^='More for']")), ready: `document.querySelector("[role=menu]")` },
  { name: "viewer", set: then(opened("c-bios"), press("[data-mail-pane] button[aria-label^='View ana-portrait']")), ready: `document.querySelector("[role=dialog] img")` },
  { name: "thread", set: opened("c-invoice"), ready: FRAMES_READY },
  { name: "thread-six", set: opened("c-sitemap"), ready: FRAMES_READY },
  { name: "reader-files", set: opened("c-bios"), ready: `document.querySelector("[data-mail-pane] button[aria-label^='View ']") && ${TILES_READY}` },
  { name: "reader-plain-quotes", set: opened("c-frontdesk") },
  { name: "reader-inline", set: opened("c-logo"), ready: FRAMES_READY },
  { name: "reader-arabic", set: opened("c-arabic"), ready: FRAMES_READY },
  { name: "reply", set: then(opened("c-invoice"), press("[data-mail-pane] button.mail-reply-row")), ready: `document.querySelector("[aria-label=Compose] .tiptap")` },
  { name: "new-mail", set: async (page) => void (await page.eval(`window.__mail.compose({ open: { kind: "new" }, full: true })`)), ready: `document.querySelector("[aria-label=Compose] .tiptap")` },
  // A new mail's From in one job's Mail (the job's account) and in the whole session's (the kit's rule), on made-up addresses.
  ...["purdue", "unify", "all"].map((job) => ({ name: `new-mail-job-${job}`, query: `job=${job}`, set: async (page: Page) => void (await page.eval(`window.__mail.compose({ open: { kind: "new" }, full: true })`)), ready: `document.querySelector("[aria-label=Compose] .tiptap")` })),
  { name: "held-draft", set: async (page) => void (await page.eval(`window.__mail.compose({ open: { kind: "row", id: "c-held" }, full: true })`)), ready: `document.querySelector("[aria-label=Compose] .tiptap")` },
  {
    name: "held-sending",
    set: then(
      async (page) => void (await page.eval(`window.__mail.compose({ open: { kind: "row", id: "c-held" }, full: true })`)),
      pressText("[aria-label=Compose] button", "Send"),
      // The draft speaks of an attachment and carries none, so Send asks once; this is the answer.
      pressText("[role=dialog] button", "Send"),
    ),
    ready: `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Undo") && document.body.textContent.includes("Sending to")`,
  },
  { name: "settings", query: "page=settings", ready: `[...document.querySelectorAll("h2")].some((h) => h.textContent === "Mail") && document.querySelectorAll("h3").length === 4` },
  { name: "settings-signature", query: "page=settings", set: press("section:nth-of-type(3) button.group\\/row"), ready: `document.querySelector("[role=dialog] .tiptap")` },
  { name: "settings-account", query: "page=settings", set: press("section:nth-of-type(4) button.group\\/row"), ready: `document.querySelector("[role=dialog]")` },
  { name: "invite-file", query: "ics=1&box=inbox&open=c-invite", ready: `${FRAMES_READY} && document.querySelector("section[aria-label=Invitation]")?.textContent.includes("Google Meet") && !document.body.textContent.includes("invite.ics")` },
  { name: "invite", query: "box=inbox&open=c-invite", ready: `${FRAMES_READY} && document.querySelector("section[aria-label=Invitation]")` },
  { name: "list", ready: ROWS },
  { name: "list-two-lines", query: "density=two", ready: ROWS },
  { name: "list-open", set: opened("c-invoice"), ready: FRAMES_READY },
  { name: "list-hover", set: hover(`${ROW}:nth-of-type(3)`), ready: ROWS },
  { name: "list-selected", set: then(tick(4), tick(6), tick(9)), ready: `document.querySelector("[data-mail-list]").textContent.includes("3 selected")` },
  { name: "list-menu", set: press("[data-mail-list] button[aria-haspopup=menu]"), ready: `document.querySelector("[role=menu]")` },
  { name: "list-search", set: typed("from:marisol has:attachment"), ready: `document.querySelector("[role=listbox][aria-label='Search results']")` },
  { name: "list-search-hint", set: typed("invoice ha"), ready: `[...document.querySelectorAll("[data-mail-list] button")].some((b) => b.textContent === "has:attachment")` },
  { name: "list-trash", query: "box=trash", set: opened("c-trashed"), ready: `document.querySelector("[data-mail-pane] h2")` },
  { name: "list-snoozed", query: "box=snoozed", ready: `document.querySelector(${JSON.stringify(ROW)})` },
  { name: "list-waiting", query: "box=waiting", ready: `document.querySelector(${JSON.stringify(ROW)})` },
  { name: "list-waiting-hover", query: "box=waiting", set: hover(`${ROW}:nth-of-type(2)`), ready: `document.querySelector("[data-mail-list] [aria-label='Draft a nudge']")` },
  { name: "list-waiting-empty", query: "box=waiting&waits=0", ready: `document.querySelector("[data-mail-list]").textContent.includes("Nothing waiting on a reply")` },
  { name: "new-mail-remind", set: then(async (page) => void (await page.eval(`window.__mail.compose({ open: { kind: "new" }, full: true })`)), press("[aria-label='Remind me if there is no reply']")), ready: `document.querySelector("[role=menu]")` },
  { name: "list-drafts", query: "box=drafts", ready: `document.querySelector("[data-mail-list] li")` },
  {
    name: "held-draft-rounds",
    set: then(async (page) => void (await page.eval(`window.__mail.compose({ open: { kind: "row", id: "c-held" }, full: true })`)), pressText("[aria-label=Compose] button", "Round 3")),
    ready: `document.querySelector("[role=menu]")?.textContent.includes("Compare with the first draft")`,
  },
  {
    name: "held-draft-round",
    set: then(async (page) => void (await page.eval(`window.__mail.compose({ open: { kind: "row", id: "c-held" }, full: true })`)), pressText("[aria-label=Compose] button", "Round 3"), pressLead("[role=menuitem]", "Round 2")),
    ready: `document.querySelector("[role=dialog]")?.textContent.includes("Restore this round")`,
  },
  { name: "list-empty", query: "box=scheduled", ready: `document.querySelector("[data-mail-list]").textContent.includes("Nothing scheduled")` },
  // Send later, by real clicks: the menu, the picker with its zone, a reply scheduled for tomorrow morning in its
  // thread's foot, moving it, and the Scheduled list it lands in.
  { name: "send-later-menu", set: then(opened("c-invoice"), press("[data-mail-pane] button.mail-reply-row"), press("[aria-label='More ways to send']")), ready: `document.querySelector("[role=menu]")?.textContent.includes("Pick date and time")` },
  {
    name: "send-later-picker",
    set: then(opened("c-invoice"), press("[data-mail-pane] button.mail-reply-row"), press("[aria-label='More ways to send']"), pressText("[role=menuitem]", "Pick date and time…")),
    ready: `document.querySelector("[data-slot=popover-content] [aria-label='Time zone']") && document.querySelector("[data-slot=popover-content]").textContent.includes("Cancel if they reply first")`,
  },
  {
    name: "scheduled-reply",
    set: then(opened("c-invoice"), press("[data-mail-pane] button.mail-reply-row"), press("[aria-label='More ways to send']"), pressLead("[role=menuitem]", SCHEDULE_PRESET)),
    ready: `[...document.querySelectorAll("[data-mail-pane] button")].some((b) => b.textContent.trim() === "Cancel send") && [...document.querySelectorAll("[data-mail-pane] button")].some((b) => b.textContent.trim() === "Send now")`,
  },
  {
    name: "scheduled-move",
    set: then(opened("c-invoice"), press("[data-mail-pane] button.mail-reply-row"), press("[aria-label='More ways to send']"), pressLead("[role=menuitem]", SCHEDULE_PRESET), press("[data-mail-pane] button[aria-label^='Scheduled for']")),
    ready: `[...document.querySelectorAll("[data-slot=popover-content] button")].some((b) => b.textContent.trim() === "Move")`,
  },
  {
    name: "scheduled-list",
    set: then(
      opened("c-invoice"),
      press("[data-mail-pane] button.mail-reply-row"),
      press("[aria-label='More ways to send']"),
      pressLead("[role=menuitem]", SCHEDULE_PRESET),
      press("[data-mail-list] button[aria-haspopup=menu]"),
      pressLead("[role=menuitem]", "Scheduled"),
    ),
    ready: `document.querySelector("[data-mail-list] ul[aria-label=Scheduled] li")`,
  },
  { name: "keys", set: keyed("?", { shift: true }), ready: `document.querySelector("[role=dialog]")?.textContent.includes("Keyboard shortcuts")` },
  { name: "snooze", set: then(opened("c-invoice"), keyed("b")), ready: `document.querySelector("[role=dialog]")?.textContent.includes("Snooze until")` },
  { name: "loading", query: "late=1" },
  // A link in a draft and a guest link's chip, each pressed: their popover under them, on the popover layer.
  { name: "draft-link", query: "links=1", set: then(draftOpen, press("[aria-label=Compose] .tiptap a")), ready: POPOVER },
  { name: "draft-link-edit", query: "links=1", set: then(draftOpen, press("[aria-label=Compose] .tiptap a"), press("[data-mail-link-popover] button[aria-label='Edit link']")), ready: `${POPOVER} && document.querySelector("[data-mail-link-popover] input[aria-label=Address]")` },
  { name: "draft-chip", query: "links=1", set: then(draftOpen, press("[aria-label=Compose] [data-guest-chip]")), ready: `${POPOVER} && document.querySelector("[data-mail-link-popover]").textContent.includes("Ken Ito")` },
];

const SIZES: [number, number][] = [
  [1280, 800],
  [640, 800],
];

export async function shoot(browser: Chromium, url: string, scene: Scene, dir: string): Promise<void> {
  for (const theme of ["dark", "light"] as const) {
    for (const [width, height] of SIZES) {
      const page = await browser.page(width, height);
      const name = `${scene.name}.${theme}.${width}`;
      try {
        await page.goto(`${url}?theme=${theme}${scene.query ? `&${scene.query}` : ""}`);
        if (scene.name !== "loading" && !scene.query?.includes("page=") && !scene.query?.includes("box=")) await page.until(`document.querySelector(${JSON.stringify(ROW)})`, "the list");
        await scene.set?.(page);
        if (scene.ready) await page.until(scene.ready, `${scene.name} to settle`);
        // Pictures land a turn after their frame; a shot waits for them.
        await page.wait(scene.name === "loading" ? 60 : 500);
        await page.shot(join(dir, `${name}.png`));
      } catch (error) {
        // One scene that does not settle costs its own picture, never the rest of the run.
        console.error(`no shot of ${name}: ${error instanceof Error ? error.message : String(error)}`);
        // What the page said last, so a scene that broke says why.
        for (const line of page.console.slice(-4)) console.error(`  ${line.slice(0, 300)}`);
      } finally {
        await page.send("Page.close").catch(() => {});
      }
    }
  }
}
