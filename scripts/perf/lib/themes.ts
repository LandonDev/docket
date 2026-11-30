export type Theme = 'dark' | 'light'
export type Themes = { code: Theme; work: Theme }

export const NAV_THEMES: Themes = { code: 'dark', work: 'light' }

export function parseThemes(value: string | undefined): Themes | undefined {
  if (value === undefined) return undefined
  const pair = /^(dark|light)\/(dark|light)$/.exec(value)
  if (!pair) throw new Error('--themes takes Code/Work, each dark or light')
  return { code: pair[1] as Theme, work: pair[2] as Theme }
}

export function themeSource({ code, work }: Themes): string {
  return `localStorage.setItem('docket.colorScheme', ${JSON.stringify(code)});
    localStorage.setItem('docket.colorScheme.work', ${JSON.stringify(work)});
    localStorage.removeItem('docket.motion');`
}
