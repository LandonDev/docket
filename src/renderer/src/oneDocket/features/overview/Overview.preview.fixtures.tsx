const needs = (container: HTMLElement) => {
  const tab = [...container.querySelectorAll<HTMLElement>('[role=tab]')].find(el => el.textContent?.startsWith('Needs you'))
  tab?.click()
}

export default [
  { name: 'Running, a busy batch', props: { count: 12 } },
  { name: 'Needs you', props: { count: 12 }, prepare: needs },
  { name: 'Running, one thread', props: { count: 1 } },
  { name: 'Nothing running', props: { count: 0 } }
]
