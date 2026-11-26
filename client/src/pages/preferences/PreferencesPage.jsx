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

// One row of the preferences card: what it is on the left, its controls on the
// right. On narrow screens the label sits above the controls.
function Row({ label, help, children }) {
  return (
    <div className="grid gap-x-8 gap-y-2.5 py-4 first:pt-0 last:pb-0 md:grid-cols-[12rem_minmax(0,1fr)]">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-body font-medium text-ink-strong">{label}</h3>
        {help ? <p className="text-caption text-ink-muted">{help}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function DayChoices({ days, locked, onChange }) {
  const daysOff = Object.values(days).filter((choice) => choice === DAY_CHOICES.DAY_OFF).length
  return (
    <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
      {DAYS.map((day) => (
        <div key={day.key} role="group" aria-label={day.label} className="flex items-center gap-2">
          <abbr title={day.label} className="w-9 shrink-0 text-small font-semibold text-ink-strong no-underline">
            {day.short}
          </abbr>
          <span className="flex gap-1">
            {DAY_CHOICE_OPTIONS.map((option) => {
              const pressed = days[day.key] === option.value
              const full = option.value === DAY_CHOICES.DAY_OFF && !pressed && daysOff >= MAX_DAYS_OFF
              return (
                <ToggleChip
                  key={option.value}
                  pressed={pressed}
                  disabled={locked}
                  disabledReason={full && !locked ? `You can ask for at most ${MAX_DAYS_OFF} days off` : undefined}
                  className="px-2.5"
                  onChange={(next) => onChange(day.key, next ? option.value : null)}
                >
                  {option.label}
                </ToggleChip>
              )
            })}
          </span>
        </div>
      ))}
    </div>
  )
}

function TimeRanges({ ranges, locked, showErrors, onAdd, onChange, onRemove }) {
  return (
    <div className="flex flex-col items-start gap-2">
      {ranges.length ? (
        ranges.map((range, index) => {
          const invalid = !isValidRange(range)
          // A range is checked as soon as it is changed, and again on save.
          const error = invalid && (range.touched || showErrors) ? RANGE_ERROR : null
          const errorId = `${range.id}-error`
          return (
            <div key={range.id} role="group" aria-label={`Time range ${index + 1}`} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex gap-1">
                  {RANGE_KIND_OPTIONS.map((option) => (
                    <ToggleChip key={option.value} pressed={range.kind === option.value} disabled={locked} className="px-2.5" onChange={() => onChange(range.id, { kind: option.value })}>
                      {option.label}
                    </ToggleChip>
                  ))}
                </span>
                <span className="flex items-center gap-2">
                  <Select
                    aria-label="From"
                    size="sm"
                    className="w-24 font-mono"
                    options={FROM_OPTIONS}
                    value={range.from}
                    invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    disabled={locked}
                    onChange={(event) => onChange(range.id, { from: event.target.value, touched: true })}
                  />
                  <span className="text-small text-ink-muted">to</span>
                  <Select
                    aria-label="To"
                    size="sm"
                    className="w-24 font-mono"
                    options={TO_OPTIONS}
                    value={range.to}
                    invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    disabled={locked}
                    onChange={(event) => onChange(range.id, { to: event.target.value, touched: true })}
                  />
                  {invalid ? null : <span className="hidden text-caption text-ink-muted sm:inline">{slotSpan(range)}</span>}
                  {locked ? null : <Button variant="ghost" size="sm" icon="trash" iconOnly aria-label={`Remove time range ${index + 1}`} onClick={() => onRemove(range.id)} />}
                </span>
              </div>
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
        <p className="text-small text-ink-muted">{locked ? 'No time ranges were added.' : 'None yet. Add one to prefer or avoid part of the day.'}</p>
      )}
      {locked ? null : (
        <Button size="sm" variant="ghost" icon="plus" disabledReason={ranges.length >= SLOTS.length ? `You can add at most ${SLOTS.length} time ranges` : undefined} onClick={onAdd}>
          Add time range
        </Button>
      )}
    </div>
  )
}

function RankList({ items, locked, onMove }) {
  const [dragKey, setDragKey] = useState(null)
  if (!items.length) {
    return (
      <p className="text-small text-ink-muted">
        {locked ? 'No preferences were submitted.' : 'Nothing to rank yet. Each day, time range and group choice above appears here.'}
      </p>
    )
  }
  return (
    // Two columns on wider screens, read down the first column and then the second.
    <ol className="grid gap-1.5 lg:grid-flow-col lg:grid-cols-2" style={{ gridTemplateRows: `repeat(${Math.ceil(items.length / 2)}, auto)` }}>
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
            'flex min-w-0 items-center gap-2.5 rounded-md border bg-surface py-1 pr-1 pl-2.5 transition-[border-color,box-shadow] duration-150 ease-out',
            dragKey === item.key ? 'border-ember-600 shadow-md' : 'border-line',
            !locked && 'cursor-grab active:cursor-grabbing',
          )}
        >
          {locked ? null : <Icon name="grip" size={14} className="shrink-0 text-line-control" />}
          <span className={cn('grid size-5.5 shrink-0 place-items-center rounded-full font-mono text-caption font-semibold', index === 0 ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink')}>
            {index + 1}
          </span>
          <span className="min-w-0 flex-1 text-small font-medium text-ink-strong">{item.title}</span>
          {locked ? <span className="hidden shrink-0 text-caption text-ink-muted sm:inline">{item.category}</span> : null}
          {locked ? (
            <span className="w-1" />
          ) : (
            <span className="flex shrink-0">
              <Button variant="ghost" size="sm" icon="chevron-up" iconOnly aria-label={`Move "${item.title}" up`} disabled={index === 0} onClick={() => onMove(item.key, index - 1)} />
              <Button variant="ghost" size="sm" icon="chevron-down" iconOnly aria-label={`Move "${item.title}" down`} disabled={index === items.length - 1} onClick={() => onMove(item.key, index + 1)} />
            </span>
          )}
        </li>
      ))}
    </ol>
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

      <form id={FORM_ID} noValidate onSubmit={submit}>
        <Card>
          <Card.Body className="flex flex-col divide-y divide-line">
            <Row label="Days" help={`One choice per day, at most ${MAX_DAYS_OFF} days off`}>
              <DayChoices days={form.days} locked={locked} onChange={setDay} />
            </Row>
            <Row label="Time of day" help="Parts of the day to prefer or avoid">
              <TimeRanges ranges={form.timeRanges} locked={locked} showErrors={showErrors} onAdd={addRange} onChange={changeRange} onRemove={removeRange} />
            </Row>
            <Row label="Preferred groups" help={`Up to ${MAX_PREFERRED_GROUPS}, in order of preference`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div role="group" aria-label="Preferred groups" aria-describedby="preferred-groups-help" className="flex flex-wrap gap-1">
                  {saved.availableGroups.map((group) => {
                    const pressed = form.groups.includes(group)
                    return (
                      <ToggleChip
                        key={group}
                        mono
                        pressed={pressed}
                        disabled={locked}
                        disabledReason={!locked && !pressed && form.groups.length >= MAX_PREFERRED_GROUPS ? `You can choose at most ${MAX_PREFERRED_GROUPS} groups` : undefined}
                        className="min-w-9 px-2.5"
                        onChange={(next) => toggleGroup(group, next)}
                      >
                        {group}
                      </ToggleChip>
                    )
                  })}
                </div>
                <p id="preferred-groups-help" className="text-caption text-ink-muted">
                  {!saved.availableGroups.length
                    ? 'No groups are published for your major and semester yet.'
                    : form.groups.length
                      ? `Order: ${form.groups.join(', then ')}`
                      : 'Only groups open to you are listed.'}
                </p>
              </div>
            </Row>
            <Row label="Note to your advisor" help="Optional. Visible to your advisor and coordinator.">
              <Textarea aria-label="Note to your advisor" rows={2} maxLength={NOTE_MAX_LENGTH} value={form.note} readOnly={locked} onChange={(event) => update({ note: event.target.value })} />
            </Row>
            <Row label="Priority" help={locked ? 'Your advisor follows this order, 1 first.' : 'Your advisor follows this order, 1 first. Drag, or use the arrows.'}>
              <RankList items={items} locked={locked} onMove={move} />
            </Row>
          </Card.Body>
        </Card>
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
          <Skeleton className="h-130 w-full rounded-lg" />
        </div>
      ) : (
        <Card>
          <ErrorState title="Couldn't load your preferences" error={error} onRetry={refetch} />
        </Card>
      )}
    </>
  )
}
