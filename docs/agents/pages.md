# Pages: the house kit and the free page

A thread shows a page in its reply with `html_render` (`html_preview` draws it for the thread alone). Round
seven's part K gave pages two moves (plan: `.temp-code/plans/r7-house-kit.md`, slices 1 to 3):

1. **A page is data.** A thread sends `parts`, a list the host draws in Docket's look. It writes no CSS and no
   markup.
2. **A free page gets a floor.** A page written as HTML still works. The host styles its bare tags, hands it
   the app's real tokens, checks it and says what is off. It never refuses a page for what the check finds.

## The tools

- `html_render {parts | html | path, title, height?}` and `html_preview {parts | html | path, width?,
  appearance?}`. Exactly one of `parts`, `html`, `path` (`pageSource`, src/main/server/htmlRender.ts).
- `path` names a `.json` file of parts or a `.html` page the thread wrote, so a page goes out once and both
  tools name the same file. It is read under a local picture's rule: absolute, a regular file of those kinds,
  at most 512,000 characters, text (no NUL byte).
- **A fenced thread's `path` stays in its own folders.** A Work thread or a marked code thread
  (`fencedSession`) may name only a file in its own folder or its attachments, never another thread's
  attachments, judged on the resolved path so a link cannot lead out (`pagePathReach` in apptools.ts,
  `fencedPageReach` in htmlRender.ts). The same rule judges every local picture its page names (a `pictures`
  part, an `<img>` or `url()` of a free page: `inlineLocalImages(html, mayRead)`); one outside is reported as
  a missing picture is, before its size is asked. When its attachment folders cannot be listed it reads
  nothing by path, rather than its whole folder, where a sibling's attachments could not be told from its own. Else `path` would bring in any .html or .json on the host, another
  job's among them, and hand it back as a picture. A file outside is answered as a missing one is. Any other
  thread reads the host's files with its own tools, so `path` gives it nothing new and is not held.
- **An error never repeats a file's text.** Parts read from a file are refused by field name and the kind of
  thing found ("got words"), not the value (`readParts(…, {fromFile: true})`); a file that is not JSON says so
  without the parser's message, which quotes what it read. Parts a thread sent itself still show what it sent.
- `height` is optional. Without it the reference carries 2000 and the frame fits the page; a height below the
  page's own still makes it scroll inside the frame.
- `page_guide {part?, free?}` answers from `src/shared/pageKit/guide.ts`: the part list (`PARTS_GUIDE`), one
  part's line, or the free page's rules (`FREE_PAGE_GUIDE`). Claude has it in process; the bridge sends it to
  `app.pageGuide`.
- The descriptions load in every thread's first request, so they say only what a thread needs to start:
  1,090 bytes for the three tools, against 3,163 for two before. The free page's rules go out once per
  thread, as `guide` in the result of its first page written by hand (`guideOnce`, apptools.ts; kept in
  memory, so a restart may send them once more).
- Results: `html_render` answers `{htmlRender, message, findings?, guide?}`; `html_preview` answers its
  metrics with `findings?` and `guide?` beside the picture. Findings never go into the reference, so the
  transcript never stores them.

## The kit (slice 2): `src/shared/pageKit/`

| File | Holds |
| --- | --- |
| `schema.ts` | the parts' shapes, `PAGE_FORMAT = 1`, `KIT = 1`, and `readParts`, whose errors teach |
| `render.ts` | `renderParts` and `renderKitDocument`, the page's rule (`KIT_PAGE_POLICY`) |
| `kit.css.ts` | the kit's stylesheet, `k-` class names |
| `runtime.ts` | the one script a kit page carries (slice 3), and its hash |
| `inline.ts` | the four marks a part's words may carry, every piece escaped |
| `chart.ts` | the charts' scales (round steps, from 0 or below it), line-end labels, a table cell's sort key |
| `guide.ts` | what `page_guide` says, and the free page's rules |
| `base.css.ts` | the house styles for bare tags (slice 1) |
| `lint.ts` | the check of a page (slice 1) |
| `cost.ts`, `bench/` | the bench of what a page costs to send |

