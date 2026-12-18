import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '../../../components/ui/select'
import { filters, views, type Criteria, type Filter, type Sort, type View } from './model'

function Choice<T extends string>({
  name,
  value,
  options,
  count,
  change
}: {
  name: string
  value: T
  count?: number
  options: readonly T[]
  change: (value: T) => void
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        if (v !== null) change(v)
      }}
    >
      <SelectTrigger aria-label={name} size="sm">
        <SelectValue>{value}{count != null && ' ' + count}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem value={option} key={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
const ranges = { 'All time': 0, '30 minutes': 30, '1 hour': 60, '24 hours': 1440, '7 days': 10080 }
const scales = { '30 min': 30, '1 hour': 60, '6 hours': 360, '24 hours': 1440 }
function label<T extends string>(options: Record<T, number>, minutes: number) {
  return (Object.keys(options) as T[]).find((key) => options[key] === minutes)!
}

function workspaceLabel(scope: string, selected?: { name: string }) {
  if (!scope) return 'All workspaces'
  const label = selected?.name
  return label || 'Unavailable workspace'
}

export function Controls({
  view,
  choose,
  criteria,
  edit,
  counts,
  spaces,
  scale,
  resize
}: {
  view: View
  choose: (view: View) => void
  criteria: Criteria
  edit: (patch: Partial<Criteria>) => void
  counts: Record<Filter, number>
  spaces: { name: string; key: string }[]
  scale: number
  resize: (scale: number) => void
}) {
  const { filter, scope, query, sort, minutes } = criteria
  const hidden = counts.All - counts.Active
  const selected = spaces.find(s => s.key === scope)
  return (
    <header className="ov-header">
      <div className="ov-tools">
        <h2 className="sr-only">Overview</h2>
        <Choice name="View" value={view} options={views} change={choose} />
        <Select
          value={scope}
          onValueChange={(v) => {
            if (v !== null) edit({ scope: v })
          }}
        >
          <SelectTrigger aria-label="Workspace" size="sm" className="min-w-0 max-w-52">
            <SelectValue>{workspaceLabel(scope, selected)}</SelectValue>
          </SelectTrigger>
          <SelectContent className="w-auto max-w-[90vw]">
            <SelectItem value="">All workspaces</SelectItem>
            {spaces.map((s) => (
              <SelectItem key={s.key} value={s.key}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          type="search"
          className="ov-search"
          aria-label="Find a thread or model"
          placeholder="Find a thread or model"
          value={query}
          onChange={(e) => edit({ query: e.target.value })}
        />
        <Choice<Sort> name="Sort by" value={sort} options={['Activity', 'Newest', 'Oldest']} change={(sort) => edit({ sort })} />
      </div>
      <div className="ov-tools ov-filters flex-wrap">
        {filters.map((f) => (
          <Button
            className="ov-filter"
            aria-label={f + ' ' + counts[f]}
            key={f}
            size="sm"
            variant="ghost"
            aria-pressed={filter === f}
            onClick={() => edit({ filter: f })}
          >
            {f}
            <span className="tabular-nums text-muted-foreground">{counts[f]}</span>
          </Button>
        ))}
        <div className="ov-compact">
          <Choice name="Filter" value={filter} count={counts[filter]} options={filters} change={(filter) => edit({ filter })} />
        </div>
        {hidden > 0 && (filter === 'Active' || filter === 'All') && (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground tabular-nums pointer-coarse:min-h-11"
            aria-expanded={filter === 'All'}
            onClick={() => edit({ filter: filter === 'All' ? 'Active' : 'All' })}
          >
            {filter === 'All' ? 'Hide' : 'Show'} {hidden} finished
          </Button>
        )}
        <Choice
          name="Time range"
          options={Object.keys(ranges) as (keyof typeof ranges)[]}
          value={label(ranges, minutes)}
          change={(v) => edit({ minutes: ranges[v] })}
        />
        {view === 'Timeline' && (
          <Choice
            name="Scale"
            options={Object.keys(scales) as (keyof typeof scales)[]}
            value={label(scales, scale)}
            change={(v) => resize(scales[v])}
          />
        )}
      </div>
    </header>
  )
}
