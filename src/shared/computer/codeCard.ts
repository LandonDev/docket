/**
 * A one-time code on a card (docs/computer-protocol.md "A code on a card"): a thread that meets a field asking for a
 * sign-in code calls `type` with `code: true` and no text. The host asks him on a card that names the app, the site
 * and the field and shows the window; he types the code into the card, and the host types it into the field. The
 * code never passes through the model: not the call, the result, the transcript, the journal or a log. The card is
 * an `approval-request` row whose tool is `computer_code`, its input this shape; the code comes back through
 * `computer.code`, which writes no row. Away and Full access never answer it, and it lapses when the field goes.
 */

export const CODE_CARD_TOOL = 'computer_code'
/** The longest code the card takes: one-time codes are 4 to 10 characters; a recovery code is longer. */
export const CODE_MAX = 64

export interface CodeCardInput {
  app: string
  /** the browser tab's title, else the window's */
  site: string | null
  /** the field, as the read names it: `text field "Code"` */
  field: string
  /** the window when the card was asked, on the thread's own host */
  picture?: { path: string; width: number; height: number }
}

/** The card's title, which is also its line in a notice: "Enter the code for Cloudflare". */
export const codeCardTitle = (input: Pick<CodeCardInput, 'app' | 'site'>): string => `Enter the code for ${input.site || input.app}`

/** A code card's input from an approval row, or null for any other row. */
export function codeCardOf(toolName: string | undefined, input: unknown): CodeCardInput | null {
  if (toolName !== CODE_CARD_TOOL || !input || typeof input !== 'object') return null
  const { app, site, field, picture } = input as Record<string, unknown>
  if (typeof app !== 'string' || typeof field !== 'string' || (site !== null && typeof site !== 'string')) return null
  const p = picture as { path?: unknown; width?: unknown; height?: unknown } | undefined
  const shot = p && typeof p.path === 'string' && typeof p.width === 'number' && typeof p.height === 'number' ? { path: p.path, width: p.width, height: p.height } : undefined
  return { app, site: site ?? null, field, ...(shot ? { picture: shot } : {}) }
}

/** What the code a card takes may be: printable, no line breaks, at most CODE_MAX characters. */
export const isCode = (code: string): boolean => code.length > 0 && [...code].length <= CODE_MAX && !/[\u0000-\u001f\u007f]/.test(code)

// ── the thread's answers ────────────────────────────────────────────────

export const CODE_LINES = {
  declined: 'refused: the person gave no code, so nothing was typed. Stop at this sign-in and say in your report that it needs them; do not look for another way in.',
  lapsed: 'the code field went away before the person gave a code, so nothing was typed. Read the window again; if it asks for a code again, ask again.',
  password: (field: string): string =>
    `refused: ${field} is a password field. A password is the person's own and no card asks for one: stop at this sign-in and say in your report that it needs them.`,
  bridged:
    "refused: a code card is asked only of a thread on the computer it drives. Ask the person, in your reply, to type the code into the field themself, and leave the window as it is.",
  noRead: 'refused: code needs the field from your latest read of this window; read it with computer_observe first.'
} as const