- **The parts.** text (a bare string: `**bold**`, `*italic*`, `` `code` ``, `[a link](https://…)`, a blank line,
  `- ` lists, `## ` a section heading; a first text part is the lead at 15/24), heading, pictures, table, facts,
  scores, callout, chart (`kind: "bars"`, stacked up to four series; `"line"` or `"columns"` over `x`), steps,
  timeline, compare, checklist, board, code, diff, fold and tabs. A part is an object with one key, its kind;
  `id` names it, else it is the kind and its count (`table-2`), carried as `data-part`.
- **Errors teach.** A wrong part is refused with one line naming the part, the field and the shape wanted, with an
  example. The plan's `html` part is for a later kit and is refused with what to use now. A harness that sends the list as a JSON string is read as the list.
- **Words never become markup.** Every field goes through `inline` or `escapeHtml`. A link goes to http(s) only;
  any other stays as its words. Picture paths must be absolute picture files; the publish inlines them.
- **One self-contained file at publish.** `renderKitDocument` writes `<html data-kit="1">`, the rule as a
  `<meta http-equiv="Content-Security-Policy">` first in its own head, the title, the kit's styles and the parts.
  The bootstrap goes in ahead of all of it, so it runs before the rule is read; pictures come inlined as `data:`.
  So Classic, One Docket, `/ui`, a thread on another computer and the phone draw a kit page with the code they
  have. The data goes beside the file as `<pageId>.page.json` (`{format, kit, title, parts}`), and the
  reference carries `kit: 1`.
- **A kit page reaches nothing.** `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src
  'sha256-…'; base-uri 'none'; form-action 'none'`, in the file, so it goes wherever the file goes. The hash is
  the kit's own script (`KIT_SCRIPT_HASH`); a script that differs by a letter does not run. The frame stays
  `sandbox="allow-scripts allow-forms"`. A free page keeps today's reach until he decides (the plan's call 4).
- **The look** is a port of the Resources look he picked (sheet D, `look-kit.png` of thread agiME-DKesdV), on
  DESIGN.md's scales, every colour a theme variable. A part narrows by a container query at 520px. The table is
  the app's flat table (12px quiet header in 32px, 13px cells in 40px rows, hairlines, numbers on the end edge,
  other columns in muted ink). Its first column may wrap, so a long name never pushes later columns out of the
  frame. A table whose rows run past one line (a `wrap` column, a cell with a `detail`) starts every cell on
  the row's first line (`k-long`). Under 520px it leaves out a `wide: true` column (`k-wide`), then stacks into
  records when it has more than three other columns or a `wrap` column (`k-stack`); an empty cell drops out of its record. Scores are one bounded
  region with hairlines, the number at 20/28 semibold (the look's, the one size off DESIGN.md's scale, see
  below), its note in faint ink under a muted name. Under 520px four go two a row; three stay three a row when
  every value is four characters or fewer (`data-short`), else two over one whole row. The callout is the app's
  Alert, `role="note"`: it is there when the page loads, so it is no live region. Bars lie down, as the look's chart: grid lines on
  `--border`, 12px muted ticks, bars rounded on their data end, one series in `--chart-neutral`, a row of his in
  amber, more series in `--chart-1..4` with a legend over the plot, and each row's figure (a stacked row's total)
  on the right edge of its own column. A series is a name or `{name, tone}`: one
  that means good, his or bad takes its tone for its segments and its legend dot, so "Failed" is never a chart
  green. A toned row of a stacked chart keeps each segment its series' colour, so the split and the legend stay
  true; the tone marks the row's name. `share: true` draws each row as its own split of 100% on a percent axis
  (taller bars, the total still on the right edge), for a chart that sets a total beside its parts, whose
  smaller rows would else be slivers. Pictures are one row at one height (160, 240
  or 360px), numbered, each with the image hairline. A row that does not fit wraps, and no picture is wider than
  half the column, so wide screenshots pair up and none is hidden; under 520px they stack one a row at the
  column's width (the phone's inline frame takes no touches, so nothing may hide behind a scroll). One picture
  takes the column.

## The rest of the parts, and what a page may do (slice 3)

