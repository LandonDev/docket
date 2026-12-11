import { CATALOG } from './catalog'

/*
 * A Codex model's own usage bucket, as a line he reads names it
 * (docs/agents/provider-traffic.md "Codex buckets"). aliax-core files such a
 * bucket's windows under `<key>:<span>` (limits/codexBuckets.ts): the key is
 * the bucket's name folded to lowercase words joined by `-`, the span its
 * window's length (`5h`, `week`) or `gate` for the usage poll's "this model is
 * unavailable until". A local twin of the fold, because src/shared takes no
 * aliax-core runtime import. Pure: the phone ports it.
 */

/** The span of a model's availability fact: full or absent, never a share to draw. */
export const CODEX_GATE = 'gate'

export const codexBucketKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/** A model bucket's label taken apart; null for an account's own windows and every other provider's labels. */
export function codexBucketOf(label: string): { key: string; span: string } | null {
  const at = label.lastIndexOf(':')
  return at > 0 && at < label.length - 1 ? { key: label.slice(0, at), span: label.slice(at + 1) } : null
}

/** The labels a Codex model's own bucket may go by, as core's `tiersFor` lists them before it has seen any. */
export const codexScopedLabels = (model: string): string[] => ['5h', 'week', CODEX_GATE].map((span) => `${codexBucketKey(model)}:${span}`)

/** "GPT-6.3 Astra" for `gpt-6-3-astra`: the catalog's own label, else the key read as OpenAI writes its names. */
export function codexModelName(key: string): string {
  const listed = CATALOG.codex.models.find((m) => codexBucketKey(m.id) === key)
  if (listed) return listed.label
  const m = /^gpt-((?:\d+-)*\d+)-(.+)$/.exec(key)
  if (!m) return key
  const words = m[2].split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1))
  return `GPT-${m[1].replace(/-/g, '.')} ${words.join(' ')}`
}

/**
 * What a model limit's `model` reads as: a Codex bucket's label
 * (`gpt-6-3-astra:week`) or bare key (the harness's text names no span) is
 * the model's name; anything else (Claude's "Fable", an Antigravity group) is
 * already a name.
 */
export function limitModelName(model: string): string {
  const key = codexBucketOf(model)?.key ?? model
  return key === codexBucketKey(key) && /^gpt-/.test(key) ? codexModelName(key) : model
}
