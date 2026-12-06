import { useMemo } from 'react'
import { Combobox, ComboboxCollection, ComboboxContent, ComboboxEmpty, ComboboxGroup, ComboboxItem, ComboboxLabel, ComboboxList, ComboboxSearch, ComboboxSeparator, ComboboxTrigger } from '@renderer/components/ui/combobox'
import { Globe } from '../icons'
import { zoneChoices, zoneLong, type ZoneChoice } from '../zone'

type Run = { value: string; items: ZoneChoice[] }

/**
 * The visitor's zone, found for them and changed in one select: the zone's
 * everyday name on the trigger, every zone the browser knows in the list by
 * its city, searchable, grouped by region.
 */
export function ZonePicker({ zone, his, at, locale, onChange }: { zone: string; his: string; at: number; locale: string; onChange: (zone: string) => void }) {
  const choices = useMemo(() => zoneChoices(at, locale, [zone, his]), [at, locale, zone, his])
  const runs = useMemo(() => {
    const out: Run[] = []
    for (const c of choices) {
      const last = out[out.length - 1]
      if (last && last.value === c.group) last.items.push(c)
      else out.push({ value: c.group, items: [c] })
    }
    return out
  }, [choices])
  const chosen = choices.find((c) => c.value === zone) ?? null
  return (
    <Combobox
      items={runs}
      value={chosen}
      autoHighlight
      itemToStringLabel={(c: ZoneChoice) => `${c.city} ${c.name}`}
      isItemEqualToValue={(a: ZoneChoice, b: ZoneChoice) => a.value === b.value}
      onValueChange={(next: ZoneChoice | null) => {
        if (next && next.value !== zone) onChange(next.value)
      }}
    >
      <ComboboxTrigger aria-label="Time zone" className="max-w-full pointer-coarse:h-11! pointer-coarse:ps-3 pointer-coarse:text-sm">
        <span className="flex min-w-0 items-center gap-2">
          <Globe aria-hidden className="size-4 text-muted-foreground" />
          <span className="min-w-0 truncate">{zoneLong(zone, at, locale)}</span>
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="w-80 max-w-[calc(100vw-2rem)]">
        <ComboboxSearch aria-label="Search time zones" placeholder="Search cities" className="pointer-coarse:h-11 pointer-coarse:[&_input]:text-base" />
        <ComboboxSeparator />
        <ComboboxEmpty>No matches</ComboboxEmpty>
        <ComboboxList>
          {(run: Run) => (
            <ComboboxGroup key={run.value} items={run.items}>
              <ComboboxLabel>{run.value}</ComboboxLabel>
              <ComboboxCollection>
                {(c: ZoneChoice) => (
                  <ComboboxItem key={c.value} value={c} className="pointer-coarse:min-h-11">
                    <span className="flex min-w-0 flex-1 items-baseline gap-1">
                      <span className="truncate text-foreground">{c.city}</span>
                      <span className="truncate text-xs text-muted-foreground">{c.name}</span>
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