- **The parts.** steps (five or fewer a row of `card` regions with a chevron in the gap; six or more, or any
  under 520px, a numbered list; a state of done is a check, warn and failed the callout's circle-alert and
  circle-x, now the number in its ink, each with a word for a screen reader), timeline (the time on its own column's end edge, a dot in its tone on a hairline rail),
  compare (two columns under quiet labels with a hairline between, one over the other under 520px; one picture
  each is one picture with a line he drags, a range input underneath, so the arrow keys move it), checklist (a
  drawn box; he cannot tick it), board (lanes 200px and up, each with its count on its heading's end edge, items on
  `card`; one under another under 520px), code (the reply's code block, Copy on its corner on hover or focus),
  diff (the transcript's: a block a file with its counts, a number column, a mark column, added and removed lines
  on `--add-bg` and `--del-bg`; a before and an after are diffed by the longest shared run of lines, a removed line
  before its added one), fold (a `details`, closed unless `open`), tabs (the app's line of tabs, wrapping under
  520px, since the phone's inline frame takes no touches; a fold or tabs holds no fold or tabs). Code in a compare
  column wraps. A sortable table sorts while it is wide enough to show its headings; stacked, it has none.
- **Lines and columns** are 160px tall with three hairlines on a fine scale (52 tops out at 60), 12px muted
  ticks, every other name under 520px when there are more than four, a band at each point with its figures as a
  tooltip, and the figures again as a table for a screen reader. A line is 2px; a null breaks it. Lines end in
  their name and last figure when the ends sit apart (no label more than 10px off its line), else a legend names
  them; one line ends in its figure alone. Under 520px the names give way at the ends (their dot and figure stay)
  and the legend names the lines. A column's name starts under its column and has the width of the columns it
  stands for, cut with an ellipsis, so none runs out of the frame. Columns stack their series 2px apart, rounded on top, with their total
  on the cap (twelve columns or fewer; under 520px six or fewer). A fifth series and on fold into Other, so
  colour stays four hues in a fixed order. The app's four chart colours pass the dataviz checks in both themes.
- **What the script does** (`runtime.ts`, 3,114 bytes, under 4 KB by test, plain old script): a press on a
  sortable heading sorts the rows, a second turns them (numbers, shares and lengths of time sort by the key the
  host left on the cell, `data-v`; words by their words; empty cells last; `aria-sort` on the heading); the field
  above a table or a board hides what does not hold its words, says when nothing does and counts each lane
  again; tabs keep one panel open, by press or by the arrow keys, Home and End; the compare line follows its
  range. Nothing moves: a sort, a filter, a tab and a fold are instant; hovers tint in 120ms.
- **Copy and open a picture ask the frame.** The page posts `tc/copy {text}` or `tc/open-picture {pictures,
  index, rect}`; HtmlRenderDocument does it only from its own frame, with the frame focused and his press live
  (as a link), and answers either way. Only a kit page may ask (the reference's `kit`): a free page's own script
  is answered no. A picture must be one of the page's own, a `data:image/…` URL; it opens in
  the app's lightbox at the one he pressed. A page opened alone copies by itself and opens nothing.

## The free page (slice 1)

- **Tokens.** `htmlRenderTheme` sends the app's own values (`--card`, `--muted`, `--border`, `--input`, the three
  inks, `--image-outline`, `--chart-1..4` and `--chart-neutral` as index.css has them), `--radius` 8px with `-sm`
  4px and `-xl` 12px, the type scale as `--text-xs..title` with `--leading-*`, `--add-bg`, `--del-bg`. Every name
  an older page used stays; `--chart-5`/`-6` are violet and cyan. `useHtmlRenderTheme` reads them live;
  `DEFAULT_TOKENS` is held equal to index.css by htmlRender.test.ts.
- **The bootstrap merges.** It carries both themes' built-in values and lays what the frame sends over them, so a
  variable an older sender lacks (an older app on another computer, the phone before its update) still has one.
- **House styles** (`base.css.ts`): bare h1 to h6, p, lists, tables, pre and code, dl, blockquote, hr, figure,
  details, links, selection and focus, in DESIGN.md's look, in one layer (`tc-house`) with every selector in
  `:where()`, so any rule a page writes wins. `<html data-kit="off">` turns them off for a mock of a screen; a kit
  page (`data-kit="1"`) has its own.
- **The column is 768px** (`HTML_RENDER_COLUMN_WIDTH`), measured at 320 to 768.
- **A model test's page** is drawn for judging with less: scrubbed, and with nothing from the web
  (model-tests.md "What it made"). Its previews are kept, where any other thread's are not.
- **The check** (`lint.ts`): `LINT_SCRIPT` gathers facts in the page (plain JavaScript in a string, so no
  bundler renames what it reaches); `pageFindings` turns them into one line each. The hidden window
  (src/main/htmlPreview.ts) runs it after a preview's picture and after a publish's measuring: the full read in
  the page's theme, contrast again in the other theme (posted in place, as the frame does), the width at 320,
  and the web hosts the window saw asked for. Findings: wider than the frame at 320, text under 11px, sizes off
  12 to 16px, more than five sizes, low contrast per theme, colours written as values, a box inside a box, a
  glow, shadow, gradient or colour bar down a side, a font of its own, a background on the page, reaching the
  web. A mock or a kit page is checked for width and reach only. At most twelve lines.

## Proving it

- `scripts/lib/pageShots.ts` drives Playwright's chrome-headless-shell (or `TEMP_CODE_CHROME`) as the frame
  would: a width, a theme by `#tc-theme`, a picture, the check, the hosts asked for less what the page's rule
  stopped. Two tests use it and skip without Chrome: `lint.proof.test.ts` (each finding on a page made to have
  it) and `render.proof.test.ts` (a kit page's rule stops a picture, a fetch and a stylesheet; the kit script
  runs and a changed one does not; every part fits 320 and 768 in both themes). On a Mac it finds Playwright's
  shell under ~/Library/Caches. `runtime.dom.test.tsx` runs the script on parts in a DOM (sort, filter, tabs, the
  compare line); `runtime.test.ts` holds its hash and its size.
- `bun scripts/page-shots.ts --out <dir> --old <folder with the old htmlRender.ts> <stored pages…>` draws stored
  pages before (as stored, the old theme) and after (the old bootstrap swapped for today's), at 320 and 768 in
  both themes, one sheet per page, and writes what the check finds. Pictures of his pages hold his names: keep
  them out of the repo.
- A stored page written `stored.html::parts.json` on that command is drawn above the same content as a kit
  page from the parts file (`parts-NN.png`): the kit's proof on his own pages.
- `bun scripts/page-cost.ts` prints the bench of twelve made-up pages: as parts a page is a median 29% of the
  bytes of the same page by hand (12% to 46%), 14% of what it cost with the preview a hand page needed
  (`cost.test.ts` holds the median at 40%).
- **The field report.** Each `html_preview` and `html_render` call appends one line to
  `<userData>/html-renders/calls.jsonl` (`recordCall`, htmlRender.ts): the tool, how the page came (parts, html,
  path), whether it was a kit page, the bytes the call carried, a file's size, the number of findings, the
  thread and the page id. Never a word of the page. `bun scripts/page-cost.ts --since <YYYY-MM-DD> --calls <a
  copy of the file>` prints, week by week: pages published, the share that were kit pages, the median bytes a
  thread sent per published page with its previews counted (a file named by path once), and findings per page
  (`fieldReport`, cost.ts). The plan's targets, four weeks on: six in ten new pages are kit pages, and a page
  costs a fifth of the baseline.

## Differences from the look he picked, and why

- The look's score number is 20/28; DESIGN.md says a figure is never bigger than 16. The kit draws the look's
  20/28 (the look wins on appearance); DESIGN.md's type scale names it for this one place.
- The look's table draws its other columns in muted ink; the plan's called for the reply's markdown table card.
  The kit draws the look's flat table.
- The plan stacks a table into records under 520px; the look keeps columns. The kit keeps columns for three
  columns or fewer and stacks a wider one.
- The look's call-out is the app's Alert (8px corners, a tinted ground); the plan's was a card with 12px
  corners. The kit draws the Alert.
- The look draws bars with an axis and no value labels; the plan put the value on the right edge. The kit draws
  both: his own pages carried the figures, and drawn as parts without them the numbers were lost.
- The look's picture strip scrolls sideways at every width. The kit wraps it when wide: his screenshots are
  landscape, and a strip hid half of them.
- Under 520px the bars' axis keeps its first and last tick alone: at 320 the middle ones ran into each other,
  and each row carries its own figure.
- The specimen's line chart has a legend over it; the kit names each line at its end when the ends sit apart,
  so the eye need not cross the chart and back (a legend still when they do not).
- The look centres a short cell beside a tall one. The kit starts every cell on the row's first line when a
  row runs past one line: his tables hold running text.
