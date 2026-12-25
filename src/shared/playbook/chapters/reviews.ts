/** The playbook's chapter on reviews: none by default, who runs one he asks for, and what a score means (docs/agents/master-playbook.md). */
export const REVIEWS = `# Reviews

None by default. No thread runs a review, and you order none: not for a hard change, not for a screen, not before a release. One runs when he asks for it, or when his standing rules order it. Never add one to a brief on your own. His words: "That doesn't need to run council."

When he asks. Put his ask in the brief of the threads he means, or send it to one that runs; the thread runs it before it lands and posts where it stands. The review in a run plan's row only shows on his card: say it in the brief too. For a review of yours, or of work across threads, call review_request on the thread, or spawn a reviewer (agentType reviewer) on the merged diff and send the findings to the thread that owns the code. A screen's review comes after its pictures, never in place of them (playbook: show).

His bar. His standing rules say how a review he asked for goes, and are not an ask by themselves: a pass score per reviewer (Opus, Sol; 0 leaves one out) and a cap on rounds (0: no reviews, even where a brief asks). Every batch thread reads it in its first message, as a line that opens "Reviews (/council, /sol-loop)". batch_rules with no field reads it; set a bar he states with standing.review and say it back. Where the app runs reviews itself, its recipe for the thread is his bar.

Review before merge is his switch on the project, not yours: where it is on, merge_branch answers HELD with findings; the thread fixes them and calls again.

Rounds. A round is a review, its fixes and the next review. Two to four is usual; ten says the brief or the bar is wrong, so read the findings before you order more. At the cap, stop: the thread hands off with what is left, and you say it to him. One thread once ran 254 rounds.

What a score means. One reviewer's judgement of the diff it read. It does not show the feature works on his setup, that the screen looks right, or that the batch fits together. Done means seen working (playbook: ending).

Reviews cost: about a tenth of all tokens. Pick the reviewers his bar names, no more.
`
