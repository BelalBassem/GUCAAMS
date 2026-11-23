import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import ScheduleSlotCard from '../../components/ScheduleSlotCard.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Meter from '../../components/ui/Meter.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import { getSlotOptions } from '../../services/builderService.js'
import { componentLabel, componentProgress, proposedSlotIds } from '../../utils/advisingSchedule.js'
import { dayLabel } from '../../utils/timetable.js'
import LoadingSection from '../../components/LoadingSection.jsx'

export default function SlotPicker({ course, builder, onClose, readOnlyReason }) {
  const [replacement, setReplacement] = useState(null)
  const query = useQuery({
    queryKey: ['builder-slots', builder.schedule.id, course.offeringId],
    queryFn: () => getSlotOptions(builder.schedule.id, course),
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
  })
  const selected = builder.schedule.courses.find((item) => item.offeringId === course.offeringId)?.slots ?? []
  const selectedIds = selected.map((slot) => slot.slotId)
  const progress = componentProgress(course, selected)
  const meetings = (query.data?.slots ?? [])
    .filter((slot) => course[`${slot.type.toLowerCase()}Hours`] !== 0)
    .map((slot) => {
      const saved = selectedIds.includes(slot.slotId)
      const disabledReason =
        readOnlyReason ||
        (!saved &&
          (slot.remainingCapacity <= 0
            ? 'No seats available'
            : query.data.eligible === false
              ? 'Course is no longer eligible'
              : slot.clashes?.length
                ? 'Clashes with another selected course'
                : replacement && replacement.type !== slot.type
                  ? `Choose a ${componentLabel(replacement.type).toLowerCase()} replacement`
                  : null))
      return { ...slot, disabledReason }
    })
  async function choose(slot) {
    if (builder.busy || slot.disabledReason) return
    const ids = proposedSlotIds(course, selected, slot, replacement?.slotId)
    const proposed = ids.map((id) => meetings.find((item) => item.slotId === id) ?? selected.find((item) => item.slotId === id))
    if (await builder.saveSlots(course, proposed, ids)) setReplacement(null)
  }
  const disabled = builder.busy || builder.needsRefresh || Boolean(readOnlyReason)
  const time = (slot) => `${dayLabel(slot.day)} · ${slot.startTime ?? `Slot ${slot.slot}`}${slot.endTime ? `–${slot.endTime}` : ''}`
  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      busy={builder.busy}
      title={`${course.code ?? 'Unavailable course'} · ${course.name ?? 'Saved selection'}`}
      description="Choose individual meetings across groups. Each click saves immediately."
      footer={
        <>
          <span role="status" className="mr-auto text-small text-ink-muted">
            {builder.feedback || 'Changes save automatically'}
          </span>
          <Button variant="secondary" onClick={onClose} disabled={builder.busy}>
            Done
          </Button>
        </>
      }
    >
      {readOnlyReason ? <Alert tone="locked" action={builder.needsRefresh ? <Button size="sm" disabled={builder.busy} onClick={() => builder.refresh().catch(() => {})}>Refresh</Button> : null}>{readOnlyReason}</Alert> : null}
      <div className="flex flex-wrap gap-4 text-small" aria-label="Component progress">
        {progress.map((part) => (
          <div key={part.type}>
            <strong>
              {componentLabel(part.type)} {part.meetings.length}/{part.required.total}
            </strong>
            <span className="block text-caption text-ink-muted">
              {part.weekly}/{part.required.weekly} weekly{part.required.alternating ? ` · ${part.alternating}/${part.required.alternating} alternating` : ''}
            </span>
          </div>
        ))}
      </div>
      {replacement ? (
        <Alert
          tone="info"
          title="Choose a replacement."
          action={
            <Button size="sm" onClick={() => setReplacement(null)}>
              Cancel change
            </Button>
          }
        >
          Replacing {componentLabel(replacement.type)} · {time(replacement)}. The original seat is retained if the change fails.
        </Alert>
      ) : null}
      {builder.saveError ? (
        <Alert tone="danger" title="Change not saved">
          {builder.saveError}
        </Alert>
      ) : null}
      {query.isPending ? (
        <LoadingSection shape="timetable" label="Loading published meetings…" />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={query.refetch} title="Couldn't load meetings" />
      ) : !meetings.length ? (
        <Alert tone="info" title="No schedule published yet.">
          Saved selections can still be removed below.
        </Alert>
      ) : (
        <>
          <div className="overflow-x-auto">
            <WeeklyTimetable
              className="min-w-200"
              sessions={meetings}
              mode="select"
              density="compact"
              daysOff={[]}
              highlightIds={selectedIds}
              selectionBusy={disabled}
              onSessionClick={choose}
              label={`Meeting alternatives for ${course.code}`}
              cue={builder.cue}
            />
          </div>
          <details className="border-y border-line py-3 lg:hidden">
            <summary className="cursor-pointer font-medium">Meeting list</summary>
            <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {meetings.map((slot) => (
                <li key={slot.slotId} className="min-w-0">
                  <ScheduleSlotCard
                    className="w-full"
                    session={slot}
                    time={time(slot)}
                    onClick={choose}
                    selected={selectedIds.includes(slot.slotId)}
                    disabled={disabled || Boolean(slot.disabledReason)}
                    disabledReason={slot.disabledReason}
                  >
                    <strong>{selectedIds.includes(slot.slotId) ? 'Selected' : slot.remainingCapacity <= 0 ? 'Full' : 'Choose meeting'}</strong>
                    <Meter value={slot.capacity - slot.remainingCapacity} max={slot.capacity} label="Seats occupied" />
                    <span>
                      {slot.capacity - slot.remainingCapacity} / {slot.capacity} occupied · {slot.remainingCapacity} available
                    </span>
                    {slot.disabledReason ? <span>{slot.disabledReason}</span> : null}
                  </ScheduleSlotCard>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      <section aria-label="Saved meetings" className="border-t border-line pt-4">
        <h3 className="font-semibold text-ink-strong">Selected meetings</h3>
        {!selected.length ? (
          <p className="mt-2 text-small text-ink-muted">No meetings selected. Partial selections are allowed while drafting.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {selected.map((slot) => (
              <li key={slot.slotId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-small">
                <span>
                  {slot.unavailable
                    ? 'Meeting no longer available'
                    : `${componentLabel(slot.type)} · ${time(slot)} · ${slot.weekPattern === 'EVERY_WEEK' ? 'Every week' : slot.weekPattern === 'ODD_WEEKS' ? 'Odd weeks' : 'Even weeks'} · ${slot.room ?? 'Location unavailable'}`}
                </span>
                <span className="flex gap-2">
                  {progress.find((part) => part.type === slot.type)?.required.total > 1 ? (
                    <Button size="sm" disabled={disabled || slot.unavailable} onClick={() => setReplacement(slot)}>
                      Change
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() =>
                      builder.saveSlots(
                        course,
                        selected.filter((item) => item.slotId !== slot.slotId),
                        selectedIds.filter((id) => id !== slot.slotId),
                      )
                    }
                  >
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Modal>
  )
}
