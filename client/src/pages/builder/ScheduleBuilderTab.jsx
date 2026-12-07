import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import BuilderPreferences from '../../components/BuilderPreferences.jsx'
import MandatoryRemovalDialog from '../../components/MandatoryRemovalDialog.jsx'
import ExtraHoursRequestDialog from '../../components/ExtraHoursRequestDialog.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import useAdvisingBuilder from '../../hooks/useAdvisingBuilder.js'
import { PROCESSING_BLOCKERS } from '../../services/builderService.js'
import { ROLES } from '../../utils/roles.js'
import { ADVISING_STATUS, REQUEST_STATUS } from '../../utils/statuses.js'
import { componentLabel, componentProgress } from '../../utils/advisingSchedule.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime } from '../../utils/formatters.js'
import { dayLabel } from '../../utils/timetable.js'
import BachelorProjectDialog from './BachelorProjectDialog.jsx'
import SlotPicker from './SlotPicker.jsx'
import BuilderValidationPanel from './BuilderValidationPanel.jsx'
import CreditGauge from './CreditGauge.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'

// Where each processing blocker (81) is resolved. Only Coordinators can open the
// term-exemption and extra-hours queues; an Advisor sees the student's own tab instead.
function blockerAction(blocker, student, draftId, coordinator) {
  const queue = (path) => `${path}?${new URLSearchParams({ search: student.studentId ?? '', status: 'PENDING' })}`
  const extraHoursTab = { to: `/students/${student.id}/extra-hours?${new URLSearchParams({ draftId })}`, label: 'View extra hours' }
  switch (blocker.code) {
    case PROCESSING_BLOCKERS.SLOT_CHANGE_PENDING:
      return { to: queue('/slot-change-requests'), label: 'Open slot-change requests' }
    case PROCESSING_BLOCKERS.MANDATORY_REMOVAL_PENDING:
      return coordinator ? { to: queue('/mandatory-removal-requests'), label: 'Open term exemptions' } : { hint: 'A Coordinator must decide it.' }
    case PROCESSING_BLOCKERS.EXTRA_HOURS_PENDING:
      return coordinator ? { to: queue('/extra-hours-requests'), label: 'Open extra-hours requests' } : { ...extraHoursTab, hint: 'A Coordinator must decide it.' }
    case PROCESSING_BLOCKERS.EXTRA_HOURS_PAYMENT_PENDING:
      return { ...extraHoursTab, hint: 'The student chooses how to pay.' }
    default:
      return {}
  }
}

// The server's refusal to process or reopen, with what to do next.
function statusChangeError(error) {
  if (!error) return null
  return (
    {
      PROCESSING_BLOCKED: 'Resolve the pending requests above, then process again.',
      SCHEDULE_INVALID: 'Fix the blocking validation issues above, then process again.',
      SCHEDULE_CHANGED: 'The schedule changed after this page loaded. The latest version has been loaded: check it, then try again.',
      SCHEDULE_NOT_READY: 'The schedule is no longer Ready for Student Review. The latest version has been loaded.',
      SCHEDULE_NOT_PROCESSED: 'The schedule is no longer processed. The latest version has been loaded.',
    }[error.code] ?? error.message
  )
}

