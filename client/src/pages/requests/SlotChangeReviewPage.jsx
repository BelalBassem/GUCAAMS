import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import DecisionDialog from '../../components/DecisionDialog.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { SLOT_CHANGE_DECISION_NOTE_MAX, approveSlotChange, getSlotChangeRequest, rejectSlotChange } from '../../services/slotChangeService.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ADVISING_STATUS, DECISIONS, SLOT_CHANGE_STATUS, STATUS_META } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS, dayLabel, meetingWhen, sessionGroup, sessionInstructor } from '../../utils/timetable.js'

const QUEUE = '/slot-change-requests'
const componentName = (type) => (SESSION_TYPE_LABELS[type] ?? type).toLowerCase()
const when = (session) => `${dayLabel(session.day)} ${meetingWhen(session)}`
const meetingText = (session) => [when(session), sessionGroup(session), session.room].filter(Boolean).join(' · ')

function MeetingList({ sessions, empty }) {
  if (!sessions?.length) return <span className="text-ink-muted">{empty}</span>
  return (
    <ul className="flex flex-col gap-0.5">
      {sessions.map((session) => (
        <li key={session.id} className="font-mono text-small">
          {meetingText(session)}
        </li>
      ))}
    </ul>
  )
}

// One alternative meeting: when, where, seats left and what it would clash with.
function AlternativeOption({ alternative, selected, onSelect }) {
  const used = alternative.capacity - alternative.remainingCapacity
  const full = alternative.remainingCapacity <= 0
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'flex flex-col gap-2.5 rounded-lg border bg-surface p-4 text-left shadow-xs transition-colors duration-150 ease-out',
        selected ? 'border-ember-600 bg-ember-50' : 'border-line hover:border-line-control',
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="flex flex-col">
          <span className="text-body font-semibold text-ink-strong">{sessionGroup(alternative)}</span>
          <span className="font-mono text-small text-ink">{when(alternative)}</span>
        </span>
        <span aria-hidden="true" className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border bg-surface', selected ? 'border-ember-600' : 'border-line-control')}>
          {selected ? <span className="size-2 rounded-full bg-ember-600" /> : null}
        </span>
      </span>
      <span className="text-small text-ink-muted">{[alternative.room, sessionInstructor(alternative)].filter(Boolean).join(' · ')}</span>
      <span className="flex flex-col gap-1">
        <Meter value={used} max={alternative.capacity} label={`Seats taken in ${sessionGroup(alternative)}`} />
        <span className={cn('font-mono text-small', full ? 'text-crimson-ink' : 'text-ink')}>
          {full ? 'Full' : `${alternative.remainingCapacity} of ${alternative.capacity} seats left`}
        </span>
      </span>
      <span className="flex flex-wrap gap-1.5">
        {alternative.clashes.length ? (
          alternative.clashes.map((clash) => (
            <Badge key={clash.slotId} tone="danger">
              Clashes with {clash.courseCode} {componentName(clash.componentType)}
            </Badge>
          ))
        ) : (
          <Badge tone="success">No clash</Badge>
        )}
      </span>
    </button>
  )
}

const isOpen = (alternative) => !alternative.clashes.length && alternative.remainingCapacity > 0

// The alternative being previewed: the one picked, else the first free one without a clash.
function chosenAlternative(comparison, selectedId) {
  const alternatives = comparison?.alternatives ?? []
  return alternatives.find((alternative) => alternative.id === selectedId) ?? alternatives.find(isOpen) ?? alternatives[0] ?? null
}

// Why the chosen alternative can't be approved, or undefined when it can. The
// server checks all of this again (and the whole schedule) when approving.
function approveBlockedReason(request, comparison, selected) {
  if (request.currentSlots.length !== 1) return 'This older request names more than one meeting, so it can only be rejected. The student can send it again for one meeting.'
  if (!comparison) return "The student's advising schedule no longer exists."
  if (comparison.draftStatus !== ADVISING_STATUS.READY_FOR_STUDENT_REVIEW) {
    return `The schedule is ${STATUS_META[comparison.draftStatus]?.label ?? 'not ready for review'}; only a schedule Ready for Student Review can be changed here.`
  }
  if (!comparison.current.length) return 'The requested meeting is no longer in the schedule.'
  if (!selected) return 'There is no other meeting to move the student to.'
  if (selected.remainingCapacity <= 0) return `${sessionGroup(selected)} is full.`
  if (selected.clashes.length) return `${sessionGroup(selected)} clashes with ${selected.clashes.map((clash) => `${clash.courseCode} ${componentName(clash.componentType)}`).join(', ')}.`
  return undefined
}

