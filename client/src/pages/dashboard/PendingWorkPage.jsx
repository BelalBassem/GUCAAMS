import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { appLinkFor } from '../../routes/routeConfig.js'
import { getPendingWork } from '../../services/dashboardService.js'
import { formatDateTime, formatRelative, plural } from '../../utils/formatters.js'
import { STUDENT_TYPE_LABELS } from '../../utils/roles.js'
import { PENDING_ACTION_BY, pendingRequestTypeLabel, statusLabel } from '../../utils/statuses.js'

// Pending-work dashboard (Loay; req 122). Coordinator only; meant as the Coordinator's
// landing page. Requests awaiting action and student workflow states, grouped by
// request type, student type or Advisor (the grouping lives in the URL). Every status is
// calculated by the server and only shown here. Each item links to the page where it is
// resolved, when that page is open to the Coordinator.
// Contract: services/dashboardService.js getPendingWork (agreed with Belal).

const BREADCRUMBS = [{ label: 'Students', to: '/students' }, { label: 'Pending work' }]
const GROUP_PARAM = 'groupBy'
const BY_REQUEST_TYPE = 'requestType'
const BY_STUDENT_TYPE = 'studentType'
const BY_ADVISOR = 'advisor'
const GROUPINGS = [
  { key: BY_REQUEST_TYPE, label: 'By request type' },
  { key: BY_STUDENT_TYPE, label: 'By student type' },
  { key: BY_ADVISOR, label: 'By Advisor' },
]
const NONE = '~none'
const COORDINATOR_ACTION = ['COORDINATOR', 'ADVISOR_OR_COORDINATOR']
const UNLINKED_REASONS = {
  STUDENT_NOT_FOUND: 'The student account no longer exists.',
  NOT_A_STUDENT_ACCOUNT: 'The account is not a student account.',
}

const studentTypeGroup = (type) => (type ? `${STUDENT_TYPE_LABELS[type] ?? type} students` : 'Student type unknown')

// Rows in labelled groups, sorted by label, with the "none" group last.
function groupRows(rows, keyOf, labelOf) {
  const groups = new Map()
  for (const row of rows) {
    const key = keyOf(row) ?? NONE
    if (!groups.has(key)) groups.set(key, { key, label: labelOf(row, key), rows: [] })
    groups.get(key).rows.push(row)
  }
  return [...groups.values()].sort((a, b) => (a.key === NONE) - (b.key === NONE) || a.label.localeCompare(b.label))
}

function groupItems(items, grouping) {
  if (grouping === BY_STUDENT_TYPE) return groupRows(items, (item) => item.student?.studentType, (item) => studentTypeGroup(item.student?.studentType))
  if (grouping === BY_ADVISOR) return groupRows(items, (item) => item.advisor?.id, (item) => item.advisor?.fullName ?? 'No assigned Advisor')
  return groupRows(items, (item) => item.type, (item) => pendingRequestTypeLabel(item.type))
}

// Students have blocking steps rather than request types; a student blocked by several
// steps is listed under the first one.
function groupStudents(students, grouping) {
  if (grouping === BY_STUDENT_TYPE) return groupRows(students, (student) => student.studentType, (student) => studentTypeGroup(student.studentType))
  if (grouping === BY_ADVISOR) return groupRows(students, (student) => student.advisor?.id, (student) => student.advisor?.fullName ?? 'No assigned Advisor')
  return groupRows(students, (student) => student.blockingSteps[0], (student) => student.blockingSteps.length ? `Blocked by: ${statusLabel(student.blockingSteps[0])}` : 'No blocking step')
}

function Stat({ icon, label, value, help }) {
  return (
    <Card>
      <Card.Body className="flex flex-col gap-1.5">
        <span className="flex items-center gap-2 text-small text-ink-muted">
          <Icon name={icon} size={14} />
          {label}
        </span>
        <span className="font-mono text-title font-semibold text-ink-strong">{value}</span>
        <span className="text-caption text-ink-muted">{help}</span>
      </Card.Body>
    </Card>
  )
}

function OpenLink({ to, label }) {
  if (!to) return <span className="text-caption text-ink-muted">No page to open yet</span>
  return (
    <Button size="sm" variant="ghost" iconRight="chevron-right" to={to}>
      {label}
    </Button>
  )
}

