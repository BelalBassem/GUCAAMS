import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import {
  SLOT_CHANGE_LOCKED_CODES,
  SLOT_CHANGE_NOTE_MAX,
  createSlotChangeRequest,
  getMySlotChangeRequests,
  getSlotChangeOptions,
  withdrawSlotChangeRequest,
} from '../../services/slotChangeService.js'
import { formatDateTime } from '../../utils/formatters.js'
import { SLOT_CHANGE_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS, dayLabel, meetingWhen, sessionGroup } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule', to: '/schedule' }, { label: 'Slot-change requests' }]
const OPTIONS_KEY = ['slot-change-requests', 'me', 'options']
const MINE_KEY = ['slot-change-requests', 'me']

const componentName = (type) => (SESSION_TYPE_LABELS[type] ?? type).toLowerCase()
const pendingKey = (courseId, type) => `${courseId}:${type}`

// "Sunday 08:15–09:45 · Tutorial 3 · C7.201"
function meetingText(session) {
  return [`${dayLabel(session.day)} ${meetingWhen(session)}`, sessionGroup(session), session.room].filter(Boolean).join(' · ')
}

function MeetingList({ sessions, empty = 'No slot' }) {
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

// Why the student cannot ask for a change now, in words that say what happens next.
function WindowNotice({ options }) {
  if (options.canRequest) {
    return (
      <Alert tone="info" title={options.advisingDeadline ? `You can ask for changes until ${formatDateTime(options.advisingDeadline)}.` : 'You can ask for changes now.'}>
        Pick the lecture, tutorial or lab you want moved. Your Advisor or the Coordinator chooses the new slot; your schedule only changes if they approve.
      </Alert>
    )
  }
  const next = {
    NOT_IN_REVIEW: 'You can send a request once your Advisor shares your completed schedule for your review.',
    ADVISING_DEADLINE_PASSED: 'New requests can no longer be sent. Your past requests and their answers stay below.',
    NO_ACTIVE_TERM: 'Requests open when the next term starts.',
  }[options.lockedCode]
  return (
    <Alert tone="locked" title={options.lockedReason ?? "You can't ask for a change right now."}>
      {next}
    </Alert>
  )
}

// A component that meets once a week has nothing to choose; otherwise the student picks the meeting.
const onlyMeeting = (component) => (component?.slots.length === 1 ? component.slots[0].id : null)
const EMPTY_SELECTION = { courseId: null, componentType: null, slotId: null }
// Refusals about the exact meeting (no field of their own on the server).
const MEETING_CODES = ['CURRENT_SLOT_REQUIRED', 'NO_CURRENT_SLOT']

// The form for one request (req 40). The student names the course, the
// component and, when it meets more than once a week, the exact meeting; the
// server records that meeting.
function RequestForm({ options, pendingKeys, selection, onSelectionChange }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [note, setNote] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const { courseId, componentType, slotId } = selection

  const course = options.courses.find((entry) => entry.id === courseId) ?? null
  const component = course?.components.find((entry) => entry.type === componentType) ?? null
  const severalMeetings = (component?.slots.length ?? 0) > 1
  const meeting = component?.slots.find((entry) => entry.id === slotId) ?? null
  const alreadyPending = Boolean(course && component && pendingKeys.has(pendingKey(course.id, component.type)))

  const create = useMutation({
    mutationFn: () => createSlotChangeRequest({ courseId, componentType, currentSlotId: severalMeetings ? slotId : undefined, note: note.trim() }),
    onSuccess: (request) => {
      queryClient.invalidateQueries({ queryKey: MINE_KEY })
      toast.success('Slot-change request sent', {
        description: request.advisor ? `${request.advisor.fullName} has been notified. You'll see the answer below.` : "You'll see the answer below once it is decided.",
      })
      setNote('')
      setSubmitted(false)
      onSelectionChange(EMPTY_SELECTION)
    },
    onError: (error) => {
      if (SLOT_CHANGE_LOCKED_CODES.includes(error.code) || error.code === 'NO_CURRENT_SLOT') queryClient.invalidateQueries({ queryKey: OPTIONS_KEY })
      if (error.code === 'REQUEST_ALREADY_PENDING') queryClient.invalidateQueries({ queryKey: MINE_KEY })
    },
  })

  const meetingRefusal = MEETING_CODES.includes(create.error?.code) && !create.error.fieldErrors?.componentType ? create.error.message : undefined
  const courseError = submitted && !course ? 'Choose the course whose slot you want changed.' : undefined
  const componentError =
    (submitted && course && !component ? 'Choose the lecture, tutorial or lab.' : undefined) ?? create.error?.fieldErrors?.componentType
  const meetingError = (submitted && severalMeetings && !meeting ? `Choose which ${componentName(component.type)} meeting you want moved.` : undefined) ?? meetingRefusal

  let sendReason
  if (!options.canRequest) sendReason = options.lockedReason ?? "You can't ask for a change right now"
  else if (alreadyPending) sendReason = `You already have a pending request for this ${componentName(component.type)}`

  const reset = () => {
    setNote('')
    setSubmitted(false)
    create.reset()
    onSelectionChange(EMPTY_SELECTION)
  }
  const submit = (event) => {
    event.preventDefault()
    setSubmitted(true)
    if (!course || !component || (severalMeetings && !meeting) || sendReason) return
    create.mutate()
  }

  const componentOptions = (course?.components ?? []).map((entry) => ({
    value: entry.type,
    label: entry.slots.length ? SESSION_TYPE_LABELS[entry.type] : `${SESSION_TYPE_LABELS[entry.type]} (no slot assigned)`,
    disabled: !entry.slots.length,
  }))
  const formError = create.error && !create.error.fieldErrors?.componentType && !meetingRefusal ? create.error : null

  return (
    <Card>
      <Card.Header title="Request a change" description="One request per lecture, tutorial or lab. You can't change the slot yourself." />
      <form id="slot-change-form" noValidate onSubmit={submit}>
        <Card.Body className="flex flex-col gap-4">
          {formError ? (
            <Alert tone={SLOT_CHANGE_LOCKED_CODES.includes(formError.code) || formError.code === 'REQUEST_ALREADY_PENDING' ? 'warning' : 'danger'} title="Your request wasn't sent.">
              {formError.message}
            </Alert>
          ) : null}
          <Field label="Course" required error={courseError}>
            {(props) => (
              <Select
                {...props}
                value={courseId ?? ''}
                placeholder="Choose a course"
                disabled={!options.canRequest || create.isPending}
                options={options.courses.map((entry) => ({ value: entry.id, label: `${entry.code} · ${entry.name}` }))}
                onChange={(event) => {
                  const next = options.courses.find((entry) => entry.id === event.target.value)
                  const withSlots = next?.components.filter((entry) => entry.slots.length) ?? []
                  const only = withSlots.length === 1 ? withSlots[0] : null
                  create.reset()
                  // A course with one requestable component has nothing else to choose.
                  onSelectionChange({ courseId: next?.id ?? null, componentType: only?.type ?? null, slotId: onlyMeeting(only) })
                }}
              />
            )}
          </Field>
          <Field label="Lecture, tutorial or lab" required error={componentError}>
            {(props) => (
              <Select
                {...props}
                value={componentType ?? ''}
                placeholder={course ? 'Choose one' : 'Choose a course first'}
                disabled={!course || !options.canRequest || create.isPending}
                options={componentOptions}
                onChange={(event) => {
                  const type = event.target.value || null
                  create.reset()
                  onSelectionChange({ courseId, componentType: type, slotId: onlyMeeting(course.components.find((entry) => entry.type === type)) })
                }}
              />
            )}
          </Field>
          {severalMeetings ? (
            <Field
              label={`Which ${componentName(component.type)} meeting?`}
              required
              error={meetingError}
              help={`Your ${course.code} ${componentName(component.type)} meets ${component.slots.length} times a week. Pick the one you want moved; the others stay as they are.`}
            >
              {(props) => (
                <Select
                  {...props}
                  value={slotId ?? ''}
                  placeholder="Choose a meeting"
                  disabled={!options.canRequest || create.isPending}
                  options={component.slots.map((entry) => ({ value: entry.id, label: meetingText(entry) }))}
                  onChange={(event) => {
                    create.reset()
                    onSelectionChange({ courseId, componentType, slotId: event.target.value || null })
                  }}
                />
              )}
            </Field>
          ) : component ? (
            <div className="flex flex-col gap-1.5 rounded-md bg-surface-sunken px-3 py-2.5">
              <span className="text-small font-medium text-ink-strong">
                Current {componentName(component.type)} of {course.code}
              </span>
              <MeetingList sessions={component.slots} />
            </div>
          ) : null}
          {alreadyPending ? (
            <Alert tone="warning" title={`You already asked to change this ${componentName(component.type)}.`}>
              Wait for the answer, or withdraw that request below to send a new one.
            </Alert>
          ) : null}
          <Field label="Preference note" help="Optional. For example a group or day you would prefer. Staff read it but may choose another slot.">
            {(props) => (
              <Textarea {...props} rows={3} maxLength={SLOT_CHANGE_NOTE_MAX} value={note} disabled={!options.canRequest || create.isPending} onChange={(event) => setNote(event.target.value)} />
            )}
          </Field>
        </Card.Body>
        <Card.Footer>
          <Button disabled={create.isPending || (!courseId && !note)} onClick={reset}>
            Clear
          </Button>
          <Button type="submit" variant="primary" icon="send" loading={create.isPending} disabledReason={sendReason}>
            Send request
          </Button>
        </Card.Footer>
      </form>
    </Card>
  )
}

// What happened to a request, as the staff answered it (req 41).
function ResponseCell({ request }) {
  if (request.status === SLOT_CHANGE_STATUS.PENDING) return <span className="text-ink-muted">Waiting for your Advisor or the Coordinator</span>
  if (request.status === SLOT_CHANGE_STATUS.WITHDRAWN) return <span className="text-ink-muted">You withdrew it{request.withdrawnAt ? ` on ${formatDateTime(request.withdrawnAt)}` : ''}.</span>
  const response = request.response
  if (!response) return <span className="text-ink-muted">No answer recorded</span>
  return (
    <div className="flex flex-col gap-1">
      {request.status === SLOT_CHANGE_STATUS.APPROVED ? (
        <div className="flex flex-col gap-0.5">
          <span className="text-small font-medium text-ink-strong">New slot</span>
          <MeetingList sessions={response.replacementSlots} empty="Not recorded" />
        </div>
      ) : null}
      {response.note ? <p className="text-small text-ink">“{response.note}”</p> : null}
      <span className="text-small text-ink-muted">
        {[response.decidedBy?.fullName, formatDateTime(response.decidedAt, null)].filter(Boolean).join(' · ')}
      </span>
    </div>
  )
}

function Loading() {
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" aria-busy="true" aria-label="Loading your schedule">
      <Skeleton className="h-96 w-full rounded-lg" />
      <Skeleton className="h-96 w-full rounded-lg" />
    </div>
  )
}

