# Pages: the house kit and the free page

A thread shows a page in its reply with `html_render` (`html_preview` draws it for the thread alone). Round
seven's part K gave pages two moves (plan: `.temp-code/plans/r7-house-kit.md`, slices 1 and 2):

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
| `inline.ts` | the four marks a part's words may carry, every piece escaped |
| `chart.ts` | the bars' scale: round steps from 0 |
| `guide.ts` | what `page_guide` says, and the free page's rules |
| `base.css.ts` | the house styles for bare tags (slice 1) |
| `lint.ts` | the check of a page (slice 1) |
| `cost.ts`, `bench/` | the bench of what a page costs to send |

- **The parts.** text (a bare string: `**bold**`, `*italic*`, `` `code` ``, `[a link](https://…)`, a blank line,
  `- ` lists, `## ` a section heading; a first text part is the lead at 15/24), heading, pictures, table, facts,
  scores, callout, chart (`kind: "bars"`, stacked up to four series). A part is an object with one key, its kind;
  `id` names it, else it is the kind and its count (`table-2`), carried as `data-part`.
- **Errors teach.** A wrong part is refused with one line naming the part, the field and the shape wanted, with an
  example. A part the plan has for a later kit (steps, timeline, compare, checklist, board, code, diff, fold,
  tabs, html) is refused with what to use now. A harness that sends the list as a JSON string is read as the list.
- **Words never become markup.** Every field goes through `inline` or `escapeHtml`. A link goes to http(s) only;
  any other stays as its words. Picture paths must be absolute picture files; the publish inlines them.
- **One self-contained file at publish.** `renderKitDocument` writes `<html data-kit="1">`, the rule as a
  `<meta http-equiv="Content-Security-Policy">` first in its own head, the title, the kit's styles and the parts.
  The bootstrap goes in ahead of all of it, so it runs before the rule is read; pictures come inlined as `data:`.
  So Classic, One Docket, `/ui`, a thread on another computer and the phone draw a kit page with the code they
  have. The data goes beside the file as `<pageId>.page.json` (`{format, kit, title, parts}`), and the
  reference carries `kit: 1`.
- **A kit page reaches nothing.** `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src
  'none'; base-uri 'none'; form-action 'none'`, in the file, so it goes wherever the file goes. The frame stays
  `sandbox="allow-scripts allow-forms"`. A free page keeps today's reach until he decides (the plan's call 4).
- **The look** is a port of the Resources look he picked (sheet D, `look-kit.png` of thread agiME-DKesdV), on
  DESIGN.md's scales, every colour a theme variable. A part narrows by a container query at 520px. The table is
  the app's flat table (12px quiet header in 32px, 13px cells in 40px rows, hairlines, numbers on the end edge,
  other columns in muted ink). Its first column may wrap, so a long name never pushes later columns out of the
  frame. A table whose rows run past one line (a `wrap` column, a cell with a `detail`) starts every cell on
  the row's first line (`k-long`). Under 520px it stacks into records when it has more than three columns or a
  `wrap` column (`k-stack`); an empty cell drops out of its record. Scores are one bounded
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
  it) and `render.proof.test.ts` (a kit page's rule stops a picture, a fetch and a stylesheet; every part fits
  320 and 768 in both themes).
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
- The look centres a short cell beside a tall one. The kit starts every cell on the row's first line when a
  row runs past one line: his tables hold running text.