// Req 81: confirm processing; a refusal lists every blocker with where to resolve it.
function ProcessDialog({ student, builder, coordinator, onClose }) {
  const toast = useToast()
  const [error, setError] = useState(null)
  const blockers = error?.code === 'PROCESSING_BLOCKED' ? (error.details?.blockers ?? []) : []
  const issues = error?.code === 'SCHEDULE_INVALID' ? (error.details?.issues ?? []) : []
  const confirm = async () => {
    setError(null)
    try {
      await builder.process()
      toast.success('Schedule processed', { description: `${student.fullName} now sees this as their final schedule and can download it.` })
      onClose()
    } catch (refusal) {
      setError(refusal)
    }
  }
  return (
    <ConfirmDialog
      open
      tone="default"
      icon="check-circle"
      title={`Process ${student.fullName}'s schedule?`}
      description="Processing makes this schedule final."
      confirmLabel={blockers.length || issues.length ? 'Try again' : 'Process schedule'}
      loading={builder.busy}
      error={statusChangeError(error)}
      onCancel={onClose}
      onConfirm={confirm}
    >
      <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-ink">
        <li>The student sees it as their final schedule and can download it.</li>
        <li>It can't be edited, and the student can't send new slot-change requests.</li>
        <li>You can reopen it later with a reason.</li>
      </ul>
      {blockers.length ? (
        <section aria-label="What blocks processing" className="flex flex-col gap-2 rounded-md border border-line bg-surface-sunken px-4 py-3">
          <span className="text-small font-semibold text-ink-strong">Waiting on {blockers.length === 1 ? 'one thing' : `${blockers.length} things`}</span>
          <ul className="flex flex-col divide-y divide-line">
            {blockers.map((blocker) => {
              const action = blockerAction(blocker, student, builder.schedule.id, coordinator)
              return (
                <li key={blocker.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-small text-ink-strong">
                      {blocker.message}
                      {blocker.count > 1 ? ` (${blocker.count})` : ''}
                    </span>
                    {action.hint ? <span className="text-caption text-ink-muted">{action.hint}</span> : null}
                  </span>
                  {action.to ? (
                    <Button size="sm" variant="ghost" icon="arrow-right" to={action.to}>
                      {action.label}
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {issues.length ? (
        <ul aria-label="Blocking validation issues" className="flex list-disc flex-col gap-1 rounded-md bg-surface-sunken py-3 pr-4 pl-8 text-small text-ink">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`}>{issue.message}</li>
          ))}
        </ul>
      ) : null}
    </ConfirmDialog>
  )
}

// Req 82: reopening needs a reason, which is kept in the schedule's history.
function ReopenDialog({ student, builder, onClose }) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState(null)
  const reasonError = touched && !reason.trim() ? 'Give a reason. It is kept in the schedule history.' : null
  const confirm = async () => {
    setTouched(true)
    if (!reason.trim()) return
    setError(null)
    try {
      await builder.reopen(reason.trim())
      toast.success('Schedule reopened', { description: `It is back to Draft and hidden from ${student.fullName} until you mark it Ready again.` })
      onClose()
    } catch (refusal) {
      setError(refusal)
    }
  }
  return (
    <ConfirmDialog
      open
      tone="danger"
      icon="refresh"
      title={`Reopen ${student.fullName}'s schedule?`}
      description="It goes back to Draft so it can be changed."
      confirmLabel="Reopen schedule"
      loading={builder.busy}
      error={statusChangeError(error)}
      onCancel={onClose}
      onConfirm={confirm}
    >
      <p className="text-small text-ink">
        The student stops seeing this schedule until it is marked Ready for Student Review again. Selected meetings and seats stay as they are.
      </p>
      <Field label="Reason for reopening" required error={reasonError} help="Recorded in the schedule activity history with your name.">
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            value={reason}
            disabled={builder.busy}
            placeholder="For example, a late grade changed the student's eligible courses"
            onChange={(event) => setReason(event.target.value)}
            onBlur={() => setTouched(true)}
          />
        )}
      </Field>
    </ConfirmDialog>
  )
}

// How far a course's meetings are chosen: 'done' (every component complete),
// 'partial' (some meetings) or 'empty' (not selected).
function courseState(course, selected) {
  if (!selected || !course.slots.length) return selected ? 'partial' : 'empty'
  const progress = componentProgress(course)
  return !progress.length || progress.every((part) => part.complete) ? 'done' : 'partial'
}

// The mark in front of a course in the course panel.
function CourseMark({ state, locked }) {
  if (locked) return <Icon name="lock" size={14} className="mt-0.5 shrink-0 text-ink-muted" />
  if (state === 'done')
    return (
      <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-moss-600 text-white">
        <Icon name="check" size={11} strokeWidth={3} />
      </span>
    )
  return <span className={cn('mt-0.5 size-4 shrink-0 rounded-full border-2', state === 'partial' ? 'border-ochre-600' : 'border-line-control')} />
}

export default function ScheduleBuilderTab({ student }) {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const explicitDraftId = params.get('draftId')
  const canManage = user.role === ROLES.COORDINATOR || (user.role === ROLES.ADVISOR && student.assignedAdvisor?.id === user.id)
  const builder = useAdvisingBuilder(student.id, explicitDraftId, canManage)
  const [offeringId, setOfferingId] = useState(null)
  const [removalCourse, setRemovalCourse] = useState(null)
  const [extraHoursOpen, setExtraHoursOpen] = useState(false)
  const [statusDialog, setStatusDialog] = useState(null)
  const [startOver, setStartOver] = useState(false)
  const [bachelorOpen, setBachelorOpen] = useState(false)
  const { schedule, options, requests } = builder
  if (!canManage)
    return (
      <Alert tone="locked" title="Assigned Advisor access required.">
        Only {student.assignedAdvisor?.fullName ?? 'the currently assigned Advisor'} or a Coordinator can create or edit this student's draft.
      </Alert>
    )
  if (builder.isPending) return <LoadingSection shape="card" label="Loading schedule builder…" className="py-5" />
  if (builder.error) return <ErrorState title="Couldn't open the schedule builder" error={builder.error} onRetry={() => builder.refresh().catch(() => {})} />

  const excludedCourses = new Set((requests.data ?? []).filter((request) => request.status === REQUEST_STATUS.APPROVED).map((request) => request.course?.id))
  const canSchedule = (course) => !course.mandatoryExemptForTerm && !excludedCourses.has(course.courseId)
  const allOptions = [...(options.data?.mandatory ?? []), ...(options.data?.nonMandatory ?? []), ...(options.data?.elective ?? [])].filter(canSchedule)
  const saved = new Map((schedule?.courses ?? []).map((course) => [course.offeringId, course]))
  const merge = (course) => ({ ...course, ...saved.get(course.offeringId), slots: saved.get(course.offeringId)?.slots ?? [] })
  const mandatory = (options.data?.mandatory ?? []).map(merge).filter(canSchedule).sort((a, b) => a.recommendedSemester - b.recommendedSemester)
  const other = (options.data?.nonMandatory ?? []).map(merge).filter(canSchedule)
  const electives = (options.data?.elective ?? []).map(merge).filter(canSchedule)
  const unavailable = (schedule?.courses ?? []).filter(canSchedule).filter((course) => !allOptions.some((option) => option.offeringId === course.offeringId))
  const allCourses = [...mandatory, ...other, ...electives, ...unavailable]
  const latestRequests = new Map()
  for (const request of requests.data ?? []) if (request.course && !latestRequests.has(request.course.id)) latestRequests.set(request.course.id, request)
  const selectedCourse = allCourses.find((course) => course.offeringId === offeringId)
  const ready = schedule?.status === ADVISING_STATUS.READY_FOR_STUDENT_REVIEW
  const processed = schedule?.status === ADVISING_STATUS.PROCESSED
  const termUnavailable = builder.term.error?.status === 404
  const termReason = termUnavailable
    ? 'This term is unavailable or archived. Its draft can be viewed but cannot be edited.'
    : builder.term.isPending && schedule
      ? 'Loading the academic term.'
      : builder.term.error
        ? 'Refresh the academic term before editing.'
        : builder.term.data?.archived
          ? 'This academic term is archived.'
          : null
  // A processed schedule is final (81): nothing can change until it is reopened (82).
  const readOnlyReason = termReason || (processed ? 'This schedule is processed and final. Reopen it to make changes.' : null)
  const disabled = builder.busy || builder.needsRefresh || Boolean(readOnlyReason)
  const canRequest = user.role === ROLES.ADVISOR && !disabled
  const credit = schedule?.creditHours
  // Req 60: a bachelor-project term has no required regular courses; accompanying courses go through extra hours.
  const bachelor = schedule?.bachelorProject === true
  const chosen = selectedCourse && { ...selectedCourse }
  const openIssue = (issue) => {
    const course = allCourses.find((item) => item.offeringId === issue.offeringId || (issue.courseId && item.courseId === issue.courseId))
    // An optional course stays closed until the mandatory courses are scheduled.
    if (course) open(course, Boolean(mandatoryLock) && [...other, ...electives].includes(course))
  }

  // Mandatory courses come first, every time: optional courses and electives
  // stay locked until each mandatory course has all its meetings. A course the
  // server says no longer fits the allowance, or one with a pending or approved
  // term exemption, does not hold the others back. The server's validation
  // (MISSING_MANDATORY_COURSE) still blocks sharing either way.
  const overAllowance = new Set((schedule?.validation?.issues ?? []).filter((issue) => issue.code === 'MANDATORY_OVER_ALLOWANCE').map((issue) => issue.offeringId))
  const stateOf = (course) => courseState(course, saved.has(course.offeringId))
  const pendingMandatory = bachelor
    ? []
    : mandatory.filter((course) => {
        const request = latestRequests.get(course.courseId)
        const exempting = request && [REQUEST_STATUS.PENDING, REQUEST_STATUS.APPROVED].includes(request.status)
        return stateOf(course) !== 'done' && !overAllowance.has(course.offeringId) && !exempting
      })
  const nextMandatory = pendingMandatory[0]?.offeringId
  const mandatoryLock =
    !readOnlyReason && pendingMandatory.length
      ? `Finish the mandatory courses first: ${pendingMandatory.map((course) => course.code).join(', ')}.`
      : null
  const open = (course, locked) => {
    if (!locked) setOfferingId(course.offeringId)
  }

  function courseRow(course, locked) {
    const request = latestRequests.get(course.courseId)
    const progress = componentProgress(course)
    const selected = saved.has(course.offeringId)
    const state = stateOf(course)
    const current = offeringId === course.offeringId
    return (
      <li key={course.offeringId} className="flex flex-col gap-0.5">
        <div className="flex items-start gap-1">
          <button
            type="button"
            className={cn(
              'flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 ease-out',
              'enabled:hover:bg-surface-sunken disabled:cursor-not-allowed',
              current && 'bg-surface-sunken',
            )}
            data-course-row={course.offeringId}
          onClick={() => open(course, locked)}
            disabled={builder.busy || locked}
            title={locked ? mandatoryLock : undefined}
          >
            <CourseMark state={state} locked={locked} />
            <span className="min-w-0 flex-1">
              <span className={cn('block text-small font-medium break-words', locked ? 'text-ink-muted' : 'text-ink-strong')}>
                <span className="font-mono">{course.code ?? 'Unavailable course'}</span> · {course.name ?? 'Saved selection'}
              </span>
              <span className="mt-0.5 block text-caption text-ink-muted">
                {course.creditHours ?? 'Unknown'} h{course.recommendedSemester ? ` · Sem ${course.recommendedSemester}` : ''}
                {course.blockNumber ? ` · Block ${course.blockNumber}` : ''} ·{' '}
                {!selected
                  ? 'Not selected'
                  : !course.slots.length
                    ? 'Incomplete · no meetings'
                    : progress.length
                      ? progress.map((part) => `${componentLabel(part.type)} ${part.meetings.length}/${part.required.total}`).join(' · ')
                      : `${course.slots.length} saved meetings`}
              </span>
            </span>
            {course.offeringId === nextMandatory ? (
              <Badge tone="warning" dot={false} className="shrink-0">
                Next
              </Badge>
            ) : null}
          </button>
          {selected ? (
            <Button size="sm" variant="ghost" icon="trash" iconOnly aria-label={`Remove all slots for ${course.code ?? 'this course'}`} disabled={disabled} className="mt-0.5" onClick={() => builder.saveSlots(course, [], [])} />
          ) : null}
        </div>
        {request || (course.mandatory && user.role === ROLES.ADVISOR) ? (
          <div className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-4">
            {request ? (
              <span className="flex items-center gap-1 text-caption text-ink-muted">
                Term exemption <StatusBadge status={request.status} />
              </span>
            ) : null}
            {course.mandatory && user.role === ROLES.ADVISOR ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={!canRequest || requests.isPending || Boolean(requests.error)}
                disabledReason={
                  request?.status === REQUEST_STATUS.PENDING
                    ? 'An exemption request is already pending for this term.'
                    : course.mandatoryExemptForTerm || request?.status === REQUEST_STATUS.APPROVED
                      ? 'An exemption is already approved for this term.'
                      : undefined
                }
                onClick={() => setRemovalCourse(course)}
              >
                Request term exemption
              </Button>
            ) : null}
          </div>
        ) : null}
      </li>
    )
  }

  function courseSection(title, courses, { description, locked = false, count } = {}) {
    return (
      <section aria-label={title} className="flex flex-col gap-2 px-3 py-4">
        <div className="flex items-baseline justify-between gap-2 px-2">
          <h3 className="text-small font-semibold text-ink-strong">{title}</h3>
          {count ? <span className="shrink-0 text-caption text-ink-muted">{count}</span> : null}
        </div>
        {locked ? (
          <p className="mx-2 flex items-start gap-1.5 rounded-md bg-surface-sunken px-2.5 py-2 text-caption text-ink">
            <Icon name="lock" size={12} className="mt-0.5 shrink-0" />
            {mandatoryLock}
          </p>
        ) : description ? (
          <p className="px-2 text-caption text-ink-muted">{description}</p>
        ) : null}
        {!courses.length ? (
          <p className="px-2 text-small text-ink-muted">No courses to show.</p>
        ) : (
          <ul className="flex flex-col gap-1">{courses.map((course) => courseRow(course, locked))}</ul>
        )}
      </section>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-section font-semibold text-ink-strong">
            Schedule Builder {schedule ? <StatusBadge status={schedule.status} /> : null}
            {bachelor ? <Badge tone="review">Bachelor project</Badge> : null}
          </h2>
          <p className="mt-1 text-small text-ink-muted">
            {schedule
              ? (builder.term.data?.name ?? (builder.term.error ? 'Term unavailable' : 'Loading academic term…'))
              : 'Create an empty draft for the active academic term.'}
          </p>
          {schedule?.updatedAt ? <p className="mt-1 text-caption text-ink-muted">Last saved {formatDateTime(schedule.updatedAt)}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="text-small text-ink-muted">
            {builder.feedback}
          </span>
          {schedule ? (
            <Button size="sm" disabled={builder.busy} onClick={() => builder.refresh().catch(() => {})}>
              Refresh
            </Button>
          ) : null}
          {schedule && user.role === ROLES.ADVISOR && !processed && !bachelor ? <Button size="sm" variant="ghost" icon="spark" to={`/students/${student.id}/assistant`}>Ask AI</Button> : null}
          {schedule && user.role === ROLES.ADVISOR ? <Button size="sm" disabledReason={readOnlyReason || (disabled ? 'Finish or refresh the current change first.' : null)} onClick={() => setExtraHoursOpen(true)}>Request extra hours</Button> : null}
          {schedule && !processed ? (
            <Button
              size="sm"
              variant="danger-quiet"
              icon="refresh"
              disabledReason={readOnlyReason || (disabled ? 'Finish or refresh the current change first.' : !schedule.courses.length ? 'Nothing is selected yet.' : null)}
              onClick={() => setStartOver(true)}
            >
              Start over
            </Button>
          ) : null}
          {schedule && !bachelor && !processed ? (
            <Button size="sm" icon="cap" disabledReason={readOnlyReason || (disabled ? 'Finish or refresh the current change first.' : null)} onClick={() => setBachelorOpen(true)}>
              Add bachelor project
            </Button>
          ) : null}
          {!schedule ? (
            <Button variant="primary" loading={builder.busy} onClick={builder.create}>
              Create draft
            </Button>
          ) : processed ? (
            <Button
              icon="refresh"
              disabledReason={termReason || (builder.needsRefresh ? 'Refresh the schedule first.' : builder.busy ? 'Finish the current change first.' : null)}
              onClick={() => setStatusDialog('reopen')}
            >
              Reopen schedule
            </Button>
          ) : ready ? (
            <Button
              variant="primary"
              icon="check"
              disabledReason={
                readOnlyReason ||
                (builder.needsRefresh
                  ? 'Refresh the schedule before processing.'
                  : builder.busy
                    ? 'Finish the current change first.'
                    : !schedule.validation.valid
                      ? 'Resolve the blocking validation issues first.'
                      : null)
              }
              onClick={() => setStatusDialog('process')}
            >
              Process schedule
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={builder.busy}
              disabledReason={
                readOnlyReason ||
                (builder.needsRefresh
                  ? 'Refresh the schedule before sharing.'
                  : !schedule.validation.valid
                    ? 'Resolve the blocking validation issues first.'
                    : null)
              }
              onClick={builder.share}
            >
              Ready for student review
            </Button>
          )}
        </div>
      </header>
      {builder.saveError && !chosen ? (
        <Alert tone="danger" title="Action could not be completed">
          {builder.saveError}
        </Alert>
      ) : null}
      {readOnlyReason ? (
        <Alert
          tone="locked"
          action={
            builder.term.error && !termUnavailable ? (
              <Button size="sm" onClick={builder.term.refetch}>
                Retry
              </Button>
            ) : null
          }
        >
          {readOnlyReason}
        </Alert>
      ) : null}
      {schedule ? (
        <p className="text-small text-ink-muted">
          {processed
            ? 'Processed · final. The student sees this schedule and can download it.'
            : ready
              ? 'Visible to the student for review. Advisor editing remains available. Process it once every request is resolved.'
              : 'Draft · hidden from the student. Incomplete selections are saved automatically.'}
        </p>
      ) : null}
      {bachelor ? (
        <Alert
          tone="info"
          icon="cap"
          title={`Bachelor-project term${builder.term.data?.name ? ` · ${builder.term.data.name}` : ''}.`}
          action={
            <Button size="sm" variant="ghost" to={`/students/${student.id}/extra-hours?${new URLSearchParams({ draftId: schedule.id })}`}>
              View extra hours
            </Button>
          }
        >
          The student takes the bachelor project this term, so no regular course is required. Up to four accompanying courses (at most two core and two humanities, 24 hours) can be added, and each needs extra hours for its full credit value, approved and paid or deferred, before it counts.
        </Alert>
      ) : null}
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] min-[1400px]:grid-cols-[minmax(0,1fr)_23rem]">
        <Card aria-label="Selected timetable" className="lg:col-start-1 lg:row-start-1">
          <Card.Header
            title="Weekly timetable"
            description={chosen ? 'Choosing meetings on the table. The rest of the schedule is shown in grey.' : 'Pick a course from the course list, then choose its meetings right on the table.'}
          />
          <Card.Body dense>
            {chosen ? (
              <SlotPicker
                key={chosen.offeringId}
                course={chosen}
                builder={builder}
                otherSessions={(schedule?.sessions ?? []).filter((slot) => slot.offeringId !== chosen.offeringId)}
                onClose={() => {
                  // Back to the course the picking started from.
                  const id = chosen.offeringId
                  setOfferingId(null)
                  requestAnimationFrame(() => document.querySelector(`[data-course-row="${id}"]`)?.focus())
                }}
                readOnlyReason={readOnlyReason || (builder.needsRefresh ? 'Refresh the schedule before editing.' : null)}
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <WeeklyTimetable
                    className="min-w-130"
                    sessions={schedule?.sessions ?? []}
                    density="compact"
                    label="Selected weekly timetable"
                    cue={builder.cue}
                    highlightIds={schedule?.sessions.filter((slot) => slot.offeringId === offeringId).map((slot) => slot.id)}
                  />
                </div>
                <details className="mt-3 xl:hidden">
                  <summary className="cursor-pointer text-small font-medium">Selected meeting list</summary>
                  {schedule?.sessions.length ? (
                    <ul className="mt-2 divide-y divide-line text-small">
                      {schedule.sessions.map((slot) => (
                        <li key={slot.id} className="py-2">
                          <button className="text-left hover:underline" onClick={() => setOfferingId(slot.offeringId)}>
                            {slot.code} · {componentLabel(slot.type)} · {dayLabel(slot.day)} · Slot {slot.slot} · {slot.weekPattern.replaceAll('_', ' ')} ·{' '}
                            {slot.room ?? 'Location unavailable'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-small text-ink-muted">No meetings selected.</p>
                  )}
                </details>
              </>
            )}
          </Card.Body>
        </Card>
        <aside aria-label="Courses" className="min-w-0 rounded-lg border border-line bg-surface lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <div className="border-b border-line bg-surface px-5 py-3.5 lg:sticky lg:top-0 lg:z-10">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-section font-semibold text-ink-strong">Courses</h3>
              {credit ? (
                <span className="font-mono text-small text-ink-strong">
                  {credit.selected ?? 0}
                  {credit.allowed != null ? ` / ${credit.allowed}` : ''} h
                </span>
              ) : null}
            </div>
            {credit?.allowed != null ? (
              <>
                <Meter value={credit.selected ?? 0} max={credit.allowed} label="Credit hours selected" className="mt-2" />
                <p className="mt-1.5 text-caption text-ink-muted">
                  {Math.max(0, credit.allowed - (credit.selected ?? 0))} of {credit.allowed} hours left
                </p>
              </>
            ) : null}
          </div>
          {schedule ? (
            <BuilderValidationPanel
              validation={schedule.validation}
              status={schedule.status}
              onCourse={openIssue}
              courseLabel={(issue) => allCourses.find((item) => item.offeringId === issue.offeringId || (issue.courseId && item.courseId === issue.courseId))?.code ?? null}
              className="border-b border-line px-5 py-3.5"
            />
          ) : null}
          {!schedule ? (
            <p className="px-5 py-4 text-small text-ink-muted">Create the draft to see the eligible courses.</p>
          ) : options.isPending ? (
            <div className="px-5 py-4">
              <LoadingSection shape="list" label="Loading eligible courses…" />
            </div>
          ) : options.error ? (
            <ErrorState title="Couldn't load course options" error={options.error} onRetry={options.refetch} />
          ) : (
            <div className="flex flex-col divide-y divide-line">
              {courseSection('Mandatory courses', mandatory, {
                count: mandatory.length ? `${mandatory.filter((course) => stateOf(course) === 'done').length} of ${mandatory.length} done` : null,
                description: bachelor
                  ? 'Not required in a bachelor-project term. Only core courses and the listed humanities can accompany the project, funded by extra hours.'
                  : 'Schedule these first, earlier semesters first. An approved exemption leaves a course out for this term only.',
              })}
              {courseSection('Other eligible courses', other, {
                locked: Boolean(mandatoryLock),
                description: bachelor
                  ? 'Accompanying courses: at most two core and two humanities, each funded in full by extra hours.'
                  : 'Current-semester courses, once the mandatory courses are scheduled.',
              })}
              {electives.length || options.data.electiveRequirement
                ? courseSection('Elective choices', electives, {
                    locked: Boolean(mandatoryLock),
                    description: `${options.data.electiveRequirement?.remainingCount ?? 'Unknown'} choices remaining overall · Up to ${options.data.electiveRequirement?.allowedSelectionCount ?? 'unconfigured'} this term. At most one course per choice block.`,
                  })
                : null}
              {unavailable.length
                ? courseSection('Selected courses requiring attention', unavailable, {
                    description: 'No longer in the eligible list. Check validation or remove their saved slots.',
                  })
                : null}
            </div>
          )}
        </aside>
        <Card aria-label="Schedule summary" className="lg:col-start-1 lg:row-start-2">
          <Card.Body className="flex flex-col gap-5">
            <section>
              <h3 className="font-semibold text-ink-strong">Credit hours</h3>
              {credit ? <CreditGauge credit={credit} bachelor={bachelor} /> : <p className="mt-2 text-small text-ink-muted">Available after draft creation.</p>}
              {credit?.approvedExtra > 0 ? (
                <p className="mt-2 text-small text-ink-muted">
                  Paid extra hours fund only their named courses.{' '}
                  <Button variant="ghost" size="sm" to={`/students/${student.id}/extra-hours?${new URLSearchParams({ draftId: schedule.id })}`}>
                    View requests
                  </Button>
                </p>
              ) : null}
            </section>
            <BuilderPreferences preferences={schedule?.preferences} />
          </Card.Body>
        </Card>
      </div>
      <section className="flex min-w-0 flex-col gap-5" aria-label="Term exemptions">
          {requests.error ? <ErrorState title="Couldn't load term-exemption statuses" error={requests.error} onRetry={requests.refetch} /> : null}
          {requests.data?.length ? (
            <details className="border-t border-line pt-4">
              <summary className="cursor-pointer font-medium">Term exemption history ({requests.data.length})</summary>
              <ul className="mt-2 divide-y divide-line">
                {requests.data.map((request) => (
                  <li key={request.id} className="py-3 text-small">
                    <span className="flex flex-wrap items-center gap-2">
                      <strong>{request.course?.code ?? 'Course unavailable'}</strong>
                      <StatusBadge status={request.status} />
                      <span className="text-ink-muted">{formatDateTime(request.submittedAt)}</span>
                    </span>
                    <p className="mt-1 whitespace-pre-wrap">{request.explanation}</p>
                    {request.status === REQUEST_STATUS.APPROVED ? (
                      <p className="mt-1 text-ink-muted">Excluded from scheduling for this term. The course remains mandatory to complete in a later term.</p>
                    ) : null}
                    {request.decision ? (
                      <p className="mt-1 whitespace-pre-wrap text-ink-muted">
                        {request.decision.decidedBy?.fullName} · {formatDateTime(request.decision.decidedAt)}: {request.decision.note}
                      </p>
                    ) : null}
                    {user.role === ROLES.COORDINATOR ? (
                      <Button size="sm" variant="ghost" to={`/mandatory-removal-requests/${request.id}`}>
                        View request
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
      </section>
      {extraHoursOpen ? <ExtraHoursRequestDialog draftId={schedule.id} onClose={() => setExtraHoursOpen(false)} /> : null}
      {bachelorOpen && schedule ? <BachelorProjectDialog student={student} builder={builder} termName={builder.term.data?.name} onClose={() => setBachelorOpen(false)} /> : null}
      {statusDialog === 'process' && schedule ? (
        <ProcessDialog student={student} builder={builder} coordinator={user.role === ROLES.COORDINATOR} onClose={() => setStatusDialog(null)} />
      ) : null}
      <ConfirmDialog
        open={startOver}
        title="Clear this schedule and start over?"
        description={`Every course is removed from ${student.fullName.split(' ')[0]}'s draft and its seats are released. The draft itself stays, empty, so you can build it again from the mandatory courses.`}
        confirmLabel="Clear schedule"
        icon="refresh"
        loading={builder.busy}
        onCancel={() => setStartOver(false)}
        onConfirm={async () => {
          setOfferingId(null)
          await builder.clearAll()
          setStartOver(false)
        }}
      />
      {statusDialog === 'reopen' && schedule ? <ReopenDialog student={student} builder={builder} onClose={() => setStatusDialog(null)} /> : null}
      {removalCourse && canSchedule(removalCourse) ? <MandatoryRemovalDialog course={removalCourse} draftId={schedule.id} termName={builder.term.data?.name} onClose={() => setRemovalCourse(null)} /> : null}
    </div>
  )
}
