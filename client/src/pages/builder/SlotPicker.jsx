import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import ScheduleSlotCard from '../../components/ScheduleSlotCard.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Meter from '../../components/ui/Meter.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import { getSlotOptions } from '../../services/builderService.js'
import { componentLabel, componentProgress, proposedSlotIds } from '../../utils/advisingSchedule.js'
import { dayLabel } from '../../utils/timetable.js'
import LoadingSection from '../../components/LoadingSection.jsx'

/**
 * Picks one course's meetings straight on the builder's weekly timetable (no
 * dialog). The rest of the schedule stays on the table, dimmed, for context;
 * the course's published meetings are the choices. A click on a meeting adds it,
 * a click on a selected one removes it; each click saves at once.
 *
 * Above the table: the course's progress per component, with buttons to remove
 * its lecture, tutorial or lab meetings, or the whole course.
 *
 * course: the merged course row (offeringId, code, name, *Hours, slots)
 * builder: useAdvisingBuilder()
 * otherSessions: the other courses' saved meetings
 * onClose(): stop picking
 * readOnlyReason: why nothing can change, or null
 */
export default function SlotPicker({ course, builder, otherSessions, onClose, readOnlyReason }) {
  const [replacement, setReplacement] = useState(null)
  const heading = useRef(null)
  // Keyboard and screen-reader users land on the picker; side by side the table
  // is already in view, so the page does not jump.
  useEffect(() => {
    heading.current?.focus({ preventScroll: window.matchMedia('(min-width: 1024px)').matches })
  }, [])
  // Escape stops picking, as the dialog it replaced did, wherever focus is (a
  // card that was just clicked is disabled while it saves, which drops focus).
  // Not while another dialog is open or a save is running.
  const latest = useRef({ onClose, busy: builder.busy })
  useEffect(() => {
    latest.current = { onClose, busy: builder.busy }
  })
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || latest.current.busy || document.querySelector('[role="dialog"]')) return
      latest.current.onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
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
  const keep = (slots) => builder.saveSlots(course, slots, slots.map((slot) => slot.slotId))
  const disabled = builder.busy || builder.needsRefresh || Boolean(readOnlyReason)
  const time = (slot) => `${dayLabel(slot.day)} · ${slot.startTime ?? `Slot ${slot.slot}`}${slot.endTime ? `–${slot.endTime}` : ''}`
  const title = `${course.code ?? 'Unavailable course'} · ${course.name ?? 'Saved selection'}`

  return (
    <section
      aria-label={`Choose meetings for ${course.code ?? 'this course'}`}
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-col gap-3 rounded-md border border-line bg-surface-sunken p-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h4 ref={heading} tabIndex={-1} className="text-body font-semibold text-ink-strong focus:outline-none">
              {title}
            </h4>
            <p role="status" className="text-caption text-ink-muted">
              {builder.feedback || 'Click a meeting to add it, click a selected one to remove it. Each click saves.'}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onClose} disabled={builder.busy}>
            Done
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Component progress">
          {progress.map((part) => (
            <div key={part.type} className="flex items-center gap-1.5 text-small">
              <span>
                <strong className="text-ink-strong">
                  {componentLabel(part.type)} {part.meetings.length}/{part.required.total}
                </strong>
                <span className="ml-1.5 text-caption text-ink-muted">
                  {part.weekly}/{part.required.weekly} weekly{part.required.alternating ? ` · ${part.alternating}/${part.required.alternating} alternating` : ''}
                </span>
              </span>
              {part.meetings.length ? (
                <Button size="sm" variant="ghost" icon="x" disabled={disabled} onClick={() => keep(selected.filter((slot) => slot.type !== part.type))}>
                  Remove {componentLabel(part.type).toLowerCase()}
                </Button>
              ) : null}
            </div>
          ))}
          {selected.length ? (
            <Button size="sm" variant="danger-quiet" icon="trash" className="ml-auto" disabled={disabled} onClick={() => keep([])}>
              Remove course
            </Button>
          ) : null}
        </div>
      </div>
      {readOnlyReason ? (
        <Alert
          tone="locked"
          action={
            builder.needsRefresh ? (
              <Button size="sm" disabled={builder.busy} onClick={() => builder.refresh().catch(() => {})}>
                Refresh
              </Button>
            ) : null
          }
        >
          {readOnlyReason}
        </Alert>
      ) : null}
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
      ) : (
        <>
          {!meetings.length ? (
            <Alert tone="info" title="No schedule published yet.">
              Saved selections can still be removed.
            </Alert>
          ) : null}
          <div className="overflow-x-auto">
            <WeeklyTimetable
              className="min-w-130"
              sessions={[...otherSessions.map((session) => ({ ...session, context: true })), ...meetings]}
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
          {meetings.length ? (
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
          ) : null}
        </>
      )}
      <section aria-label="Saved meetings" className="border-t border-line pt-3">
        <h4 className="text-small font-semibold text-ink-strong">Selected meetings</h4>
        {!selected.length ? (
          <p className="mt-1 text-small text-ink-muted">No meetings selected. Partial selections are allowed while drafting.</p>
        ) : (
          <ul className="mt-1 divide-y divide-line">
            {selected.map((slot) => (
              <li key={slot.slotId} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-small">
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
                  <Button size="sm" variant="ghost" disabled={disabled} onClick={() => keep(selected.filter((item) => item.slotId !== slot.slotId))}>
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  )
}