function itemColumns(role) {
  return [
    {
      key: 'request',
      header: 'Request',
      render: (item) => (
        <span className="flex flex-col py-2">
          <span className="text-ink-strong">{pendingRequestTypeLabel(item.type)}</span>
          {item.summary ? <span className="text-caption text-ink-muted">{item.summary}</span> : null}
        </span>
      ),
    },
    {
      key: 'student',
      header: 'Student',
      render: (item) => (
        <span className="flex flex-col py-2">
          <span className="text-ink-strong">{item.student?.fullName ?? 'Unavailable student'}</span>
          <span className="font-mono text-caption text-ink-muted">
            {[item.student?.studentId, item.student?.studentType ? STUDENT_TYPE_LABELS[item.student.studentType] : null].filter(Boolean).join(' · ')}
          </span>
        </span>
      ),
    },
    { key: 'advisor', header: 'Advisor', render: (item) => item.advisor?.fullName ?? <span className="text-ink-muted">None</span> },
    { key: 'actionBy', header: 'Awaiting', width: '170px', render: (item) => PENDING_ACTION_BY[item.actionBy] ?? item.actionBy ?? 'Unknown' },
    {
      key: 'status',
      header: 'Status',
      width: '200px',
      render: (item) => (
        <span className="flex flex-col items-start gap-1 py-2">
          {item.status ? <StatusBadge status={item.status} /> : null}
          {item.settlementStatus ? <StatusBadge status={item.settlementStatus} /> : null}
        </span>
      ),
    },
    { key: 'submittedAt', header: 'Submitted', width: '180px', render: (item) => formatDateTime(item.submittedAt, 'Not recorded') },
    {
      key: 'open',
      header: <span className="sr-only">Open</span>,
      align: 'right',
      width: '150px',
      render: (item) => <OpenLink to={appLinkFor(item.link, role)} label="Resolve" />,
    },
  ]
}

function studentColumns(role) {
  return [
    {
      key: 'student',
      header: 'Student',
      render: (student) => (
        <span className="flex flex-col py-2">
          <span className="text-ink-strong">{student.fullName}</span>
          <span className="font-mono text-caption text-ink-muted">{student.studentId ?? 'No student ID'}</span>
        </span>
      ),
    },
    { key: 'type', header: 'Type', width: '110px', render: (student) => STUDENT_TYPE_LABELS[student.studentType] ?? student.studentType ?? 'Unknown' },
    { key: 'advisor', header: 'Advisor', render: (student) => student.advisor?.fullName ?? <span className="text-ink-muted">None</span> },
    {
      key: 'workflow',
      header: 'Workflow status',
      render: (student) => (
        <span className="flex flex-wrap gap-1 py-2">
          {student.workflowStatuses.length ? student.workflowStatuses.map((status) => <StatusBadge key={status} status={status} />) : <span className="text-ink-muted">None</span>}
        </span>
      ),
    },
    {
      key: 'blocking',
      header: 'Blocking step',
      render: (student) => (
        <span className="flex flex-wrap gap-1 py-2">
          {student.blockingSteps.map((step) => (
            <StatusBadge key={step} status={step} />
          ))}
        </span>
      ),
    },
    { key: 'updatedAt', header: 'Last update', width: '170px', render: (student) => formatDateTime(student.updatedAt, 'Not recorded') },
    {
      key: 'open',
      header: <span className="sr-only">Open</span>,
      align: 'right',
      width: '150px',
      render: (student) => <OpenLink to={appLinkFor(`/students/${student.id}/overview`, role)} label="Open student" />,
    },
  ]
}

const UNLINKED_COLUMNS = [
  { key: 'request', header: 'Request', render: (item) => [pendingRequestTypeLabel(item.type), item.summary].filter(Boolean).join(' · ') },
  { key: 'account', header: 'Account', mono: true, render: (item) => item.studentAccountId ?? 'Not recorded' },
  { key: 'reason', header: 'Why it has no student', render: (item) => UNLINKED_REASONS[item.unlinkedReason] ?? item.unlinkedReason ?? 'Unknown' },
  { key: 'submittedAt', header: 'Submitted', width: '180px', render: (item) => formatDateTime(item.submittedAt, 'Not recorded') },
]

function LoadingView() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading pending work">
      <div className="grid gap-5 md:grid-cols-3">
        {[0, 1, 2].map((key) => (
          <Card key={key}>
            <Card.Body className="flex flex-col gap-2.5">
              <Skeleton className="h-2.5 w-28" />
              <Skeleton className="h-6 w-16" />
            </Card.Body>
          </Card>
        ))}
      </div>
      <DataTable loading columns={itemColumns(null)} rows={[]} skeletonRows={4} />
    </div>
  )
}

