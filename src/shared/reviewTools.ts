/*
 * The review tools' names and words (docs/agents/reviews.md), shared by
 * Claude's in-process tools (src/main/server/apptools.ts) and the app bridge
 * (scripts/app-mcp-bridge.mjs; app-bridge.test.ts keeps the two equal).
 */

export const REVIEW_REQUEST_TOOL = 'review_request'
export const REVIEW_READ_TOOL = 'review_read'
export const REPORT_REVIEW_TOOL = 'report_review'

export const REVIEW_REQUEST_DESCRIPTION =
  "Ask the host to review this thread's branch: it runs a recipe's reviewers (Council by default) side by side, read-only, on a checkout of your head, and answers each reviewer's score and the findings. A reviewer that is limited or not here is skipped and named. Called again after you commit fixes, it starts the second look. A message into your turn makes it answer NOT REVIEWED YET; the result then comes as a <review-report>."
export const REVIEW_REQUEST_PARAMS = {
  recipe: 'The recipe by name (Council, Screens). Defaults to Council.',
  kind: "The kind of work: screens, plumbing, security, plan, docs or other. Read from the paths when left out.",
  branch: "The branch to review. Defaults to the branch this thread's directory is on.",
  note: 'Your hand-off words for the reviewers: what changed and what to look at. Passed to them as your words.',
  thread: "A master: the id of one of its threads to review instead of its own branch.",
  cancel: 'true: stop the review that is open.'
} as const

export const REVIEW_READ_DESCRIPTION = 'One finding of your newest review in full: its body, who raised it and its state.'
export const REVIEW_READ_PARAMS = { id: 'The finding, as the list names it: M1, S2.', review: 'A review id; defaults to your newest.' } as const

export const REPORT_REVIEW_DESCRIPTION =
  'Your whole review, once, when you are done: your score out of 10, one line, every finding, and what you checked and could not. Only this call counts; prose in your reply is not read.'
export const REPORT_REVIEW_PARAMS = {
  score: 'Your exact score out of 10 for whether the change is ready to land.',
  said: 'One line on the change.',
  findings: 'Every finding, most severe first; empty when the change is sound.',
  kind: 'must: it may not land without the fix; should: it would be better.',
  title: 'The finding in one sentence.',
  body: 'What is wrong and how it goes wrong.',
  fix: 'What to do about it, in a line.',
  file: 'Repo-relative path of the file it is in.',
  line: '1-indexed line it anchors to.',
  category: 'correctness, security, his-rule, look, words, tests, docs, speed, scope, or your own word.',
  checked: 'What you verified.',
  unchecked: 'What you could not verify.',
  earlier: 'A second look: your word on each earlier finding still open (fixed, open, or withdrawn for one you raised).'
} as const
