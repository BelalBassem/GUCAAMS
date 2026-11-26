import { toPreferences } from '../services/preferencesService.js'
import { rankedItems } from '../utils/preferences.js'
import { cn } from '../utils/cn.js'

// Use the same priority/wording as the Preferences tab, with the exact-term
// object supplied by the builder. Its API supplies no submission timestamp.
// Laid out across, in priority order, so it takes a line or two, not a column.
export default function BuilderPreferences({ preferences }) {
  const normalized = toPreferences(preferences)
  const items = rankedItems(normalized)
  return (
    <section aria-labelledby="builder-preferences" className="border-t border-line pt-5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 id="builder-preferences" className="font-semibold text-ink-strong">
          Student preferences
        </h3>
        <p className="text-caption text-ink-muted">In priority order; optional for this term.</p>
      </div>
      {items.length ? (
        <ol className="mt-2.5 flex flex-wrap gap-1.5">
          {items.map((item, index) => (
            <li key={item.key} title={item.category} className="inline-flex items-center gap-1.5 rounded-md border border-line py-1 pr-2.5 pl-1 text-small text-ink-strong">
              <span className={cn('grid size-5 shrink-0 place-items-center rounded-full font-mono text-caption font-semibold', index === 0 ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink')}>
                {index + 1}
              </span>
              {item.title}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-small text-ink-muted">No scheduling preferences submitted.</p>
      )}
      {normalized.note ? (
        <p className="mt-2.5 whitespace-pre-wrap text-small">
          <span className="font-medium text-ink-strong">Note: </span>
          {normalized.note}
        </p>
      ) : null}
    </section>
  )
}
