import { GATE_QUESTIONS_AT_MOST } from '@shared/work/meet'

/**
 * What the meet tools accept (tools.ts), in one place, and the held card's bounds sized from it (acts.ts
 * `MeetPublishSchema`): every poll or page a tool may save as a draft can be held for his press. The inputs are the
 * makers' own limits (twelve questions, as the gate builder takes), so a thread drafts what he could draft by hand,
 * and the card shows all of it: nothing he must read before Publish is cut.
 */
export const MEET_LIMITS = {
  title: 200,
  note: 2000,
  questions: GATE_QUESTIONS_AT_MOST,
  label: 200,
  options: 30,
  option: 100,
  lengths: 6,
  domains: 10,
  domain: 100,
  place: 300,
  invitees: 50,
  name: 80,
  email: 254
} as const

const L = MEET_LIMITS

/**
 * The most lines a card's words take (words.ts `pageWords`, the longer of the two): the note, each length over its
 * questions, the rules, the gate over its questions, then the calendar, booking, changes, mail, ends and the address.
 */
export const CARD_LINES = 1 + L.lengths * (1 + L.questions) + 1 + (1 + L.questions) + 6

/**
 * The longest line a card's words hold: a poll's Asked, every person by name and address, with room for each one's
 * own words (", must attend") and the line's. A question with every choice, or the note, is shorter.
 */
export const CARD_LINE = L.invitees * (L.name + L.email + 20) + 200
