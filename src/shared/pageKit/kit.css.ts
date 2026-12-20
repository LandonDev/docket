/**
 * The kit's stylesheet: the parts of a page as data, drawn in Docket's look. A port to plain CSS of the look he
 * picked (Resources looks, sheet D: `.temp-code/attachments/agiME-DKesdV/shots/look-kit.png`), built there from
 * the app's own Table, Alert and charts. Every value is on docs/DESIGN.md's scales and every colour is a theme
 * variable, so light and dark come free. A part narrows by a container query at 520px, not by the window, so it
 * is right in a side pane too. Class names start `k-`; within one KIT number none is removed or renamed.
 */

export const KIT_CSS = [
  // The page: one column, parts 16px apart; a section heading sits 40px under what came before and 12px over its part.
  '.k-page{container:kit/inline-size;display:flex;flex-direction:column;gap:16px;max-width:768px;margin:0;font-size:14px;line-height:22px;color:var(--foreground);font-variant-numeric:tabular-nums}',
  '.k-page>*{margin:0;min-width:0}',
  '.k-text{display:flex;flex-direction:column;gap:12px;max-width:68ch;text-wrap:pretty}',
  '.k-text>*{margin:0}',
  '.k-text ul,.k-text ol{padding-inline-start:20px}',
  '.k-text li+li{margin-top:4px}',
  '.k-lead{font-size:15px;line-height:24px;max-width:64ch}',
  '.k-page code{font-family:var(--font-mono);font-size:13px;background:var(--muted);border-radius:4px;padding:1px 4px}',
  '.k-page a{color:var(--link);text-decoration-line:underline;text-decoration-color:color-mix(in srgb,var(--link) 40%,transparent);text-underline-offset:3px}',
  '.k-page strong{font-weight:600}',
  '.k-h1{font-size:16px;line-height:24px;font-weight:600;letter-spacing:-0.01em;margin-top:24px;margin-bottom:-4px;text-wrap:balance}',
  '.k-h2{font-size:14px;line-height:22px;font-weight:600;margin-top:8px;margin-bottom:-4px;text-wrap:balance}',
  '.k-page>.k-h1:first-child,.k-page>.k-h2:first-child{margin-top:0}',
  '.k-detail{display:block;margin-top:2px;font-size:13px;line-height:20px;font-weight:400;letter-spacing:0;color:var(--muted-foreground)}',
  '.k-ok{color:var(--success)}.k-warn{color:var(--warning)}.k-bad{color:var(--destructive)}.k-info{color:var(--info)}',
  '.k-cap{margin-top:8px;font-size:12px;line-height:16px;color:var(--muted-foreground);max-width:68ch}',

  // The table: the app's flat table. Hairline rows, a quiet 12px header, numbers on the right edge, the first and
  // last columns on the page's edge; it scrolls inside itself, and a wide one stacks into records when narrow.
  '.k-scroll{overflow-x:auto}',
  '.k-table{width:100%;border-collapse:collapse;font-size:13px;line-height:20px}',
  '.k-table th{height:32px;padding:0 12px;text-align:start;vertical-align:middle;font-size:12px;line-height:16px;font-weight:500;color:var(--muted-foreground);white-space:nowrap;border-bottom:1px solid var(--border)}',
  '.k-table td{height:40px;padding:0 12px;vertical-align:middle;white-space:nowrap;color:var(--muted-foreground)}',
  // The first column may wrap, so a long name never pushes the columns after it out of the frame.
  '.k-table td:first-child{color:var(--foreground);white-space:normal;min-width:96px}',
  '.k-table th:first-child,.k-table td:first-child{padding-inline-start:0}',
  '.k-table th:last-child,.k-table td:last-child{padding-inline-end:0}',
  '.k-table tbody tr+tr{border-top:1px solid var(--border)}',
  '.k-table tfoot td{border-top:1px solid var(--border);font-weight:500;color:var(--foreground)}',
  '.k-table .k-end{text-align:end}',
  '.k-table .k-wrap{white-space:normal;min-width:160px}',
  '.k-table td.k-ok{color:var(--success)}.k-table td.k-warn{color:var(--warning)}.k-table td.k-bad{color:var(--destructive)}.k-table td.k-info{color:var(--info)}',
  '.k-table .k-sub{display:block;font-size:12px;line-height:16px;color:var(--muted-foreground);white-space:normal;font-weight:400}',
  // A table whose rows run to more than one line (a column that wraps, a cell with a line under it): every cell
  // starts on the row's first line, so a short cell is never left floating beside a tall one.
  '.k-long td{height:auto;padding-block:10px;vertical-align:top}',
  // A line under a short figure stays one line; under a name or running text it wraps with it.
  '.k-table td:not(:first-child):not(.k-wrap) .k-sub{white-space:nowrap}',
  '@container kit (max-width:520px){' +
    '.k-stack thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}' +
    '.k-stack,.k-stack tbody,.k-stack tfoot,.k-stack tr{display:block}' +
    '.k-stack tr{padding:8px 0}' +
    '.k-stack td{display:grid;grid-template-columns:96px minmax(0,1fr);column-gap:12px;height:auto;min-width:0;padding:0;white-space:normal;text-align:start}' +
    '.k-stack td.k-end{text-align:start}' +
    '.k-stack td::before{content:attr(data-h);font-size:12px;color:var(--muted-foreground)}' +
    '.k-stack td:first-child{display:block;font-weight:500}' +
    '.k-stack td+td{margin-top:4px}' +
    '.k-stack td:not(:first-child):not(.k-wrap) .k-sub{white-space:normal}' +
    '.k-stack td:first-child::before{content:none}' +
    '.k-stack .k-sub{grid-column:2}' +
    '.k-stack td:first-child .k-sub{font-weight:400}' +
    '.k-stack td:empty{display:none}' +
    '.k-stack tfoot td{border-top:0}' +
    '.k-stack tfoot tr{border-top:1px solid var(--border)}' +
    '}',

  // Facts: names in muted ink as wide as the longest (40% at most), values on their own edge.
  '.k-facts{display:grid;grid-template-columns:fit-content(40%) minmax(0,1fr);gap:4px 16px;font-size:13px;line-height:20px}',
  '.k-facts dt{color:var(--muted-foreground)}',
  '.k-facts dd{margin:0;min-width:0;overflow-wrap:anywhere}',

  // Scores: one bounded region, a hairline between cells, the number over its name.
  '.k-scores[data-n="2"]{--n:2}.k-scores[data-n="3"]{--n:3}.k-scores[data-n="4"]{--n:4}',
  '.k-scores{display:grid;grid-template-columns:repeat(var(--n,2),minmax(0,1fr));gap:1px;background:var(--border);border:1px solid var(--border);border-radius:8px;overflow:hidden}',
  '.k-scores>div{display:flex;flex-direction:column;min-width:0;padding:12px 16px;background:var(--background)}',
  '.k-scores dd{margin:0}',
  '.k-score{font-size:20px;line-height:28px;font-weight:600;letter-spacing:-0.01em;overflow-wrap:anywhere}',
  '.k-scores dt{order:2;font-size:12px;line-height:16px;color:var(--muted-foreground)}',
  // The note is a step quieter than the name over it, so the two never read as one label.
  '.k-scores .k-note{order:3;margin-top:4px;font-size:12px;line-height:16px;color:var(--faint-foreground)}',
  // Narrow: four go two a row; three short values stay three a row, three longer ones go two over one whole row.
  '@container kit (max-width:520px){.k-scores[data-n="4"],.k-scores[data-n="3"]:not([data-short]){--n:2}.k-scores[data-n="3"]:not([data-short])>div:last-child{grid-column:1/-1}.k-scores[data-short]>div{padding-inline:12px}}',

  // The call-out: the app's Alert. A tint of its tone, its mark on the first line, the sentence in medium weight.
  '.k-callout{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:8px;padding:10px 12px;border-radius:8px;font-size:13px;line-height:20px}',
  '.k-callout svg{grid-row:span 2;width:16px;height:16px;margin-top:2px}',
  '.k-callout-title{grid-column:2;font-weight:500;color:var(--foreground)}',
  '.k-callout-text{grid-column:2;color:var(--foreground)}',
  '.k-callout.k-ok{background:color-mix(in srgb,var(--success) 10%,transparent)}',
  '.k-callout.k-warn{background:color-mix(in srgb,var(--warning) 10%,transparent)}',
  '.k-callout.k-bad{background:color-mix(in srgb,var(--destructive) 10%,transparent)}',
  '.k-callout.k-info{background:color-mix(in srgb,var(--info) 10%,transparent)}',

  // Bars lying down: the app's chart defaults (grid lines on the border token, 12px muted ticks, bars rounded on
  // their data end, no motion), the legend over the plot, names on the left edge of the plot.
  '.k-chart{display:flex;flex-direction:column;gap:8px}',
  '.k-legend{display:flex;flex-wrap:wrap;gap:4px 16px;margin:0;padding:0;list-style:none;font-size:12px;line-height:16px;color:var(--muted-foreground)}',
  '.k-legend li{display:flex;align-items:center;gap:6px}',
  '.k-legend i{width:8px;height:8px;border-radius:50%;background:var(--c)}',
  '.k-bars{display:grid;grid-template-columns:fit-content(40%) minmax(0,1fr) auto;column-gap:12px;font-size:12px;line-height:16px}',
  '.k-bar-name{grid-column:1;padding-block:6px;text-align:end;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  // A toned row of a stacked chart: its name takes the tone, its segments keep their series' colours.
  '.k-bar-name.k-ok{color:var(--success)}.k-bar-name.k-warn{color:var(--warning)}.k-bar-name.k-bad{color:var(--destructive)}.k-bar-name.k-info{color:var(--info)}',
  '.k-bar-plot{grid-column:2;display:flex;align-items:center;position:relative;z-index:1}',
  // Each row's number on the right edge of its own column: the axis gives the scale, this the figure.
  '.k-bar-val{grid-column:3;padding-block:6px;text-align:end;white-space:nowrap}',
  '.k-bar{display:flex;height:10px;width:var(--w);border-radius:0 4px 4px 0;overflow:hidden}',
  // A row drawn as its split of 100% is a little taller, since its segments are what is read.
  '.k-share .k-bar{height:12px}',
  '.k-bar>i{flex:var(--f) 0 0;background:var(--c)}',
  '.k-grid{grid-column:2;grid-row:1/var(--end);position:relative}',
  '.k-grid>i{position:absolute;top:0;bottom:0;left:var(--x);width:1px;background:var(--border)}',
  // The last line sits inside the plot's edge, not a pixel past it.
  '.k-grid>i:last-child{transform:translateX(-1px)}',
  '.k-axis{grid-column:2;position:relative;height:16px;margin-top:6px;color:var(--muted-foreground)}',
  '.k-axis>span{position:absolute;left:var(--x);transform:translateX(-50%);white-space:nowrap}',
  '.k-axis>span:first-child{transform:none}',
  '.k-axis>span:last-child{transform:translateX(-100%)}',
  // In a narrow frame every other tick goes, and the one before the last, so no two touch.
  '@container kit (max-width:520px){.k-axis>span:nth-child(even):not(:last-child),.k-axis>span:nth-last-child(2){display:none}}',

  // Pictures: one height in a row, numbered under each with its caption, each with the image's hairline. A row
  // that does not fit wraps, and no picture is wider than half the column, so wide screenshots pair up and none
  // is hidden. One picture alone takes the column.
  '.k-pics{display:flex;flex-wrap:wrap;gap:16px;margin:0;padding:0;list-style:none}',
  '.k-pics figure{width:min-content;margin:0}',
  '.k-pics img{display:block;width:auto;height:auto;max-width:calc(50cqw - 8px);max-height:var(--h);border-radius:8px;outline:1px solid var(--image-outline);outline-offset:-1px}',
  '.k-pics figcaption{display:flex;gap:6px;margin-top:8px;font-size:12px;line-height:16px;color:var(--muted-foreground)}',
  '.k-pics figcaption b{font-weight:500;color:var(--foreground)}',
  '.k-pics figcaption strong{font-weight:500;color:var(--foreground)}',
  // Narrow: one picture a row at the column's width, so every picture and caption is there without a sideways
  // scroll (the phone's inline frame takes no touches).
  '@container kit (max-width:520px){.k-pics{flex-direction:column;flex-wrap:nowrap}.k-pics figure{width:auto}.k-pics img{max-width:100%;max-height:none}}',
  '.k-pics.k-one figure{width:auto;max-width:100%}',
  '.k-pics.k-one img{max-width:100%;max-height:none}',

  // A part a newer app wrote: one quiet line.
  '.k-unknown{font-size:12px;line-height:16px;color:var(--muted-foreground)}'
].join('')
