import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import BuilderPreferences from '../../components/BuilderPreferences.jsx'
import MandatoryRemovalDialog from '../../components/MandatoryRemovalDialog.jsx'
import ExtraHoursRequestDialog from '../../components/ExtraHoursRequestDialog.jsx'
import Badge from '../../components/ui/Badge.jsx'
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
import { formatDateTime } from '../../utils/formatters.js'
import { dayLabel } from '../../utils/timetable.js'
import BachelorProjectDialog from './BachelorProjectDialog.jsx'
import SlotPicker from './SlotPicker.jsx'
import BuilderValidationPanel from './BuilderValidationPanel.jsx'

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
  const [bachelorOpen, setBachelorOpen] = useState(false)
  const { schedule, options, requests } = builder
  if (!canManage)
    return (
      <Alert tone="locked" title="Assigned Advisor access required.">
        Only {student.assignedAdvisor?.fullName ?? 'the currently assigned Advisor'} or a Coordinator can create or edit this student's draft.
      </Alert>
    )
  if (builder.isPending)
    return (
      <p role="status" className="py-5">
        Loading schedule builder…
      </p>
    )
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
    if (course) setOfferingId(course.offeringId)
  }

  function courseSection(title, courses, description) {
    return (
      <section aria-label={title} className="border-t border-line pt-5">
        <h3 className="font-semibold text-ink-strong">{title}</h3>
        {description ? <p className="mt-1 text-small text-ink-muted">{description}</p> : null}
        {!courses.length ? (
          <p className="py-4 text-small text-ink-muted">No courses to show.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {courses.map((course) => {
              const request = latestRequests.get(course.courseId)
              const progress = componentProgress(course)
              const selected = saved.has(course.offeringId)
              return (
                <li key={course.offeringId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <button
                    type="button"
                    className="min-w-0 basis-full text-left break-words hover:underline sm:flex-1 sm:basis-auto"
                    onClick={() => setOfferingId(course.offeringId)}
                    disabled={builder.busy}
                  >
                    <span className="block font-medium text-ink-strong">
                      <span className="font-mono">{course.code ?? 'Unavailable course'}</span> · {course.name ?? 'Saved selection'}
                    </span>
                    <span className="mt-1 block text-small text-ink-muted">
                      {course.creditHours ?? 'Unknown'} hours{course.recommendedSemester ? ` · Semester ${course.recommendedSemester}` : ''}
                      {course.blockNumber ? ` · Choice block ${course.blockNumber}` : ''} ·{' '}
                      {!selected
                        ? 'Not selected'
                        : !course.slots.length
                          ? 'Incomplete · no meetings'
                          : progress.length
                            ? progress.map((part) => `${componentLabel(part.type)} ${part.meetings.length}/${part.required.total}`).join(' · ')
                            : `${course.slots.length} saved meetings`}
                    </span>
                  </button>
                  {request ? (
                    <span className="flex items-center gap-1 text-caption text-ink-muted">
                      Term exemption <StatusBadge status={request.status} />
                    </span>
                  ) : null}
                  {selected ? (
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => builder.saveSlots(course, [], [])}>
                      Remove all slots
                    </Button>
                  ) : null}
                  {course.mandatory && user.role === ROLES.ADVISOR ? (
                    <Button
                      size="sm"
                      variant="secondary"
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
                </li>
              )
            })}
          </ul>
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
          {schedule && user.role === ROLES.ADVISOR ? <Button size="sm" disabledReason={readOnlyReason || (disabled ? 'Finish or refresh the current change first.' : null)} onClick={() => setExtraHoursOpen(true)}>Request extra hours</Button> : null}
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
      {builder.saveError ? (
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
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="flex flex-col gap-5" aria-label="Schedule summary">
          <section>
            <h3 className="font-semibold text-ink-strong">Credit hours</h3>
            {credit ? (
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-small">
                {[
                  ['Selected', credit.selected],
                  ['Standard', credit.standard],
                  ['Currently allowed', credit.allowed],
                  ['Activated extra', credit.extra],
                  ['Approved, awaiting payment', credit.unpaidExtra ?? 0],
                  ['Remaining', credit.remaining],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="font-mono text-section font-semibold">{value ?? 'Unconfigured'}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-2 text-small text-ink-muted">Available after draft creation.</p>
            )}
          </section>
          {credit?.approvedExtra > 0 ? <p className="text-small text-ink-muted">Paid extra hours fund only their named courses. <Button variant="ghost" size="sm" to={`/students/${student.id}/extra-hours?${new URLSearchParams({ draftId: schedule.id })}`}>View requests</Button></p> : null}
          <BuilderValidationPanel validation={schedule?.validation} status={schedule?.status} onCourse={openIssue} />
          <BuilderPreferences preferences={schedule?.preferences} />
        </aside>
        <section className="flex min-w-0 flex-col gap-5" aria-label="Schedule workspace">
          <section aria-label="Selected timetable">
            <h3 className="mb-3 font-semibold text-ink-strong">Weekly timetable</h3>
            <div className="overflow-x-auto">
              <WeeklyTimetable
                className="min-w-180"
                sessions={schedule?.sessions ?? []}
                density="compact"
                label="Selected weekly timetable"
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
          </section>
          {schedule && options.isPending ? <p role="status">Loading eligible courses…</p> : null}
          {options.error ? <ErrorState title="Couldn't load course options" error={options.error} onRetry={options.refetch} /> : null}
          {schedule && options.data ? (
            <>
              {courseSection(
                'Mandatory courses',
                mandatory,
                bachelor
                  ? 'Not required in a bachelor-project term. Only core courses and the listed humanities can accompany the project, funded by extra hours.'
                  : 'Earlier semesters first. A course with an approved removal is left out for this term only and is still required later.',
              )}
              {courseSection(
                'Other eligible courses',
                other,
                bachelor
                  ? 'Accompanying courses: at most two core and two humanities, each funded in full by extra hours.'
                  : 'Current-semester courses. Mandatory coverage is checked before sharing.',
              )}
              {electives.length || options.data.electiveRequirement
                ? courseSection(
                    'Elective choices',
                    electives,
                    `${options.data.electiveRequirement?.remainingCount ?? 'Unknown'} choices remaining overall · Up to ${options.data.electiveRequirement?.allowedSelectionCount ?? 'unconfigured'} this term. Choose at most one course per choice block.`,
                  )
                : null}
            </>
          ) : null}
          {unavailable.length
            ? courseSection(
                'Selected courses requiring attention',
                unavailable,
                'These courses are no longer in the eligible list. Inspect validation or remove their saved slots.',
              )
            : null}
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
      </div>
      {extraHoursOpen ? <ExtraHoursRequestDialog draftId={schedule.id} onClose={() => setExtraHoursOpen(false)} /> : null}
      {bachelorOpen && schedule ? <BachelorProjectDialog student={student} builder={builder} termName={builder.term.data?.name} onClose={() => setBachelorOpen(false)} /> : null}
      {statusDialog === 'process' && schedule ? (
        <ProcessDialog student={student} builder={builder} coordinator={user.role === ROLES.COORDINATOR} onClose={() => setStatusDialog(null)} />
      ) : null}
      {statusDialog === 'reopen' && schedule ? <ReopenDialog student={student} builder={builder} onClose={() => setStatusDialog(null)} /> : null}
      {chosen ? (
        <SlotPicker
          key={chosen.offeringId}
          course={chosen}
          builder={builder}
          onClose={() => setOfferingId(null)}
          readOnlyReason={readOnlyReason || (builder.needsRefresh ? 'Refresh the schedule before editing.' : null)}
        />
      ) : null}
      {removalCourse && canSchedule(removalCourse) ? <MandatoryRemovalDialog course={removalCourse} draftId={schedule.id} termName={builder.term.data?.name} onClose={() => setRemovalCourse(null)} /> : null}
    </div>
  )
}
