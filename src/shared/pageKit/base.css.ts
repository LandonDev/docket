/**
 * The house styles for bare tags (round seven, part K, slice 1): what a free page's h1, p, table, pre, ul, dl,
 * figure and the rest look like when the thread wrote no CSS for them, in Docket's look (docs/DESIGN.md's type
 * scale, its 4px grid and radius ladder, the transcript's table and code block, the theme's variables).
 *
 * Every rule sits in one cascade layer and every selector in `:where()`, so it weighs nothing: any rule a page
 * writes wins, unlayered or in a layer of its own declared later. `<html data-kit="off">` turns them all off,
 * for a page that is a mock of a screen and wants the browser's defaults.
 */

/** The layer's name; a page that wants to order its own layers around it can name it. */
export const HOUSE_LAYER = 'tc-house'

/** The scope every rule hangs from: nothing applies under `<html data-kit="off">`, nor on a kit page
 *  (`data-kit="1"`), which brings its own styles. */
const ON = ':where(:root:not([data-kit]))'

/** `[selectors, declarations]`: each selector list is wrapped in `:where()` under the scope. */
const RULES: ReadonlyArray<readonly [string, string]> = [
  ['body', 'font-variant-numeric:tabular-nums'],
  // Headings: weight and ink make the order; one 16px title, then 14px.
  ['h1', 'font-size:var(--text-title,16px);line-height:var(--leading-title,24px);font-weight:600;letter-spacing:-0.01em;margin:40px 0 12px;text-wrap:balance'],
  ['h2', 'font-size:var(--text-base,14px);line-height:var(--leading-base,22px);font-weight:600;margin:24px 0 8px;text-wrap:balance'],
  ['h3,h4,h5,h6', 'font-size:var(--text-base,14px);line-height:var(--leading-base,22px);font-weight:500;margin:16px 0 4px'],
  ['h1,h2,h3,h4,h5,h6', 'color:var(--foreground)'],
  // Blocks sit 16px apart; the first heading and the last block take no outer space.
  ['p,ul,ol,dl,pre,table,figure,blockquote,details', 'margin:0 0 16px'],
  ['h1:first-child,h2:first-child,h3:first-child,h4:first-child,h5:first-child,h6:first-child', 'margin-top:0'],
  ['p:last-child,ul:last-child,ol:last-child,dl:last-child,pre:last-child,table:last-child,figure:last-child,blockquote:last-child,details:last-child', 'margin-bottom:0'],
  ['p', 'max-width:68ch;text-wrap:pretty'],
  ['ul,ol', 'padding-inline-start:20px'],
  ['li+li', 'margin-top:4px'],
  ['li::marker', 'color:var(--muted-foreground)'],
  ['strong,b', 'font-weight:600'],
  ['small', 'font-size:var(--text-xs,12px);line-height:var(--leading-xs,16px)'],
  ['a', 'color:var(--link);text-decoration-line:underline;text-decoration-color:color-mix(in srgb,var(--link) 40%,transparent);text-underline-offset:3px'],
  ['mark', 'background:color-mix(in srgb,var(--warning) 22%,transparent);color:inherit;border-radius:2px'],
  // Code is the mono face one size below its text; inline on the muted fill, a block on the card.
  ['code,kbd,samp', 'font-family:var(--font-mono);font-size:var(--text-sm,13px)'],
  ['small code,figcaption code,th code,caption code', 'font-size:var(--text-xs,12px)'],
  // The chip only in running text: a page that sets its code apart as a block keeps it bare.
  [':is(p,li,dd,dt,td,th,figcaption,blockquote,h1,h2,h3,h4,h5,h6,summary)>code:not([class],[style])', 'background:var(--muted);border-radius:var(--radius-sm,4px);padding:1px 4px'],
  ['kbd', 'font-size:var(--text-xs,12px);border:1px solid var(--border);border-radius:var(--radius-sm,4px);padding:0 4px'],
  ['pre', 'background:var(--card);border:1px solid var(--border);border-radius:var(--radius,8px);padding:12px;overflow-x:auto;font-family:var(--font-mono);font-size:var(--text-sm,13px);line-height:var(--leading-sm,20px);tab-size:2'],
  ['pre code', 'background:none;padding:0;border-radius:0;font-size:inherit'],
  // The app's flat table: hairline rows, a quiet header with no fill, first and last columns on the page's edge.
  ['table', 'width:100%;border-collapse:collapse;font-size:var(--text-sm,13px);line-height:var(--leading-sm,20px)'],
  ['th,td', 'padding:10px 12px;text-align:start;vertical-align:middle'],
  ['th:first-child,td:first-child', 'padding-inline-start:0'],
  ['th:last-child,td:last-child', 'padding-inline-end:0'],
  ['th', 'font-size:var(--text-xs,12px);line-height:var(--leading-xs,16px);font-weight:500;color:var(--muted-foreground);white-space:nowrap;padding-block:8px'],
  ['tr', 'border-bottom:1px solid var(--border)'],
  ['tbody tr:last-child', 'border-bottom:0'],
  ['tfoot', 'border-top:1px solid var(--border);font-weight:500'],
  ['caption', 'caption-side:bottom;text-align:start;margin-top:8px;font-size:var(--text-xs,12px);line-height:var(--leading-xs,16px);color:var(--muted-foreground)'],
  // Facts: names in muted ink as wide as the longest, values on their own edge.
  // Only a list of bare name and value pairs is laid out; a page that groups its pairs keeps its own layout.
  ['dl:not(:has(>:not(dt,dd)))', 'display:grid;grid-template-columns:fit-content(40%) minmax(0,1fr);gap:4px 16px;font-size:var(--text-sm,13px);line-height:var(--leading-sm,20px)'],
  ['dt', 'color:var(--muted-foreground)'],
  ['dd', 'margin:0;min-width:0'],
  ['blockquote', 'padding-inline-start:12px;border-inline-start:2px solid var(--border);color:var(--muted-foreground);margin-inline:0'],
  ['hr', 'border:0;border-top:1px solid var(--border);margin:24px 0'],
  ['img,video,canvas,svg', 'max-width:100%'],
  ['img,video', 'height:auto'],
  ['figure img,figure video', 'display:block;border-radius:var(--radius,8px);outline:1px solid var(--image-outline);outline-offset:-1px'],
  ['figcaption', 'margin-top:8px;font-size:var(--text-xs,12px);line-height:var(--leading-xs,16px);color:var(--muted-foreground);max-width:68ch'],
  ['summary', 'cursor:pointer;font-weight:500'],
  ['summary::marker', 'color:var(--muted-foreground)'],
  ['details[open]>summary', 'margin-bottom:8px'],
  ['button,input,select,textarea', 'font:inherit;color:inherit;letter-spacing:inherit'],
  ['::selection', 'background:color-mix(in srgb,var(--accent) 30%,transparent)'],
  [':focus-visible', 'outline:2px solid var(--ring);outline-offset:2px']
]

/** The stylesheet the host puts in every page it stores or previews, after the theme. */
export const HOUSE_CSS = `@layer ${HOUSE_LAYER}{${RULES.map(([selectors, body]) =>
  // A pseudo-element cannot sit inside :where(); it follows the wrapped selector.
  selectors
    // A comma inside parentheses (`:not(dt,dd)`) is part of one selector.
    .split(/,(?![^()]*\))/)
    .map((selector) => {
      const pseudo = /::[a-z-]+$/.exec(selector)?.[0] ?? ''
      const base = selector.slice(0, selector.length - pseudo.length)
      return base ? `${ON} :where(${base})${pseudo}` : `${ON} ${pseudo}`
    })
    .join(',') + `{${body}}`
).join('')}}`
