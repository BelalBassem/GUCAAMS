import { toPreferences } from '../services/preferencesService.js'
import { rankedItems } from '../utils/preferences.js'

// Use the same priority/wording as the Preferences tab, with the exact-term
// object supplied by the builder. Its API supplies no submission timestamp.
export default function BuilderPreferences({ preferences }) {
  const normalized = toPreferences(preferences)
  const items = rankedItems(normalized)
  return (
    <section aria-labelledby="builder-preferences" className="border-t border-line pt-5">
      <h3 id="builder-preferences" className="font-semibold text-ink-strong">
        Student preferences
      </h3>
      <p className="mt-1 text-small text-ink-muted">Scheduling requests for this term; optional.</p>
      {items.length ? (
        <ol className="mt-3 flex list-inside list-decimal flex-col gap-2 text-small">
          {items.map((item) => (
            <li key={item.key}>
              {item.title}
              <span className="block text-caption text-ink-muted">{item.category}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-small text-ink-muted">No scheduling preferences submitted.</p>
      )}
      {normalized.note ? (
        <p className="mt-3 whitespace-pre-wrap text-small">
          <strong>Note: </strong>
          {normalized.note}
        </p>
      ) : null}
    </section>
  )
}
