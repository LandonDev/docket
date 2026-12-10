/** The React Compiler guard of scripts/check-bundle-size.ts: a lowercase component binding the compiler inlined into
 *  a JSX tag (`jsx("current")`) mounts an empty DOM element only the built bundle shows. The bundleMap plugin
 *  (electron.vite.config.ts) reads each renderer chunk with it before the minifier renames `jsx`, and
 *  out/bundle-map.json carries what it found. */

/** Every HTML and SVG element name, lower-cased (SVG is matched case-insensitively,
 *  so `foreignObject` and `linearGradient` pass). */
export const KNOWN_TAGS = new Set(
  (
    // HTML
    'a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col ' +
    'colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 ' +
    'h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta ' +
    'meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search ' +
    'section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead ' +
    'time title tr track u ul var video wbr ' +
    // SVG
    'svg animate animatemotion animatetransform circle clippath defs desc ellipse feblend fecolormatrix ' +
    'fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight fedropshadow ' +
    'feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology feoffset ' +
    'fepointlight fespecularlighting fespotlight fetile feturbulence filter foreignobject g image line lineargradient ' +
    'marker mask metadata mpath path pattern polygon polyline radialgradient rect set stop switch symbol text textpath ' +
    'tspan use view ' +
    // MathML roots KaTeX renders
    'math semantics mrow mi mn mo ms mtext annotation ' +
    // Vendor: parse5's fragment parser makes a placeholder node with createElement("documentmock").
    'documentmock ' +
    // Electron's guest page: a live Office file's `<webview>`, made by document.createElement (work/office/live/layer.ts).
    'webview'
  ).split(' ')
)

const TAG_CALL = /\b(?:jsxs?|createElement)\("([^"]+)"/g

/** The string tags in `source` that are neither a known element nor a custom
 *  element (a name with a dash). A name with a namespace prefix (pdf.js's own
 *  `svgFactory.createElement("svg:line")`) is a DOM call, never JSX: a
 *  component binding cannot hold a colon. */
export function badJsxTags(source: string): string[] {
  const bad = new Set<string>()
  for (const [, tag] of source.matchAll(TAG_CALL)) {
    if (!tag.includes('-') && !tag.includes(':') && !KNOWN_TAGS.has(tag.toLowerCase())) bad.add(tag)
  }
  return [...bad]
}
