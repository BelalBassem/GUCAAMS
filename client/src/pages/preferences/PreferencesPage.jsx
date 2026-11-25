import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import ToggleChip from '../../components/ui/ToggleChip.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getMyPreferences, saveMyPreferences } from '../../services/preferencesService.js'
import { cn } from '../../utils/cn.js'
import { formatDate, formatDateTime } from '../../utils/formatters.js'
import {
  DAY_CHOICES,
  DAY_CHOICE_OPTIONS,
  MAX_DAYS_OFF,
  MAX_PREFERRED_GROUPS,
  NOTE_MAX_LENGTH,
  RANGE_KINDS,
  RANGE_KIND_OPTIONS,
  isValidRange,
  rankedItems,
} from '../../utils/preferences.js'
import { DAYS, SLOTS } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule', to: '/schedule' }, { label: 'Preferences' }]
const QUERY_KEY = ['preferences', 'me']
const FORM_ID = 'preferences-form'
const FROM_OPTIONS = SLOTS.map((slot) => ({ value: slot.start, label: slot.start }))
const TO_OPTIONS = SLOTS.map((slot) => ({ value: slot.end, label: slot.end }))
const RANGE_ERROR = 'The end time must be after the start time. Choose a later end or an earlier start.'

// "Slots 1 to 3" for a valid range.
function slotSpan(range) {
  const first = SLOTS.find((slot) => slot.start === range.from)?.slot
  const last = SLOTS.find((slot) => slot.end === range.to)?.slot
  return first === last ? `Slot ${first}` : `Slots ${first} to ${last}`
}

function DaysCard({ days, locked, onChange }) {
  const daysOff = Object.values(days).filter((choice) => choice === DAY_CHOICES.DAY_OFF).length
  return (
    <Card>
      <Card.Header title="Days" actions={<span className="text-small text-ink-muted">One choice per day · at most {MAX_DAYS_OFF} days off</span>} />
      <Card.Body>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {DAYS.map((day) => (
            <div
              key={day.key}
              role="group"
              aria-label={day.label}
              className={cn('flex flex-col gap-2 rounded-md border p-3', days[day.key] === DAY_CHOICES.DAY_OFF ? 'border-ink-strong' : 'border-line')}
            >
              <span className="text-body font-medium text-ink-strong">{day.label}</span>
              {DAY_CHOICE_OPTIONS.map((option) => {
                const pressed = days[day.key] === option.value
                const full = option.value === DAY_CHOICES.DAY_OFF && !pressed && daysOff >= MAX_DAYS_OFF
                return (
                  <ToggleChip
                    key={option.value}
                    icon={option.icon}
                    pressed={pressed}
                    disabled={locked}
                    disabledReason={full && !locked ? `You can ask for at most ${MAX_DAYS_OFF} days off` : undefined}
                    className="w-full"
                    onChange={(next) => onChange(day.key, next ? option.value : null)}
                  >
                    {option.label}
                  </ToggleChip>
                )
              })}
            </div>
          ))}
        </div>
      </Card.Body>
    </Card>
  )
}

// A titled part of a card that has several.
function Part({ title, actions, children }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-7.5 flex-wrap items-center justify-between gap-2">
        <h3 className="text-small font-semibold text-ink-strong">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  )
}

