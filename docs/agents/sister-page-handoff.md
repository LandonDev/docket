# Hand-off: the sister's living page and Tell the master (S4, part)

Branch `r7-sister-page`, one commit on origin/master c1143719c (the sister landed). Built on the owner's MacBook Pro.
Not landed: it waits for the master's Opus security review and Opus council. Long account: docs/agents/sister.md
"The face" and "Tell the master".

## What he gets

**The living page** (look B, his pick). One page that grows, oldest first, at the foot when it opens.
- Each question an `h3` (15/22 semibold) with its time on the right edge; her answer under it; "From" or "Looked in"
  under that; then Tell the master.
- By day: today's newest three answers stand open. Today's older ones fold to two lines (question and time, her
  answer in one line); a press opens one, Fold closes it. An earlier day is one row ("Yesterday", "2 answers") until
  he opens it. His opens and folds are kept per window and master.
- His questions as a list by day (`JumpList`): beside the page when the pane is 1,056px or wider (a container query
  on the face, so it follows the pane, not the window); behind "On this page" with the count at the page's head when
  narrower. A press opens the answer and its day and brings it to the top. Her live question wears the working mark.
- Earlier answers, Start over, the reading line, Next (a question asked while she answers waits above the field and
  says so), the refusal line, the failure words and the loading bones are kept from S2.

**The form that fits.** Words and markdown tables as markdown. A page: a ```page fence of JSON that the window draws
from plain parts in the app's type: text, heading, table, facts, scores, bars, timeline (the house kit's part shapes).
Words and numbers only, never markup, never an address: it fetches nothing and links nowhere. Anything else in the
fence shows as code. In the flow a page is capped at 360px with a faded cut edge; Open page shows it whole in the
app's Modal. "Drawing the page" while it streams. The door for the kit: `pageKitPort.set(Body)` (SisterPage.tsx).

**Tell the master.** One press drafts, in the master's own field, after whatever he had typed (chips and files kept):

```
From the sister, asked “Why did the captions go back?” at 2:14 PM:
> The council sent Review the captions back at round 2 with two findings.

Send Review the captions to round 3 with both findings fixed.
```

The last line is her own suggested order, in his voice, from a ```tell fence she ends an answer with when there is a
step for the master (kept off the page); with none, the line is left for him. The face calls `onTold`. When he sends a
message that still carries the draft's first line, the composer tells her face (`noteComposerSent`) and it calls the
new `onReturn` prop once; her page opens on that answer. Another Tell, or an hour, ends the wait.

## The walls

| What | Wall | Test |
| --- | --- | --- |
| Tell never sends | tell.ts writes a draft and makes no call | tell.test.ts: no link touched; SisterFace.dom: no `sister.open` |
| Her face reaches nothing but hers | `call` (client.ts) refuses every method but `SISTER_WINDOW_METHODS` (her seven) before any link | tell.test.ts: six other methods refused, no link |
| No other path in her files | no `lib/connection`, `.request(` or `registry.link` outside client.ts; no `session.send`, `sendMessage`, `onSubmit(` | tell.test.ts reads the folder |
| A page fetches nothing | hand-checked shapes, every field words or a number; drawn as text | answer.test.ts (html, pictures, links, unknown fields refused), SisterFace.dom (no img, iframe, a, script) |
| No new tool, write or network | her tools, harness and host reads are untouched; only her prompt's words grew (2,641 of 3,072 bytes) | prompt.test.ts, promptBudget row |

The composer's listener only hears what was sent; it cannot hold or change a send.

## Files

- New: oneDocket/features/sister/answer.ts (blocks, `leadOf`, `leadParagraph`), page.ts (the shapes), living.ts (days,
  folds), SisterPage.tsx (the page, `pageKitPort`); tests answer.test.ts, living.test.ts, sister/prompt.test.ts.