// An advising student's slot-change requests: ask for a change to one lecture,
// tutorial or lab of their review-ready schedule (40), see the answers (41) and
// withdraw a Pending request (42).
export default function MyRequestsPage() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const options = useQuery({ queryKey: OPTIONS_KEY, queryFn: getSlotChangeOptions })
  const mine = useQuery({ queryKey: MINE_KEY, queryFn: getMySlotChangeRequests })
  const [selection, setSelection] = useState(EMPTY_SELECTION)
  const [withdrawing, setWithdrawing] = useState(null)

  const requests = mine.data ?? []
  const pendingKeys = new Set(requests.filter((request) => request.status === SLOT_CHANGE_STATUS.PENDING).map((request) => pendingKey(request.course.id, request.componentType)))
  const pendingCount = pendingKeys.size

  const withdraw = useMutation({
    mutationFn: () => withdrawSlotChangeRequest(withdrawing.id),
    onSuccess: (request) => {
      setWithdrawing(null)
      queryClient.invalidateQueries({ queryKey: MINE_KEY })
      toast.success('Request withdrawn', { description: `Your ${request.course.code} ${componentName(request.componentType)} stays as it is.` })
    },
    onError: (error) => {
      if (error.code !== 'NOT_PENDING' && error.status !== 404) return
      setWithdrawing(null)
      withdraw.reset()
      queryClient.invalidateQueries({ queryKey: MINE_KEY })
      toast.error("This request can't be withdrawn any more", { description: `${error.message} The list was refreshed.` })
    },
  })

  const columns = [
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    {
      key: 'course',
      header: 'Course',
      render: (row) => (
        <span className="flex flex-col">
          <span className="font-mono text-ink-strong">{row.course.code}</span>
          <span className="text-small text-ink-muted">{row.course.name}</span>
        </span>
      ),
    },
    { key: 'component', header: 'Component', render: (row) => SESSION_TYPE_LABELS[row.componentType] ?? row.componentType },
    { key: 'current', header: 'Current slot', render: (row) => <MeetingList sessions={row.currentSlots} empty="Not recorded" /> },
    { key: 'note', header: 'Your note', render: (row) => (row.note ? row.note : <span className="text-ink-muted">None</span>) },
    { key: 'response', header: 'Answer', render: (row) => <ResponseCell request={row} /> },
    { key: 'submittedAt', header: 'Sent', mono: true, render: (row) => formatDateTime(row.submittedAt, '—') },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      render: (row) =>
        row.status === SLOT_CHANGE_STATUS.PENDING ? (
          <Button size="sm" variant="danger-quiet" icon="x" onClick={() => setWithdrawing(row)}>
            Withdraw
          </Button>
        ) : null,
    },
  ]

  // Every meeting of the review-ready schedule, with the chosen course or component ringed.
  const allSessions = (options.data?.courses ?? []).flatMap((course) => course.components.flatMap((component) => component.slots))
  const chosenCourse = options.data?.courses.find((course) => course.id === selection.courseId)
  const highlightIds = selection.slotId
    ? [selection.slotId]
    : (chosenCourse?.components ?? [])
        .filter((component) => !selection.componentType || component.type === selection.componentType)
        .flatMap((component) => component.slots.map((slot) => slot.id))

  let top
  if (options.isPending) top = <Loading />
  else if (options.error) {
    top = (
      <Card>
        <ErrorState title="Couldn't check whether you can ask for a change" error={options.error} onRetry={() => options.refetch()} />
      </Card>
    )
  } else {
    top = (
      <>
        <WindowNotice options={options.data} />
        {options.data.courses.length ? (
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
            <RequestForm options={options.data} pendingKeys={pendingKeys} selection={selection} onSelectionChange={setSelection} />
            <section className="flex min-w-0 flex-col gap-2" aria-label="Your schedule">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-section font-semibold text-ink-strong">Your schedule</h2>
                <span className="text-small text-ink-muted">{chosenCourse ? `${chosenCourse.code} is outlined` : 'Choose a course to outline it'}</span>
              </div>
              <div className="overflow-x-auto">
                <WeeklyTimetable className="min-w-200" sessions={allSessions} highlightIds={highlightIds} density="compact" label="Your schedule, ready for your review" />
              </div>
            </section>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Slot-change requests"
        meta={[pendingCount ? `${pendingCount} pending` : null, options.data?.advisingDeadline ? `Advising deadline ${formatDateTime(options.data.advisingDeadline)}` : null]}
        actions={
          <Button to="/schedule" icon="calendar">
            My Schedule
          </Button>
        }
      />
      {top}
      <section className="flex flex-col gap-3" aria-labelledby="my-slot-change-requests">
        <h2 id="my-slot-change-requests" className="text-section font-semibold text-ink-strong">
          Your requests this term
        </h2>
        <Card flush>
          <DataTable
            caption="Your slot-change requests this term, newest first"
            columns={columns}
            rows={requests}
            rowKey={(row) => row.id}
            loading={mine.isPending}
            error={mine.error}
            onRetry={() => mine.refetch()}
            empty={{
              icon: 'inbox',
              title: 'No requests yet',
              description: options.data?.canRequest ? 'Requests you send appear here with their status and the answer.' : 'Requests you send while your schedule is ready for your review appear here.',
            }}
          />
        </Card>
      </section>

      <ConfirmDialog
        open={Boolean(withdrawing)}
        title={withdrawing ? `Withdraw your ${withdrawing.course.code} ${componentName(withdrawing.componentType)} request?` : ''}
        description="Staff will no longer act on it, and your schedule stays as it is. You can send a new request while your schedule is still ready for your review and before the advising deadline."
        confirmLabel="Withdraw request"
        icon="x"
        loading={withdraw.isPending}
        error={withdraw.error?.message}
        onCancel={() => {
          setWithdrawing(null)
          withdraw.reset()
        }}
        onConfirm={() => withdraw.mutate()}
      />
    </>
  )
}