function TimeRanges({ ranges, locked, showErrors, onAdd, onChange, onRemove }) {
  return (
    <Part
      title="Time of day"
      actions={
        locked ? null : (
          <Button size="sm" icon="plus" disabledReason={ranges.length >= SLOTS.length ? `You can add at most ${SLOTS.length} time ranges` : undefined} onClick={onAdd}>
            Add time range
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {ranges.length ? (
          ranges.map((range, index) => {
            const invalid = !isValidRange(range)
            // A range is checked as soon as it is changed, and again on save.
            const error = invalid && (range.touched || showErrors) ? RANGE_ERROR : null
            const errorId = `${range.id}-error`
            return (
              <div key={range.id} role="group" aria-label={`Time range ${index + 1}`} className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex gap-1.5">
                    {RANGE_KIND_OPTIONS.map((option) => (
                      <ToggleChip key={option.value} pressed={range.kind === option.value} disabled={locked} onChange={() => onChange(range.id, { kind: option.value })}>
                        {option.label}
                      </ToggleChip>
                    ))}
                  </span>
                  <Select
                    aria-label="From"
                    className="w-24 font-mono"
                    options={FROM_OPTIONS}
                    value={range.from}
                    invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    disabled={locked}
                    onChange={(event) => onChange(range.id, { from: event.target.value, touched: true })}
                  />
                  <span className="text-ink-muted">to</span>
                  <Select
                    aria-label="To"
                    className="w-24 font-mono"
                    options={TO_OPTIONS}
                    value={range.to}
                    invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    disabled={locked}
                    onChange={(event) => onChange(range.id, { to: event.target.value, touched: true })}
                  />
                  {locked ? null : <Button variant="ghost" icon="trash" iconOnly aria-label={`Remove time range ${index + 1}`} onClick={() => onRemove(range.id)} />}
                </div>
                {invalid ? null : <span className="text-caption text-ink-muted">{slotSpan(range)}</span>}
                {error ? (
                  <p id={errorId} className="flex items-start gap-1.5 text-caption text-crimson-ink">
                    <Icon name="alert-circle" size={14} className="mt-px" />
                    <span>{error}</span>
                  </p>
                ) : null}
              </div>
            )
          })
        ) : (
          <p className="text-small text-ink-muted">{locked ? 'No time ranges were added.' : 'No time ranges yet. Add one to prefer or avoid part of the day.'}</p>
        )}
      </div>
    </Part>
  )
}

function RankCard({ items, locked, onMove }) {
  const [dragKey, setDragKey] = useState(null)
  return (
    <Card>
      <Card.Header
        title="Rank by priority"
        description="When everything can't be met, your advisor follows this order, 1 first."
        actions={locked ? null : <span className="text-small text-ink-muted">Drag, or use the arrows</span>}
      />
      <Card.Body>
        {items.length ? (
          // Two columns on wider screens, read down the first column and then the second.
          <ol className="grid gap-2 md:grid-flow-col md:grid-cols-2" style={{ gridTemplateRows: `repeat(${Math.ceil(items.length / 2)}, auto)` }}>
            {items.map((item, index) => (
              <li
                key={item.key}
                draggable={!locked}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move'
                  setDragKey(item.key)
                }}
                onDragOver={(event) => {
                  if (!dragKey) return
                  event.preventDefault()
                  if (dragKey !== item.key) onMove(dragKey, index)
                }}
                onDragEnd={() => setDragKey(null)}
                className={cn(
                  'flex min-w-0 items-center gap-3 rounded-md border bg-surface px-3 py-2 transition-[border-color,box-shadow] duration-150 ease-out',
                  dragKey === item.key ? 'border-ember-600 shadow-md' : 'border-line',
                  !locked && 'cursor-grab active:cursor-grabbing',
                )}
              >
                {locked ? null : <Icon name="grip" className="text-line-control" />}
                <span className={cn('grid size-6 shrink-0 place-items-center rounded-full font-mono text-caption font-semibold', index === 0 ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink')}>
                  {index + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body font-medium text-ink-strong">{item.title}</span>
                  <span className="text-caption text-ink-muted">{item.category}</span>
                </span>
                {locked ? null : (
                  <span className="flex gap-1">
                    <Button variant="ghost" size="sm" icon="chevron-up" iconOnly aria-label={`Move "${item.title}" up`} disabled={index === 0} onClick={() => onMove(item.key, index - 1)} />
                    <Button variant="ghost" size="sm" icon="chevron-down" iconOnly aria-label={`Move "${item.title}" down`} disabled={index === items.length - 1} onClick={() => onMove(item.key, index + 1)} />
                  </span>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-md border border-dashed border-line-strong px-3 py-4 text-center text-small text-ink-muted">
            {locked ? 'No preferences were submitted.' : 'Nothing to rank yet. Each day, time range and group choice you make appears here.'}
          </p>
        )}
      </Card.Body>
    </Card>
  )
}

// The form itself. It is mounted once the saved preferences have loaded, and
// remounted (by its key) when a save returns, so its state starts from them.
function PreferencesForm({ saved }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [form, setForm] = useState(saved.preferences)
  const [showErrors, setShowErrors] = useState(false)
  const locked = !saved.editable
  const deadline = formatDate(saved.advisingDeadline)

  // `touched` is form-only; it is not part of what is saved.
  const clean = { ...form, timeRanges: form.timeRanges.map(({ id, kind, from, to }) => ({ id, kind, from, to })) }
  const items = rankedItems(clean)
  const payload = { ...clean, note: clean.note.trim(), priority: items.map((item) => item.key) }
  const dirty = JSON.stringify(payload) !== JSON.stringify({ ...saved.preferences, priority: rankedItems(saved.preferences).map((item) => item.key) })

  const mutation = useMutation({
    mutationFn: saveMyPreferences,
    onSuccess: (data) => {
      queryClient.setQueryData(QUERY_KEY, data)
      queryClient.invalidateQueries({ queryKey: ['preferences'] })
      toast.success('Preferences saved')
    },
    onError: (error) => toast.error("Couldn't save your preferences", { description: error.message }),
  })

  const update = (patch) => setForm((current) => ({ ...current, ...patch }))

  const setDay = (day, choice) => {
    const days = { ...form.days }
    if (choice) days[day] = choice
    else delete days[day]
    update({ days })
  }

  const addRange = () => {
    const next = Math.max(0, ...form.timeRanges.map((range) => Number(range.id.slice(1)) || 0)) + 1
    update({ timeRanges: [...form.timeRanges, { id: `t${next}`, kind: RANGE_KINDS.PREFER, from: SLOTS[0].start, to: SLOTS[0].end }] })
  }
  const changeRange = (id, patch) => update({ timeRanges: form.timeRanges.map((range) => (range.id === id ? { ...range, ...patch } : range)) })
  const removeRange = (id) => update({ timeRanges: form.timeRanges.filter((range) => range.id !== id) })

  const toggleGroup = (group, on) => update({ groups: on ? [...form.groups, group] : form.groups.filter((g) => g !== group) })

  const move = (key, toIndex) => {
    const keys = items.map((item) => item.key).filter((k) => k !== key)
    keys.splice(toIndex, 0, key)
    update({ priority: keys })
  }

  const submit = (event) => {
    event.preventDefault()
    if (!clean.timeRanges.every(isValidRange)) {
      setShowErrors(true)
      toast.error('Fix the time ranges first', { description: 'One of them ends before it starts.' })
      return
    }
    mutation.mutate(payload)
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Preferences"
        meta={[
          'Preferences are a request, not a guarantee',
          saved.updatedAt ? `Last saved ${formatDateTime(saved.updatedAt)}` : 'Not submitted yet',
          locked ? null : `Open until ${deadline}`,
        ]}
        actions={
          <>
            {dirty && !locked ? <Badge tone="warning">Unsaved changes</Badge> : null}
            <Button variant="ghost" to="/schedule">
              {locked ? 'Back to My Schedule' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              icon="check"
              type="submit"
              form={FORM_ID}
              loading={mutation.isPending}
              disabledReason={locked ? `The advising deadline passed on ${deadline}` : !dirty ? 'There are no changes to save' : undefined}
            >
              Save preferences
            </Button>
          </>
        }
      />

      {locked ? (
        <Alert tone="locked" title="Read-only.">
          The advising deadline passed on {deadline}, so preferences can no longer be changed.
        </Alert>
      ) : null}
      {mutation.error ? (
        <Alert tone="danger" title="Couldn't save your preferences.">
          {mutation.error.message}
        </Alert>
      ) : null}

      <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-5">
        <DaysCard days={form.days} locked={locked} onChange={setDay} />
        <Card>
          <Card.Header title="Times, groups and note" />
          <Card.Body className="grid gap-6 xl:grid-cols-[minmax(0,6fr)_minmax(0,3fr)_minmax(0,4fr)]">
            <TimeRanges ranges={form.timeRanges} locked={locked} showErrors={showErrors} onAdd={addRange} onChange={changeRange} onRemove={removeRange} />
            <Part title={`Preferred groups (up to ${MAX_PREFERRED_GROUPS})`}>
              <div role="group" aria-label="Preferred groups" aria-describedby="preferred-groups-help" className="flex flex-wrap gap-2">
                {saved.availableGroups.length ? null : <span className="text-small text-ink-muted">No groups are published for your major and semester yet.</span>}
                {saved.availableGroups.map((group) => {
                  const pressed = form.groups.includes(group)
                  return (
                    <ToggleChip
                      key={group}
                      mono
                      pressed={pressed}
                      disabled={locked}
                      disabledReason={!locked && !pressed && form.groups.length >= MAX_PREFERRED_GROUPS ? `You can choose at most ${MAX_PREFERRED_GROUPS} groups` : undefined}
                      onChange={(next) => toggleGroup(group, next)}
                    >
                      {group}
                    </ToggleChip>
                  )
                })}
              </div>
              <p id="preferred-groups-help" className="text-caption text-ink-muted">
                {form.groups.length ? `In order of preference: ${form.groups.join(', then ')}.` : 'Choose them in order of preference. Only groups open to you are listed.'}
              </p>
            </Part>
            <Part title={<>Note to your advisor <span className="font-normal text-ink-muted">(optional)</span></>}>
              <Textarea
                aria-label="Note to your advisor"
                aria-describedby="advisor-note-help"
                rows={3}
                maxLength={NOTE_MAX_LENGTH}
                value={form.note}
                readOnly={locked}
                onChange={(event) => update({ note: event.target.value })}
              />
              <p id="advisor-note-help" className="text-caption text-ink-muted">Visible to your advisor and coordinator.</p>
            </Part>
          </Card.Body>
        </Card>
        <RankCard items={items} locked={locked} onMove={move} />
      </form>
    </>
  )
}

// An advising student's ranked scheduling preferences, editable until the
// advising deadline (req 57).
export default function PreferencesPage() {
  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getMyPreferences })

  if (data) return <PreferencesForm key={data.updatedAt ?? 'new'} saved={data} />

  return (
    <>
      <PageHeader breadcrumbs={BREADCRUMBS} title="Preferences" meta={['Tell your advisor what suits you. Preferences are a request, not a guarantee.']} />
      {isPending ? (
        <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your preferences">
          <Skeleton className="h-56 w-full rounded-lg" />
          <Skeleton className="h-40 w-full rounded-lg" />
          <Skeleton className="h-48 w-full rounded-lg" />
        </div>
      ) : (
        <Card>
          <ErrorState title="Couldn't load your preferences" error={error} onRetry={refetch} />
        </Card>
      )}
    </>
  )
}
