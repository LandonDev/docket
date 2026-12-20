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
    '.k-table .k-wide{display:none}' +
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
  // In a narrow frame the axis keeps its ends alone, so no two ticks touch; each row's figure says the rest.
  '@container kit (max-width:520px){.k-axis>span:not(:first-child):not(:last-child){display:none}}',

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
  // Framed, a picture opens large on a press.
  '.k-framed .k-pics img{cursor:zoom-in}',

  // What a page may do: a hidden row stays hidden whatever a part's layout says; words for a screen reader alone.
  '.k-page [hidden]{display:none!important}',
  '.k-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
  '.k-page :focus-visible{outline:2px solid var(--ring);outline-offset:2px;border-radius:4px}',
  '.k-page ::selection{background:color-mix(in srgb,var(--accent) 30%,transparent)}',
  // A sortable heading is the heading's own words with a chevron after them, shown once the column is sorted.
  '.k-sort th button{all:unset;display:inline-flex;align-items:center;gap:4px;height:16px;vertical-align:top;cursor:pointer;border-radius:4px}',
  '.k-sort th.k-end button{flex-direction:row-reverse}',
  '.k-sort th button svg{width:12px;height:12px;opacity:0}',
  '.k-sort th[aria-sort] button{color:var(--foreground)}',
  '.k-sort th[aria-sort] button svg{opacity:1}',
  '.k-sort th[aria-sort=descending] button svg{transform:rotate(180deg)}',
  '@media (hover:hover){.k-sort th button{transition:color 120ms ease}.k-sort th button:hover{color:var(--foreground)}.k-sort th:not([aria-sort]) button:hover svg{opacity:.5}}',
  // The filter: the app's search field, 32px, a hairline, its glyph inside; above what it filters.
  '.k-filtered{display:flex;flex-direction:column;gap:12px;min-width:0}',
  '.k-filter{display:flex;align-items:center;gap:8px;width:min(240px,100%);height:32px;padding:0 10px;border:1px solid var(--input);border-radius:8px;color:var(--muted-foreground)}',
  '.k-filter:focus-within{border-color:var(--ring)}',
  '.k-filter svg{flex:none;width:16px;height:16px}',
  '.k-filter input{all:unset;flex:1;min-width:0;font-size:13px;line-height:20px;color:var(--foreground)}',
  '.k-filter input::placeholder{color:var(--muted-foreground)}',
  '.k-filter input::-webkit-search-cancel-button{display:none}',
  '.k-none{margin:0;font-size:13px;line-height:20px;color:var(--muted-foreground)}',

  // A label over a column or a lane: quiet 12px, on its column's edge.
  '.k-label{margin:0 0 8px;font-size:12px;line-height:16px;font-weight:500;color:var(--muted-foreground)}',
  '.k-t{font-size:13px;line-height:20px;font-weight:500;color:var(--foreground)}',
  '.k-d{font-size:12px;line-height:16px;color:var(--muted-foreground)}',

  // Steps: up to five a row of regions on `card`, a chevron in the gap between; on end when narrow; more than five
  // a numbered list down the page.
  '.k-steps{display:flex;gap:20px;margin:0;padding:0;list-style:none}',
  '.k-steps li{position:relative;flex:1 1 0;min-width:0;display:flex;flex-direction:column;padding:10px 12px;border-radius:8px;background:var(--card)}',
  '.k-steps li+li::before{content:"";position:absolute;left:-13px;top:50%;width:5px;height:5px;border:solid var(--muted-foreground);border-width:1.5px 1.5px 0 0;transform:translateY(-50%) rotate(45deg)}',
  '.k-n{display:flex;align-items:center;height:16px;font-size:12px;line-height:16px;color:var(--muted-foreground)}',
  '.k-n svg{width:12px;height:12px}',
  '.k-n.k-ok{color:var(--success)}.k-n.k-warn{color:var(--warning)}.k-n.k-bad{color:var(--destructive)}.k-n.k-info{color:var(--info)}',
  '.k-steps .k-t{margin-top:4px}',
  '.k-steps .k-d{margin-top:2px}',
  '.k-steps.k-down{flex-direction:column;gap:8px}',
  '.k-steps.k-down li{display:grid;grid-template-columns:20px minmax(0,1fr);column-gap:8px;padding:0;background:none}',
  '.k-steps.k-down li::before{content:none}',
  '.k-steps.k-down .k-n{grid-row:span 2;height:20px;justify-content:flex-end}',
  '.k-steps.k-down .k-t{margin-top:0}',
  '.k-steps.k-down .k-d{grid-column:2}',
  // Narrow, every run of steps is the numbered list: five regions stood on end were too tall for what they say.
  '@container kit (max-width:520px){.k-steps{flex-direction:column;gap:8px}.k-steps li{display:grid;grid-template-columns:20px minmax(0,1fr);column-gap:8px;padding:0;background:none}.k-steps li::before{content:none}.k-steps .k-n{grid-row:span 2;height:20px;justify-content:flex-end}.k-steps .k-t{margin-top:0}.k-steps .k-d{grid-column:2}}',

  // Timeline: the time on the right edge of its own column, a dot on a hairline rail, what happened beside it.
  '.k-time{display:grid;grid-template-columns:auto 8px minmax(0,1fr);column-gap:12px;margin:0;padding:0;list-style:none}',
  '.k-time li{display:grid;grid-template-columns:subgrid;grid-column:1/-1;padding-bottom:16px}',
  '.k-time li:last-child{padding-bottom:0}',
  '.k-when{font-size:12px;line-height:20px;color:var(--muted-foreground);text-align:end;white-space:nowrap}',
  '.k-dot{position:relative;align-self:stretch}',
  '.k-dot::before{content:"";position:absolute;left:0;top:6px;width:8px;height:8px;border-radius:50%;background:var(--muted-foreground)}',
  // The rail runs from under this dot to over the next, with a gap of 4px at each.
  '.k-time li:not(:last-child) .k-dot::after{content:"";position:absolute;left:3.5px;top:18px;bottom:-14px;width:1px;background:var(--border)}',
  '.k-dot.k-ok::before{background:var(--success)}.k-dot.k-warn::before{background:var(--warning)}.k-dot.k-bad::before{background:var(--destructive)}.k-dot.k-info::before{background:var(--info)}',
  '.k-what{display:flex;flex-direction:column;min-width:0}',

  // Before and after: two columns under quiet labels, a hairline between; one over the other when narrow.
  '.k-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}',
  '.k-pair>div{min-width:0;padding-inline-end:24px}',
  '.k-pair>div+div{padding-inline:24px 0;border-inline-start:1px solid var(--border)}',
  '.k-pair .k-text{font-size:13px;line-height:20px}',
  // Code in a column wraps, as a diff's lines do: a column is narrow, and nothing may run past the frame.
  '.k-pair .k-code{padding:0;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}',
  '@container kit (max-width:520px){.k-pair{grid-template-columns:minmax(0,1fr)}.k-pair>div{padding:0 0 16px}.k-pair>div+div{padding:16px 0 0;border-inline-start:0;border-top:1px solid var(--border)}}',
  // One picture each: the after laid over the before and cut at a line he drags (or moves with the arrow keys).
  '.k-slide{margin:0}',
  '.k-stage{position:relative;display:grid;width:fit-content;max-width:100%;border-radius:8px;overflow:hidden;outline:1px solid var(--image-outline);outline-offset:-1px}',
  '.k-stage img{grid-area:1/1;display:block;max-width:100%;max-height:480px;width:auto;height:auto}',
  '.k-stage .k-after{clip-path:inset(0 0 0 var(--at))}',
  '.k-stage::after{content:"";grid-area:1/1;justify-self:start;width:2px;margin-left:calc(var(--at) - 1px);background:var(--background);pointer-events:none}',
  '.k-handle{grid-area:1/1;align-self:center;justify-self:start;z-index:1;display:flex;align-items:center;justify-content:center;width:24px;height:24px;margin-left:calc(var(--at) - 12px);border-radius:50%;background:var(--background);color:var(--foreground);pointer-events:none}',
  '.k-handle svg{width:16px;height:16px}',
  '.k-stage input{grid-area:1/1;z-index:2;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize}',
  '.k-stage:has(input:focus-visible) .k-handle{outline:2px solid var(--ring);outline-offset:2px}',
  '.k-slide figcaption{display:flex;justify-content:space-between;width:fit-content;max-width:100%;min-width:100%;margin-top:8px;font-size:12px;line-height:16px;color:var(--muted-foreground)}',

  // Checklist: a drawn box, the words beside it; a done line in muted ink. He cannot tick it.
  '.k-check{display:grid;row-gap:4px;margin:0;padding:0;list-style:none;font-size:13px;line-height:20px}',
  '.k-check li{display:grid;grid-template-columns:16px minmax(0,1fr);column-gap:8px}',
  '.k-check svg{width:16px;height:16px;margin-top:2px;color:var(--muted-foreground)}',
  '.k-check .k-done{color:var(--muted-foreground)}',

  // Board: lanes side by side, 200px at least, each with its count on its heading's right edge; items on `card`.
  '.k-board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(200px,1fr);gap:16px;overflow-x:auto;scrollbar-width:none}',
  '.k-board .k-label{display:flex;justify-content:space-between;gap:8px}',
  '.k-board ul{display:grid;gap:4px;margin:0;padding:0;list-style:none}',
  '.k-board li{display:flex;flex-direction:column;min-width:0;padding:8px 12px;border-radius:8px;background:var(--card)}',
  '.k-board .k-d{margin-top:2px}',
  '@container kit (max-width:520px){.k-board{grid-auto-flow:row;grid-auto-columns:auto}}',

  // Code and diff: the transcript's block, one card with a hairline; a file's name on its head with its counts.
  '.k-box{position:relative;min-width:0;border:1px solid var(--border);border-radius:8px;background:var(--card);overflow:hidden}',
  '.k-file{display:flex;justify-content:space-between;gap:12px;padding:6px 12px;border-bottom:1px solid var(--border);font-size:13px;line-height:20px}',
  '.k-path{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-mono)}',
  '.k-counts{display:flex;gap:4px;flex:none}',
  '.k-code{margin:0;padding:12px;font-family:var(--font-mono);font-size:13px;line-height:20px;white-space:pre;overflow-x:auto;scrollbar-width:none;tab-size:2}',
  // Copy sits on the block's corner, shown on hover or focus, as the reply's code block does.
  '.k-copy{all:unset;position:absolute;right:6px;bottom:6px;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:4px;background:var(--card);color:var(--muted-foreground);cursor:pointer;opacity:0}',
  '.k-file~.k-copy,.k-codebox>.k-copy:first-child{top:auto}',
  '.k-copy svg{width:14px;height:14px}',
  '.k-copy-done,.k-copied .k-copy-idle{display:none}.k-copied .k-copy-done{display:block;color:var(--success)}',
  '.k-codebox:hover .k-copy,.k-copy:focus-visible,.k-copied{opacity:1}',
  // As the app's reveal: it waits 100ms of hover, then fades in 120ms; focus shows it at once.
  '@media (hover:hover){.k-copy{transition:opacity 120ms ease,color 120ms ease}.k-codebox:hover .k-copy{transition-delay:100ms,0ms}.k-copy:hover{color:var(--foreground)}}',
  '.k-copy:active{transform:scale(0.96)}',
  '.k-diffs{display:flex;flex-direction:column;gap:16px}',
  '.k-diff{padding-block:4px;font-family:var(--font-mono);font-size:12px;line-height:20px}',
  '.k-diff>div{display:grid;grid-template-columns:36px 16px minmax(0,1fr);white-space:pre-wrap;overflow-wrap:anywhere}',
  '.k-diff>div>:first-child{padding-inline-end:8px;text-align:end;color:var(--muted-foreground);user-select:none}',
  '.k-diff>div>:nth-child(2){text-align:center;user-select:none}',
  '.k-diff>div>:last-child{padding-inline-end:12px}',
  '.k-diff .k-add{background:var(--add-bg)}.k-diff .k-add>:nth-child(2){color:var(--success)}',
  '.k-diff .k-del{background:var(--del-bg)}.k-diff .k-del>:nth-child(2){color:var(--destructive)}',
  '.k-diff .k-hunk{min-height:8px;margin-block:4px;background:var(--muted);color:var(--muted-foreground)}',

  // Fold: one row with a chevron, closed by default; it turns at once.
  '.k-fold>summary{display:flex;align-items:center;gap:6px;width:fit-content;max-width:100%;min-height:28px;list-style:none;cursor:pointer;font-size:13px;line-height:20px;font-weight:500;border-radius:4px}',
  '.k-fold>summary::-webkit-details-marker{display:none}',
  '.k-fold>summary svg{flex:none;width:16px;height:16px;color:var(--muted-foreground)}',
  '.k-fold[open]>summary svg{transform:rotate(90deg)}',
  '@media (hover:hover){.k-fold>summary svg{transition:color 120ms ease}.k-fold>summary:hover svg{color:var(--foreground)}}',
  '.k-body{display:flex;flex-direction:column;gap:16px;padding:8px 0 0 22px}',
  '.k-body>*,.k-panel>*{margin:0;min-width:0}',

  // Tabs: the app's line of tabs, 13px, the open one in ink over a 2px rule; the row scrolls when narrow.
  '.k-tablist{display:flex;gap:16px;border-bottom:1px solid var(--border);overflow-x:auto;scrollbar-width:none}',
  '.k-tablist button{all:unset;position:relative;flex:none;height:32px;font-size:13px;line-height:32px;font-weight:500;color:var(--muted-foreground);cursor:pointer}',
  '.k-tablist button[aria-selected=true]{color:var(--foreground)}',
  '.k-tablist button[aria-selected=true]::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--foreground)}',
  '.k-tablist button:focus-visible{outline-offset:-2px}',
  '@media (hover:hover){.k-tablist button{transition:color 120ms ease}.k-tablist button:hover{color:var(--foreground)}}',
  // Narrow, the tabs wrap: the phone's inline frame takes no touches, so a row that scrolls would hide some.
  '@container kit (max-width:520px){.k-tablist{flex-wrap:wrap;column-gap:16px;row-gap:0;overflow:visible}}',
  '.k-panel{display:flex;flex-direction:column;gap:16px;padding-top:16px}',
  '.k-panel:focus-visible{outline-offset:4px}',

  // Lines and columns: 160px tall, a hairline at each tick, 12px muted ticks, one 2px line or one column a series.
  '.k-xy{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:8px;font-size:12px;line-height:16px;color:var(--muted-foreground)}',
  '.k-xy-ends{grid-template-columns:auto minmax(0,1fr) fit-content(30%)}',
  '.k-y{position:relative;height:160px;margin-top:8px}',
  // Ticks and line ends stand in the flow with no height, so their column is as wide as the widest, and each sits
  // at its own place down the plot.
  '.k-y>span{display:block;height:0;position:relative;top:var(--y);transform:translateY(-8px);text-align:end;white-space:nowrap}',
  '.k-plot{position:relative;height:160px;margin-top:8px}',
  '.k-plot>i{position:absolute;left:0;right:0;top:var(--y);height:1px;background:var(--border)}',
  '.k-plot svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}',
  '.k-plot polyline{fill:none;stroke-width:2;vector-effect:non-scaling-stroke;stroke-linejoin:round;stroke-linecap:round;pointer-events:none}',
  '.k-bands rect{fill:transparent}',
  '@media (hover:hover){.k-bands rect{transition:fill 120ms ease}.k-bands rect:hover{fill:color-mix(in srgb,var(--foreground) 5%,transparent)}}',
  '.k-ends{position:relative;height:160px;margin-top:8px;min-width:0}',
  // A long name gives way, cut with an ellipsis; its figure never does.
  '.k-ends>span{position:relative;display:flex;align-items:center;gap:6px;max-width:100%;height:0;top:var(--y);white-space:nowrap}',
  '.k-ends span>*{flex:none}',
  '.k-ends span>span{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}',
  '.k-ends i{flex:none;width:8px;height:8px;border-radius:50%;background:var(--c)}',
  '.k-ends b{font-weight:400;color:var(--foreground)}',
  '.k-x{grid-column:2;position:relative;height:16px;margin-top:8px}',
  '.k-x>span{position:absolute;left:var(--x);transform:translateX(-50%);white-space:nowrap}',
  '.k-x-line>span:first-child{transform:none}',
  '.k-x-line>span:last-child{transform:translateX(-100%)}',
  '.k-x .k-xh{display:none}',
  '.k-x-cols>span{left:var(--l);width:var(--ww);transform:none;text-align:var(--aw);overflow:hidden;text-overflow:ellipsis}',
  '.k-legend.k-narrow{display:none}',
  // Narrow: fewer names under the plot, each with more room; lines' end names give way to the legend.
  '@container kit (max-width:520px){.k-x .k-xn{display:none}.k-x-cols>span{width:var(--wn);text-align:var(--an)}.k-legend.k-narrow{display:flex}.k-ends span>span{display:none}}',
  '.k-cols{position:absolute;inset:0;display:flex;align-items:flex-end}',
  '.k-col{flex:1 1 0;display:flex;justify-content:center;align-items:flex-end;height:100%;min-width:0}',
  '@media (hover:hover){.k-col{transition:background-color 120ms ease}.k-col:hover{background:color-mix(in srgb,var(--foreground) 5%,transparent)}}',
  // A column a band: its figure on its cap while they fit, its segments 2px apart, rounded at the top.
  '.k-colbar{position:relative;display:flex;flex-direction:column-reverse;gap:2px;width:min(60%,32px);height:var(--h)}',
  '.k-colbar>i{flex:var(--f) 0 0;min-height:1px;background:var(--c)}',
  '.k-colbar>i:last-child{border-radius:4px 4px 0 0}',
  '.k-colbar>b{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);padding-bottom:4px;font-weight:400;color:var(--foreground);white-space:nowrap}',
  '@container kit (max-width:520px){.k-cols-many .k-colbar>b{display:none}}',

  // A part a newer app wrote: one quiet line.
  '.k-unknown{font-size:12px;line-height:16px;color:var(--muted-foreground)}'
].join('')
