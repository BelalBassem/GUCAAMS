import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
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
import { getSlotChangeRequest } from '../../services/slotChangeService.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ADVISING_STATUS, SLOT_CHANGE_STATUS, STATUS_META } from '../../utils/statuses.js'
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

// The comparison of the requested slot with every alternative (req 47).
function Comparison({ request, comparison }) {
  const [selectedId, setSelectedId] = useState(null)
  const type = componentName(request.componentType)

  if (!comparison) {
    return (
      <Card>
        <EmptyState icon="calendar" title="The student's advising schedule no longer exists" description="There is nothing to compare this request with. The request and its history stay as they are." />
      </Card>
    )
  }
  const { alternatives, current, schedule } = comparison
  const selected = alternatives.find((alternative) => alternative.id === selectedId) ?? alternatives.find((alternative) => !alternative.clashes.length && alternative.remainingCapacity > 0) ?? alternatives[0]
  const currentIds = new Set(current.map((session) => session.id))
  const withReplacement = selected ? [...schedule.filter((session) => !currentIds.has(session.id)), selected] : schedule
  const free = alternatives.filter((alternative) => !alternative.clashes.length && alternative.remainingCapacity > 0).length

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
            <AlternativeOption key={alternative.id} alternative={alternative} selected={alternative.id === selected?.id} onSelect={() => setSelectedId(alternative.id)} />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState icon="calendar" title={`No alternative ${type} to offer`} description={`Every published ${request.course.code} ${type} meeting is already the student's own.`} />
        </Card>
      )}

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
// the request (46) and the comparison of the current slot with the alternatives,
// their remaining seats and timetable clashes (47).
export default function SlotChangeReviewPage() {
  const { requestId } = useParams()
  const [params] = useSearchParams()
  const query = useQuery({
    queryKey: ['slot-change-requests', 'staff', 'detail', requestId],
    queryFn: () => getSlotChangeRequest(requestId),
    retry: (failures, error) => failures < 1 && (!error?.status || error.status >= 500),
  })
  const candidate = params.get('from')
  const origin = candidate && /^\/slot-change-requests(\?[^#]*)?$/.test(candidate) ? candidate : QUEUE
  const request = query.data?.request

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
        <Comparison request={request} comparison={query.data.comparison} />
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
    </>
  )
}
