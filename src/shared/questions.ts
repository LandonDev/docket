// A question card's rules that the host, the window and the phone share
// (docs/agents/away-from-computer.md "Questions"): which option a model
// recommends, and so what is taken where nobody picks: Away and a
// master's ask setting of `never` (the first option where none is marked),
// and the card's Take all recommended (marked options only).

/** The parts of a `question-request` question these rules read. */
export type AskedQuestion = {
  question: string
  header?: string
  multiSelect?: boolean
  options: readonly { label: string }[]
}

/**
 * How a model marks the option it recommends: "(Recommended)" at the end of
 * the label, which the harnesses' own question tools tell it to write, on the
 * first option.
 */
const RECOMMENDED = /\s*\(recommended\)\s*$/i

export const isRecommended = (label: string): boolean => RECOMMENDED.test(label)

/** A label as a row names it: without the mark. */
export const plainLabel = (label: string): string => label.replace(RECOMMENDED, '').trim() || label

/**
 * The labels taken for a question nobody picks for: the marked option, every
 * marked one where several may be picked, the first where none is marked.
 * Empty for a question with no options, which only words can answer.
 */
export function recommendedOf(question: Pick<AskedQuestion, 'multiSelect' | 'options'>): string[] {
  const marked = question.options.filter((o) => isRecommended(o.label)).map((o) => o.label)
  if (marked.length) return question.multiSelect ? marked : marked.slice(0, 1)
  const first = question.options[0]?.label
  return first ? [first] : []
}

/** Whether every question of a set marks an option: the card offers Take all recommended only then, so it never takes an option nobody recommended. */
export const allRecommended = (questions: readonly Pick<AskedQuestion, 'options'>[]): boolean =>
  questions.length > 0 && questions.every((q) => q.options.some((o) => isRecommended(o.label)))

/** A question as a row names it: its header, else its first line; a "?" stays, anything else ends with ":". */
export function questionName(question: Pick<AskedQuestion, 'question' | 'header'>): string {
  const name = question.header?.trim() || question.question.split(/\r?\n/).find((l) => l.trim())?.trim() || 'A question'
  return /[?:]$/.test(name) ? name : `${name}:`
}

/** One decided question as a row's words: "Auth method: BetterAuth". */
export const decidedLine = (question: Pick<AskedQuestion, 'question' | 'header'>, labels: readonly string[]): string =>
  `${questionName(question)} ${labels.map(plainLabel).join(', ')}`

/**
 * How long the Claude CLI may wait on our AskUserQuestion hook, in seconds.
 * Its default for a hook is ten minutes, after which the question closed
 * unanswered; a timer holds at most 2^31 ms (24.8 days), and past that it
 * fires at once, so this stays under it. A question waits for its answer.
 */
export const QUESTION_HOOK_TIMEOUT_S = 2_000_000