// Refusals after which the page must show the server's current state.
const REFRESH_CODES = ['NOT_PENDING', 'SCHEDULE_CHANGED', 'CURRENT_SLOT_CHANGED', 'INVALID_REPLACEMENT', 'NOT_IN_REVIEW', 'REQUEST_SCHEDULE_MISMATCH', 'INVALID_ADVISING_STUDENT', 'SCHEDULE_INVALID']

// The server's refusal, with what to do next.
function decisionError(error) {
  if (!error) return null
  const next = {
    SCHEDULE_CHANGED: "The student's schedule changed after this page loaded. The comparison has been refreshed: check it, then approve again.",
    CURRENT_SLOT_CHANGED: 'The requested meeting is no longer in the student\'s schedule. Reject this request; the student can send a new one.',
    INVALID_REPLACEMENT: 'That meeting can no longer be offered. The alternatives have been refreshed: pick another one.',
    NOT_IN_REVIEW: 'The schedule is no longer Ready for Student Review, so it can\'t be changed from here. Reject the request, or open the Schedule Builder.',
    REQUEST_SCHEDULE_MISMATCH: 'This request no longer matches the student\'s schedule for its term. Reject it instead.',
    INVALID_ADVISING_STUDENT: 'The student is no longer an active advising student. Reject the request instead.',
    REQUEST_SLOT_AMBIGUOUS: 'This older request names more than one meeting. Reject it; the student can send it again for one meeting.',
  }[error.code]
  const issues = error.code === 'SCHEDULE_INVALID' ? (error.details?.issues ?? []) : []
  if (!issues.length) return next ?? error.message
  return (
    <span className="flex flex-col gap-1">
      <span>The change would leave the schedule invalid, so nothing was changed:</span>
      <ul className="list-disc pl-5">
        {issues.map((issue, index) => (
          <li key={`${issue.code}-${index}`}>{issue.message}</li>
        ))}
      </ul>
    </span>
  )
}