export default function PendingWorkPage() {
  const { user } = useAuth()
  const role = user?.role
  const [params, setParams] = useSearchParams()
  const requested = params.get(GROUP_PARAM)
  const grouping = GROUPINGS.some((option) => option.key === requested) ? requested : BY_REQUEST_TYPE
  const query = useQuery({ queryKey: ['dashboard', 'pending-work'], queryFn: getPendingWork })

  const data = query.data
  const items = data?.items ?? []
  const blocked = (data?.students ?? []).filter((student) => student.blockingSteps.length > 0)
  const students = data?.students ?? []
  const unlinked = data?.unlinkedItems ?? []
  const forCoordinator = items.filter((item) => COORDINATOR_ACTION.includes(item.actionBy)).length

  let body
  if (query.isPending) {
    body = <LoadingView />
  } else if (query.isError) {
    body = (
      <Card>
        <ErrorState title="Couldn't load pending work" error={query.error} onRetry={() => query.refetch()} />
      </Card>
    )
  } else {
    const itemCols = itemColumns(role)
    const studentCols = studentColumns(role)
    body = (
      <div className="flex flex-col gap-6">
        <div className="grid gap-5 md:grid-cols-3">
          <Stat icon="inbox" label="Requests awaiting action" value={items.length.toLocaleString('en-US')} help="Every open request, oldest first." />
          <Stat icon="user-check" label="Awaiting a Coordinator" value={forCoordinator.toLocaleString('en-US')} help="Requests you or an Advisor can decide." />
          <Stat icon="lock" label="Students with a blocking step" value={blocked.length.toLocaleString('en-US')} help="Their schedule can't move on until this is resolved." />
        </div>

        <Tabs
          label="Group pending work"
          tabs={GROUPINGS}
          value={grouping}
          onChange={(key) => setParams(key === BY_REQUEST_TYPE ? {} : { [GROUP_PARAM]: key }, { replace: true })}
        />

        <section className="flex flex-col gap-3" aria-labelledby="pending-requests">
          <h2 id="pending-requests" className="text-section font-semibold text-ink-strong">
            Requests awaiting action
          </h2>
          {items.length ? (
            groupItems(items, grouping).map((group) => (
              <DataTable
                key={group.key}
                caption={`${group.label}: requests awaiting action`}
                toolbar={
                  <>
                    <span className="text-section font-semibold text-ink-strong">{group.label}</span>
                    <span>{plural(group.rows.length, 'request')}</span>
                  </>
                }
                columns={itemCols}
                rows={group.rows}
                rowKey={(item) => `${item.type}-${item.id}`}
              />
            ))
          ) : (
            <Alert tone="success" title="No requests are waiting.">
              Every slot-change, removal, extra-hours, graduation and swap request has been dealt with.
            </Alert>
          )}
        </section>

        <section className="flex flex-col gap-3" aria-labelledby="blocked-students">
          <h2 id="blocked-students" className="text-section font-semibold text-ink-strong">
            All students and workflow statuses
          </h2>
          {students.length ? (
            groupStudents(students, grouping).map((group) => (
              <DataTable
                key={group.key}
                caption={`${group.label}: student workflows`}
                toolbar={
                  <>
                    <span className="text-section font-semibold text-ink-strong">{group.label}</span>
                    <span>{plural(group.rows.length, 'student')}</span>
                  </>
                }
                columns={studentCols}
                rows={group.rows}
                rowKey={(student) => student.id}
              />
            ))
          ) : (
            <Alert tone="info" title="No students to show.">
              Student workflow statuses will appear here when student accounts are available.
            </Alert>
          )}
        </section>

        {unlinked.length ? (
          <section className="flex flex-col gap-3" aria-labelledby="unlinked-requests">
            <h2 id="unlinked-requests" className="text-section font-semibold text-ink-strong">
              Requests without a student
            </h2>
            <Alert tone="warning">
              {plural(unlinked.length, 'pending request')} can&apos;t be grouped because the account it belongs to is missing or isn&apos;t a student. Ask an Administrator to
              check these accounts.
            </Alert>
            <DataTable caption="Pending requests without a student" columns={UNLINKED_COLUMNS} rows={unlinked} rowKey={(item) => `${item.type}-${item.id}`} />
          </section>
        ) : null}
      </div>
    )
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Pending work"
        meta={[
          data?.academicTerm?.name,
          data?.generatedAt ? `Updated ${formatRelative(data.generatedAt)}` : null,
          'Statuses are calculated by the system and are read-only',
        ]}
        actions={
          query.isSuccess ? (
            <Button icon="refresh" onClick={() => query.refetch()} loading={query.isFetching}>
              Refresh
            </Button>
          ) : null
        }
      />
      {body}
    </>
  )
}
