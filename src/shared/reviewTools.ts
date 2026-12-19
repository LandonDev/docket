/*
 * The review tools' names and words (docs/agents/reviews.md), shared by
 * Claude's in-process tools (src/main/server/apptools.ts) and the app bridge
 * (scripts/app-mcp-bridge.mjs; app-bridge.test.ts keeps the two equal).
 */

export const REVIEW_REQUEST_TOOL = 'review_request'
export const REVIEW_READ_TOOL = 'review_read'
export const REPORT_REVIEW_TOOL = 'report_review'

export const REVIEW_REQUEST_DESCRIPTION =
  "Ask the host to review your branch: a recipe's reviewers (Council by default) read it side by side, read-only, and it answers each score and the findings. Call again after committing fixes for the second look."
export const REVIEW_REQUEST_PARAMS = {
  recipe: 'Recipe name; default Council.',
  kind: 'Kind of work; read from the paths if left out.',
  branch: "Defaults to your folder's branch.",
  note: 'Your words to the reviewers on what changed.',
  thread: 'A master: one of its threads to review.',
  cancel: 'true: stop the open review.'
} as const

export const REVIEW_READ_DESCRIPTION = 'One finding of your newest review in full.'
export const REVIEW_READ_PARAMS = { id: 'The finding: M1, S2.', review: 'Review id; default your newest.' } as const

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
