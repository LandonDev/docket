import { schemeSource, type Theme } from '../../lib/seedScheme'

export type { Theme }
export type Themes = { code: Theme; work: Theme }

export const NAV_THEMES: Themes = { code: 'dark', work: 'light' }

export function parseThemes(value: string | undefined): Themes | undefined {
  if (value === undefined) return undefined
  const pair = /^(dark|light)\/(dark|light)$/.exec(value)
  if (!pair) throw new Error('--themes takes Code/Work, each dark or light')
  return { code: pair[1] as Theme, work: pair[2] as Theme }
}

/** Every repo wears `code` and every job `work`, set on each workspace (lib/seedScheme.ts). */
export function themeSource(themes: Themes): string {
  return schemeSource(themes)
}