// Approve or reject, under the alternatives (req 48). Shown only while Pending.
function DecisionBar({ request, selected, blockedReason, onDecide }) {
  const current = request.currentSlots[0]
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-xs md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body font-semibold text-ink-strong">Decide on this request</span>
        {blockedReason ? (
          <span className="text-small text-ochre-ink">Approve unavailable: {blockedReason}</span>
        ) : (
          <span className="text-small text-ink-muted">
            Approving moves only {current ? <span className="font-mono">{when(current)}</span> : 'this meeting'} to{' '}
            <span className="font-mono">{`${sessionGroup(selected)}, ${when(selected)}`}</span>. The schedule stays Ready for Student Review.
          </span>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2">
        <Button onClick={() => onDecide(DECISIONS.REJECT)}>Reject</Button>
        <Button variant="primary" icon="check" disabledReason={blockedReason} onClick={() => onDecide(DECISIONS.APPROVE)}>
          Approve
        </Button>
      </div>
    </div>
  )
}

// A decided or withdrawn request: the student's schedule as it is now.
function ScheduleNow({ request, comparison }) {
  if (!comparison) return null
  const replaced = request.status === SLOT_CHANGE_STATUS.APPROVED ? (request.response?.replacementSlots ?? []).map((session) => session.id) : []
  return (
    <section className="flex flex-col gap-2" aria-labelledby="schedule-now">
      <h2 id="schedule-now" className="text-section font-semibold text-ink-strong">
        Student's schedule now
      </h2>
      {replaced.length ? <p className="text-small text-ink-muted">The new {componentName(request.componentType)} is outlined.</p> : null}
      <div className="overflow-x-auto">
        <WeeklyTimetable className="min-w-200" density="compact" sessions={comparison.schedule} highlightIds={replaced} label="The student's schedule now" />
      </div>
    </section>
  )
}

// The comparison of the requested slot with every alternative (req 47).
function Comparison({ request, comparison, selected, onSelect, actions }) {
  const type = componentName(request.componentType)

  if (!comparison) {
    return (
      <>
        <Card>
          <EmptyState icon="calendar" title="The student's advising schedule no longer exists" description="There is nothing to compare this request with. The request and its history stay as they are." />
        </Card>
        {actions}
      </>
    )
  }
  const { alternatives, current, schedule } = comparison
  const currentIds = new Set(current.map((session) => session.id))
  const withReplacement = selected ? [...schedule.filter((session) => !currentIds.has(session.id)), selected] : schedule
  const free = alternatives.filter(isOpen).length

  return (
    <section className="flex flex-col gap-4" aria-labelledby="slot-comparison">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="slot-comparison" className="text-section font-semibold text-ink-strong">
            Current {type} and alternatives
          </h2>
          <p className="text-small text-ink-muted">
            {alternatives.length
              ? `${alternatives.length} other ${request.course.code} ${type} ${alternatives.length === 1 ? 'meeting' : 'meetings'}; ${free} with a free seat and no clash.`
              : `No other ${request.course.code} ${type} meeting is published this term.`}
          </p>
        </div>
      </div>

      {comparison.draftStatus !== ADVISING_STATUS.READY_FOR_STUDENT_REVIEW ? (
        <Alert tone="warning" title={`The schedule is now ${STATUS_META[comparison.draftStatus]?.label ?? 'not ready for review'}.`}>
          The comparison below uses the schedule as it is now, not as it was when the student asked.
        </Alert>
      ) : null}
      {!comparison.offeringPublished ? (
        <Alert tone="warning" title={`${request.course.code} is not published this term.`}>
          Its meetings can't be offered as alternatives until the offering is published again.
        </Alert>
      ) : null}

      <div className="rounded-lg border border-line bg-surface-sunken px-4 py-3">
        <span className="text-small font-medium text-ink-strong">Current {type} in the schedule</span>
        <div className="mt-1">
          <MeetingList sessions={current} empty={`The schedule no longer holds a ${request.course.code} ${type}.`} />
        </div>
      </div>

      {alternatives.length ? (
        <div role="radiogroup" aria-label={`Alternative ${type} meetings to compare`} className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {alternatives.map((alternative) => (
            <AlternativeOption key={alternative.id} alternative={alternative} selected={alternative.id === selected?.id} onSelect={() => onSelect(alternative.id)} />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState icon="calendar" title={`No alternative ${type} to offer`} description={`Every published ${request.course.code} ${type} meeting is already the student's own.`} />
        </Card>
      )}

      {actions}

      <div className="grid items-start gap-5 2xl:grid-cols-2" aria-live="polite">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
            Schedule now
            <Badge dot={false}>Current</Badge>
          </span>
          <div className="overflow-x-auto">
            <WeeklyTimetable className="min-w-200" mode="compare" density="compact" sessions={schedule} compareWith={withReplacement} highlightIds={[...currentIds]} showLegend={false} label="The student's schedule now" />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
            {selected ? `With ${sessionGroup(selected)}, ${when(selected)}` : 'No alternative chosen'}
            <Badge tone="review" dot={false}>
              Preview
            </Badge>
          </span>
          <div className="overflow-x-auto">
            <WeeklyTimetable
              className="min-w-200"
              mode="compare"
              density="compact"
              sessions={withReplacement}
              compareWith={schedule}
              highlightIds={selected ? [selected.id] : []}
              label={selected ? `The student's schedule with ${sessionGroup(selected)}` : "The student's schedule"}
            />
          </div>
        </div>
      </div>
    </section>
  )
}

function RequestSummary({ request }) {
  const response = request.response
  return (
    <Card>
      <Card.Header title="Request" description={`Sent ${formatDateTime(request.submittedAt)}`} />
      <Card.Body className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Student">
            <span className="flex flex-col">
              <span>{request.student.fullName}</span>
              <span className="font-mono text-caption text-ink-muted">{request.student.studentId}</span>
            </span>
          </Detail>
          <Detail label="Advisor">{request.advisor?.fullName ?? 'Not assigned'}</Detail>
          <Detail label="Course">
            <span className="flex flex-col">
              <span className="font-mono">{request.course.code}</span>
              <span className="text-caption text-ink-muted">{request.course.name}</span>
            </span>
          </Detail>
          <Detail label="Component">{SESSION_TYPE_LABELS[request.componentType] ?? request.componentType}</Detail>
        </dl>
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="text-caption font-medium text-ink-muted">Slot when the student asked</span>
            <MeetingList sessions={request.currentSlots} empty="Not recorded" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-caption font-medium text-ink-muted">Student's preference note</span>
            {request.note ? <p className="text-body text-ink">“{request.note}”</p> : <span className="text-ink-muted">No note</span>}
          </div>
        </div>
        {request.status === SLOT_CHANGE_STATUS.WITHDRAWN ? (
          <Alert tone="info" title={`The student withdrew this request${request.withdrawnAt ? ` on ${formatDateTime(request.withdrawnAt)}` : ''}.`}>
            Nothing needs to be decided.
          </Alert>
        ) : null}
        {response ? (
          <Alert tone={request.status === SLOT_CHANGE_STATUS.APPROVED ? 'success' : 'info'} title={`${STATUS_META[request.status]?.label ?? 'Decided'} by ${response.decidedBy?.fullName ?? 'staff'} on ${formatDateTime(response.decidedAt)}.`}>
            {request.status === SLOT_CHANGE_STATUS.APPROVED ? (
              <span className="font-mono">New slot: {response.replacementSlots.map(meetingText).join('; ') || 'not recorded'}. </span>
            ) : null}
            {response.note ? <span>“{response.note}”</span> : null}
          </Alert>
        ) : null}
      </Card.Body>
    </Card>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading the request">
      <Skeleton className="h-48 w-full rounded-lg" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-36 w-full rounded-lg" />
        <Skeleton className="h-36 w-full rounded-lg" />
      </div>
    </div>
  )
}

// One advising student's slot-change request for its Advisor or a Coordinator:
// the request (46), the comparison of the current slot with the alternatives,
// their remaining seats and timetable clashes (47), and the decision (48).
export default function SlotChangeReviewPage() {
  const { requestId } = useParams()
  const [params] = useSearchParams()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [selectedId, setSelectedId] = useState(null)
  const [decision, setDecision] = useState(null)
  const query = useQuery({
    queryKey: ['slot-change-requests', 'staff', 'detail', requestId],
    queryFn: () => getSlotChangeRequest(requestId),
    retry: (failures, error) => failures < 1 && (!error?.status || error.status >= 500),
  })
  const candidate = params.get('from')
  const origin = candidate && /^\/slot-change-requests(\?[^#]*)?$/.test(candidate) ? candidate : QUEUE
  const request = query.data?.request
  const comparison = query.data?.comparison ?? null
  const selected = chosenAlternative(comparison, selectedId)
  const pending = request?.status === SLOT_CHANGE_STATUS.PENDING
  const blockedReason = request ? approveBlockedReason(request, comparison, selected) : undefined

  const decide = useMutation({
    mutationFn: ({ decision: choice, note, replacementSlotId, expectedRevision }) =>
      choice === DECISIONS.APPROVE ? approveSlotChange(requestId, { replacementSlotId, expectedRevision, note }) : rejectSlotChange(requestId, { note }),
    onSuccess: async (updated, { decision: choice, replacement }) => {
      setDecision(null)
      toast.success(choice === DECISIONS.APPROVE ? 'Slot change approved' : 'Slot change rejected', {
        description:
          choice === DECISIONS.APPROVE
            ? `${updated.student.fullName} now has ${replacement}. The schedule stays Ready for Student Review.`
            : `${updated.student.fullName}'s schedule stays as it is. They can see your answer on their requests page.`,
      })
      // The request, the queue, and every view of the student's schedule and builder.
      await Promise.all(['slot-change-requests', 'advising-builder', 'builder-options', 'builder-slots', 'schedule'].map((name) => queryClient.invalidateQueries({ queryKey: [name] })))
    },
    onError: async (error) => {
      if (REFRESH_CODES.includes(error.code)) await query.refetch()
      if (error.code === 'NOT_PENDING') {
        setDecision(null)
        toast.error('This request was already decided', { description: 'Someone else decided it, or the student withdrew it. The page now shows what was recorded.' })
      }
    },
  })
  const openDecision = (choice) => {
    decide.reset()
    setDecision(choice)
  }

  let content
  if (query.isPending) content = <Loading />
  else if (query.error?.status === 404 || query.error?.status === 400) {
    content = (
      <Card>
        <EmptyState
          icon="inbox"
          title="This request isn't available"
          description="It doesn't exist, or it belongs to a student who isn't assigned to you."
          action={
            <Button to={QUEUE} icon="arrow-left">
              Slot-change requests
            </Button>
          }
        />
      </Card>
    )
  } else if (query.error) {
    content = (
      <Card>
        <ErrorState title="Couldn't load the request" error={query.error} onRetry={() => query.refetch()} />
      </Card>
    )
  } else {
    content = (
      <>
        <RequestSummary request={request} />
        {pending ? (
          <Comparison
            request={request}
            comparison={comparison}
            selected={selected}
            onSelect={setSelectedId}
            actions={<DecisionBar request={request} selected={selected} blockedReason={blockedReason} onDecide={openDecision} />}
          />
        ) : (
          <ScheduleNow request={request} comparison={comparison} />
        )}
      </>
    )
  }

  return (
    <>
      <PageHeader
        back={{ label: 'Slot-change requests', to: origin }}
        title={request ? `${request.course.code} ${componentName(request.componentType)} change` : 'Slot-change request'}
        badge={request ? <StatusBadge status={request.status} /> : null}
        meta={request ? [request.student.fullName, request.student.studentId, request.academicTerm?.name] : []}
        actions={
          request ? (
            <Button to={`/students/${encodeURIComponent(request.student.id)}/builder`} icon="calendar">
              Open Schedule Builder
            </Button>
          ) : null
        }
      />
      {content}
      <DecisionDialog
        open={Boolean(decision) && Boolean(request)}
        fixed
        decision={decision ?? DECISIONS.APPROVE}
        title={decision === DECISIONS.APPROVE ? 'Approve slot change' : 'Reject slot change'}
        description={request ? `${request.student.fullName} · ${request.course.code} ${componentName(request.componentType)} · sent ${formatDateTime(request.submittedAt)}` : ''}
        approve={{ action: 'Approve change' }}
        reject={{ action: 'Reject request' }}
        noteRequired={false}
        noteMaxLength={SLOT_CHANGE_DECISION_NOTE_MAX}
        noteHelp="Optional. The student sees this note with your decision."
        notePlaceholder={{ approve: 'For example, why this meeting was chosen', reject: 'Why it was rejected, and what the student can do instead' }}
        approveDisabledReason={blockedReason}
        onCancel={() => setDecision(null)}
        onSubmit={({ decision: choice, note }) =>
          decide.mutate({
            decision: choice,
            note,
            replacementSlotId: selected?.slotId,
            expectedRevision: comparison?.revision,
            replacement: selected ? `${sessionGroup(selected)}, ${when(selected)}` : '',
          })
        }
        loading={decide.isPending}
        error={decisionError(decide.error)}
      >
        {(choice) =>
          request && choice === DECISIONS.APPROVE && selected ? (
            <div className="flex flex-col gap-3 rounded-md bg-surface-sunken px-4 py-3">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Detail label="From">
                  <MeetingList sessions={comparison?.current} empty="Not in the schedule" />
                </Detail>
                <Detail label="To">
                  <MeetingList sessions={[selected]} empty="" />
                </Detail>
              </dl>
              <p className="text-small text-ink-muted">Only this one meeting moves. The rest of the schedule and other students stay as they are.</p>
            </div>
          ) : choice === DECISIONS.REJECT ? (
            <p className="text-small text-ink-muted">The student's schedule stays as it is. Before the advising deadline they can send a new request.</p>
          ) : null
        }
      </DecisionDialog>
    </>
  )
}
