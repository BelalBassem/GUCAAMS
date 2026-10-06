import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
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

function TimeRanges({ ranges }) {
  if (!ranges.length) return <span className="font-sans text-ink-muted">None</span>
  return (
    <span className="flex flex-col">
      {ranges.map((range) => (
        <span key={range.id}>
          {range.from}–{range.to}
        </span>
      ))}
    </span>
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
      <div className="grid gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" aria-busy="true" aria-label={`Loading ${firstName}'s preferences`}>
        <Skeleton className="h-90 w-full rounded-lg" />
        <Skeleton className="h-60 w-full rounded-lg" />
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

  const preferred = preferences.timeRanges.filter((range) => range.kind === RANGE_KINDS.PREFER)
  const avoided = preferences.timeRanges.filter((range) => range.kind === RANGE_KINDS.AVOID)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-section font-semibold text-ink-strong">Latest submitted preferences</h2>
          <Badge tone="outline" dot={false}>
            <Icon name="lock" size={12} />
            Read-only
          </Badge>
        </div>
        <span className="text-small text-ink-muted">
          Last updated by {firstName}, {formatDateTime(data.updatedAt)}
        </span>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card>
          <Card.Header title="Priority order" actions={<span className="text-small text-ink-muted">1 matters most</span>} />
          <Card.Body className="flex flex-col gap-3">
            <p className="text-small text-ink-muted">Preferences are a request, not a guarantee. When they can't all be met, follow this order from the top.</p>
            {items.length ? (
              <ol className="flex flex-col gap-2">
                {items.map((item, index) => (
                  <li key={item.key} className="flex items-center gap-3 rounded-md border border-line px-3 py-2">
                    <span className={cn('grid size-6 shrink-0 place-items-center rounded-full font-mono text-caption font-semibold', index === 0 ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink')}>
                      {index + 1}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-body font-medium text-ink-strong">{item.title}</span>
                      <span className="text-caption text-ink-muted">{item.category}</span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-small text-ink-muted">{firstName} left a note only; there is nothing to rank.</p>
            )}
          </Card.Body>
        </Card>

        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <Card.Header title="Days" />
            <Card.Body>
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {DAYS.map((day) => {
                  const choice = DAY_BADGES[preferences.days[day.key]]
                  return (
                    <li key={day.key} className={cn('flex flex-col gap-1.5 rounded-md border p-2.5', preferences.days[day.key] === DAY_CHOICES.DAY_OFF ? 'border-ink-strong' : 'border-line')}>
                      <span className="text-small font-semibold text-ink-strong">
                        <abbr title={day.label} className="no-underline">
                          {day.short}
                        </abbr>
                      </span>
                      {choice ? (
                        <Badge tone={choice.tone} dot={false} className="self-start">
                          {choice.label}
                        </Badge>
                      ) : (
                        <span className="text-caption leading-5.5 text-ink-muted">No preference</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </Card.Body>
          </Card>
          <Card>
            <Card.Header title="Times, groups and note" />
            <Card.Body>
              <dl className="grid gap-4 sm:grid-cols-3">
                <Detail label="Preferred time" mono>
                  <TimeRanges ranges={preferred} />
                </Detail>
                <Detail label="Avoided time" mono>
                  <TimeRanges ranges={avoided} />
                </Detail>
                <Detail label="Preferred groups">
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
                </Detail>
                <Detail label="Note" className="sm:col-span-3">
                  {preferences.note ? <span className="whitespace-pre-line text-ink">{preferences.note}</span> : <span className="text-ink-muted">No note</span>}
                </Detail>
              </dl>
            </Card.Body>
          </Card>
        </div>
      </div>
    </div>
  )
}