- Changed: SisterFace.tsx (the living page; `onReturn`), tell.ts, client.ts (the refusal), SisterFace.preview.tsx,
  SisterFace.dom.test.tsx, tell.test.ts; lib/composerDrafts.ts (`onComposerSent`, `noteComposerSent`);
  chrome/Composer.tsx (one line after a send is taken); server/sister/prompt.ts (forms and the tell fence);
  shared/promptBudget.ts (the note's number); docs/agents/sister.md.
- CLAUDE.md: unchanged (the base's one Sister line still names the doc).

## For the page build (the seam)

`SisterFaceProps` gains `onReturn?: () => void`: "he sent what Tell drafted; bring her face back". On a wide window,
where both are on screen, the page may leave it unset. `onTold` is as before. Still owed by the page build: the one
`bindSideFace("sister", sisterFace)` line in OneApp.tsx.

## Proved here

- Tests I touched or wrote, all green: `NODE_ENV=test bunx vitest run src/renderer/src/oneDocket/features/sister
  src/main/server/sister/prompt.test.ts src/renderer/src/lib/composerDrafts.test.ts` (6 files, 49 tests).
- Typecheck of the renderer passed once mid-build, before the last edits; after the master's order, typecheck and guards: left to
  landing. Before that order one guards run named five findings in my files (the compiler ratchet in Loaded and the
  field's try/finally, DialogContent outside a shell, two scrollers with no horizontal rule, a focus ring class); each
  is fixed in the code, not run again. Three more failed that are not this branch's: accessGuard on the base's
  sister/open.ts (`permission: 'safe'`), gate.test.ts's screen steps (this Mac's screen), promptBudget's
  bridge.tools.master rows (fixed on origin/master after the base was cut).
- Pictures from `bun scripts/ui-preview.ts` (made-up batch "Publish the guide"), in `.handoff-pictures/` of the last
  commit: Living, Reading, Empty, Loading, Refused at 1440; LivingNarrow and ReadingNarrow at the 400px pane; each dark
  and light. impeccable's detector: no findings.

## Not proved

- A running window: the master page's pane is not landed, so no window drove Tell → send → return; the return is
  proved by DOM tests over the real draft store and composer bus.
- Her model writing a page or a tell fence: her prompt asks for them; no live answer here (no model on this Mac's
  test path). The parser draws whatever she writes, and shows a bad page as code.
- Scroll glide, the list's mark following the scroll, the page's faded edge: real layout, not in jsdom or a still.

## For the master's proof on his data (box)

Picture, at 1440 and the 400px pane, dark and light: a master with a day of earlier answers (the Yesterday row, then
opened); today's page with more than three answers (folded lines, one opened, then Fold); the list beside the page
and On this page in the pane (press a row: it opens and comes to the top); one question that asks for "the week on one
page" (her page, Open page); a question asked while she answers (Next above the field); Tell the master on an answer
with text typed first in the master's field (the field holds his text then the draft), then Send there, and the pane
back on that answer.

## Decisions

- Forms from her words, not new tools: a markdown table and a ```page fence; pictures wait for S3's picture read.
- The draft is readable text, not the forwarded tag: a head line naming the question and time, her lead quoted, her
  order or his.
- Her order comes from a ```tell fence she writes; with none, the line is his.
- The return waits for a send that carries the draft's head line, then calls a new `onReturn`; an hour ends it.
- Only an answer past the newest three can Fold; the newest three stand open by rule.
- The list sits beside the page from a 1,056px pane (768 + 32 + 232 + gutters), by container query.
- Keep, "In Resources", "has moved since" and Update are not built: they need Resources and `sister.moved`.

## Fixes after review

The Opus review of the page (security 7, council 7). Typecheck and guards: left to landing. Touched tests: 63, green
(`NODE_ENV=test bunx vitest run src/renderer/src/oneDocket/features/sister src/main/server/sister/prompt.test.ts
src/renderer/src/lib/composerDrafts.test.ts`).

| # | Found | Changed | Proved by |
| --- | --- | --- | --- |
| MUST 1 | The draft put her words into his field as they were: a planted `</user-steer>` or `<master-message>` could end his steer or read as host framing | `sealed` exported from shared/forward.ts; tellDraft seals the quote, her order and the question | tell.test.ts (steer end, master message, forward in quote, order and question) |
| MUST 2 | A window open past midnight filed a new answer under an old day | Days read against the newest question when it is later (`pageNow`); a day she answers in is never folded | living.test.ts |
| MUST 3 | "Drawing the page" spun on an ended answer | `answerParts(text, ended)`: an open fence on an ended answer is code | answer.test.ts |
| MUST 4 | What Tell drafts was unseen before the press | Her order as one muted, truncated line in the control; the name is "Tell the master: <order>" | SisterFace.dom |
| 1 | Two presses, two drafts | A draft already in the field is not added again | tell.test.ts |
| 2 | No sign on a wide window that Tell did anything | "In the master's field", a quiet status line on that answer until he sends it. The master's field taking focus with the caret at the draft's end is the page build's `onTold`: to prove once its pane lands | SisterFace.dom |
| 3 | The return wait outlived its hour | A timer ends it at an hour; `endTell` ends it with the face when no page binds `onReturn` (a page that binds it keeps the wait, since a narrow pane may take her face away while he types to the master) | tell.test.ts (fake clock; end) |
| 4 | Chat-shaped loading bones | `PageBones`: the page's own parts on sample words, two folded rows over an open answer | pictures (Loading) |
| 5 | The 360px cap could leave a heading alone at its foot | `capAt`: the cap ends above a heading that would show with under 40px of its part | answer.test.ts (five cases) |
| 6 | A time at 13px folded, 12px open | 12px both | pictures |
| 7 | "Earlier answers" read as a day label | Muted | pictures |
| 8 | Fold said nothing of what it folds | `aria-expanded`, name "Fold <question>", no pressed fill | SisterFace.dom |
| 9 | The list beside the page was held to the window's height | Held to the pane's scroller (measured) | code |
| 11 | A draft could carry his "just go" | `breakGo`: a line of her quote or order that opens with "just go" gets the words in quotes; no line of a draft opens with a bare "just go" | tell.test.ts |

Point 10 is the base's, fixed there. Decisions: the wait outlives the face when a page binds `onReturn` (else the
narrow pane would never bring him back); her order is hidden on the control once its draft is waiting, so the line
under it reads only "In the master's field".

On the rebase onto origin/master (the sister landed, c1143719c): her face keeps the base's Start over with Undo
(`sister.restore`, now the seventh call her face may make), the refused master's one empty state, the question held as
Next when the host says she is busy, and the field's length cap; the living page, its forms and Tell are as above. My
commits are squashed to one; the pictures follow it.

**Second look (security 9, council 9), three small fixes.**
- `sealed` (shared/forward.ts) breaks the host's tags in any case (`</USER-STEER>`, `<Master-Message>`), for forwards
  and Tell alike; forward.test.ts and tell.test.ts.
- "In the master's field" goes whenever the wait ends: a send without the draft's head line (he changed or dropped
  it) ends the wait with no return, as do an hour and another Tell; `tellMaster` takes an `ended` callback and the face
  ends a page-less wait with `tellWaiting`/`endTell` at unmount; tell.test.ts and SisterFace.dom.
- The page cap is measured again whenever its parts move (a ResizeObserver on the box and its content, and once the
  fonts are in), and `capAt` also ends above a heading when the cap falls in the gap before its part. Proved in
  headless Chrome on the real component with the Living page's data: the cap ended at 288px above "Still out" at
  768px and at 348px at 368px (`.handoff-pictures/cap.768.png`, `cap.368.png`). The ui-preview stills draw the
  markup without running scripts, so they still show the first layout's 360px.
