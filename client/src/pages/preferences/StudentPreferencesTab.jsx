import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { getStudentPreferences } from '../../services/preferencesService.js'
import { cn } from '../../utils/cn.js'
import { formatDate, formatDateTime } from '../../utils/formatters.js'
import { DAY_CHOICES, RANGE_KINDS, rankedItems } from '../../utils/preferences.js'
import { DAYS } from '../../utils/timetable.js'

// How each day choice is drawn. The word carries the meaning; the tone only supports it.
const DAY_BADGES = {
  [DAY_CHOICES.PREFER]: { label: 'Prefer', tone: 'success' },
  [DAY_CHOICES.AVOID]: { label: 'Avoid', tone: 'warning' },
  [DAY_CHOICES.DAY_OFF]: { label: 'Day off', tone: 'done' },
}

// One row: what it is on the left, the student's answer on the right.
function Row({ label, help, children }) {
  return (
    <div className="grid gap-x-8 gap-y-2 py-3.5 first:pt-0 last:pb-0 md:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="flex flex-col gap-0.5">
        <span className="text-body font-medium text-ink-strong">{label}</span>
        {help ? <span className="text-caption text-ink-muted">{help}</span> : null}
      </dt>
      <dd className="min-w-0 text-body text-ink-strong">{children}</dd>
    </div>
  )
}

/**
 * Preferences tab of the student detail hub: the latest scheduling preferences
 * an advising student submitted, in priority order (req 58). Read-only.
 *
 * student: { id, fullName }
 */
export default function StudentPreferencesTab({ student }) {
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['preferences', 'student', student.id], queryFn: () => getStudentPreferences(student.id) })
  const firstName = student.fullName.split(' ')[0]

  if (isPending) {
    return (
      <div aria-busy="true" aria-label={`Loading ${firstName}'s preferences`}>
        <Skeleton className="h-100 w-full rounded-lg" />
      </div>
    )
  }

  if (error) {
    return (
      <Card>
        <ErrorState title={`Couldn't load ${firstName}'s preferences`} error={error} onRetry={refetch} />
      </Card>
    )
  }

  const { preferences } = data
  const items = rankedItems(preferences)
  const deadline = formatDate(data.advisingDeadline)

  // Nothing was ever submitted, or everything was cleared.
  if (!data.updatedAt || (!items.length && !preferences.note)) {
    return (
      <Card>
        <EmptyState
          icon="sliders"
          title="No preferences submitted"
          description={`${firstName} hasn't sent scheduling preferences for this term. Students can submit them until the advising deadline, ${deadline}.`}
        />
      </Card>
    )
  }

  return (
    <Card>
      <Card.Header
        title="Latest submitted preferences"
        description={`Last updated by ${firstName}, ${formatDateTime(data.updatedAt)}`}
        actions={
          <Badge tone="outline" dot={false}>
            <Icon name="lock" size={12} />
            Read-only
          </Badge>
        }
      />
      <Card.Body>
        <dl className="flex flex-col divide-y divide-line">
          <Row label="Priority" help="A request, not a guarantee. When not everything fits, follow this order, 1 first.">
            {items.length ? (
              // Two columns on wider screens, read down the first column and then the second.
              <ol className="grid gap-1.5 lg:grid-flow-col lg:grid-cols-2" style={{ gridTemplateRows: `repeat(${Math.ceil(items.length / 2)}, auto)` }}>
                {items.map((item, index) => (
                  <li key={item.key} className="flex min-w-0 items-center gap-2.5 rounded-md border border-line px-2.5 py-1.5">
                    <span className={cn('grid size-5.5 shrink-0 place-items-center rounded-full font-mono text-caption font-semibold', index === 0 ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink')}>
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 text-small font-medium text-ink-strong">{item.title}</span>
                    <span className="hidden shrink-0 text-caption text-ink-muted sm:inline">{item.category}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <span className="text-small text-ink-muted">{firstName} left a note only; there is nothing to rank.</span>
            )}
          </Row>
          <Row label="Days">
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3 xl:grid-cols-6">
              {DAYS.map((day) => {
                const choice = DAY_BADGES[preferences.days[day.key]]
                return (
                  <li key={day.key} className="flex items-center gap-2">
                    <abbr title={day.label} className="w-9 shrink-0 text-small font-semibold text-ink-strong no-underline">
                      {day.short}
                    </abbr>
                    {choice ? (
                      <Badge tone={choice.tone} dot={false}>
                        {choice.label}
                      </Badge>
                    ) : (
                      <span className="text-caption text-ink-muted">No preference</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </Row>
          <Row label="Time of day">
            {preferences.timeRanges.length ? (
              <span className="flex flex-wrap gap-x-5 gap-y-1">
                {preferences.timeRanges.map((range) => (
                  <span key={range.id} className="flex items-center gap-2">
                    <Badge tone={range.kind === RANGE_KINDS.AVOID ? 'warning' : 'success'} dot={false}>
                      {range.kind === RANGE_KINDS.AVOID ? 'Avoid' : 'Prefer'}
                    </Badge>
                    <span className="font-mono">
                      {range.from}–{range.to}
                    </span>
                  </span>
                ))}
              </span>
            ) : (
              <span className="text-ink-muted">None</span>
            )}
          </Row>
          <Row label="Preferred groups">
            {preferences.groups.length ? (
              <span className="flex flex-wrap gap-1.5">
                {preferences.groups.map((group, index) => (
                  <Badge key={group} tone="outline" dot={false} className="font-mono">
                    {index + 1}. {group}
                  </Badge>
                ))}
              </span>
            ) : (
              <span className="text-ink-muted">None</span>
            )}
          </Row>
          <Row label="Note">
            {preferences.note ? <span className="whitespace-pre-line text-ink">{preferences.note}</span> : <span className="text-ink-muted">No note</span>}
          </Row>
        </dl>
      </Card.Body>
    </Card>
  )
}
