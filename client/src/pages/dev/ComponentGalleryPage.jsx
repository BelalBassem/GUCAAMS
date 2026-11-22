import { useState } from 'react'
import DataTable, { TABLE_PAGE_SIZE } from '../../components/DataTable.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import DecisionDialog from '../../components/DecisionDialog.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import ExportCsvButton from '../../components/ExportCsvButton.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import { SCHEDULE_DRAFT, SCHEDULE_T7, SCHEDULE_T9 } from '../../mocks/timetable.js'
import { inDateRange } from '../../utils/dateRange.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ADVISING_STATUS, DECISIONS, MAJORS, NORMAL_STATUS, SETTLEMENT_STATUS, SLOT_CHANGE_STATUS, SWAP_REQUEST_STATUS, statusLabel, statusOptions } from '../../utils/statuses.js'
import { SESSION_TYPES } from '../../utils/timetable.js'

// Development only (mocks on): every shared component in one place, with the
// props most pages need. Open /dev/components.

const STUDENTS = [
  { id: '61-10233', name: 'Youssef Adel', major: 'CS', semester: 5, advisor: 'Dr. Mona Khalil', status: ADVISING_STATUS.DRAFT },
  { id: '64-12345', name: 'Salma Farouk', major: 'CS', semester: 5, advisor: 'Dr. Mona Khalil', status: NORMAL_STATUS.SCHEDULE_ASSIGNED },
  { id: '61-08417', name: 'Nour Samir', major: 'CS', semester: 5, advisor: 'Dr. Mona Khalil', status: ADVISING_STATUS.NOT_STARTED },
  { id: '61-09755', name: 'Laila Tamer', major: 'DMET', semester: 7, advisor: 'Dr. Ahmed Fathy', status: ADVISING_STATUS.READY_TO_PROCESS },
  { id: '61-07764', name: 'Malak Ehab', major: 'CS', semester: 7, advisor: 'Dr. Ahmed Fathy', status: ADVISING_STATUS.READY_FOR_STUDENT_REVIEW },
]

const COLUMNS = [
  {
    key: 'name',
    header: 'Student',
    sortable: true,
    render: (row) => (
      <span className="flex items-center gap-2.5">
        <Avatar name={row.name} />
        <span className="font-medium text-ink-strong">{row.name}</span>
      </span>
    ),
  },
  { key: 'id', header: 'ID', mono: true },
  { key: 'major', header: 'Major' },
  { key: 'semester', header: 'Sem', align: 'right', mono: true, sortable: true },
  { key: 'advisor', header: 'Advisor' },
  { key: 'status', header: 'Workflow status', render: (row) => <StatusBadge status={row.status} /> },
]

// Sprint 2 demos: a request list with dates, and a lab group being picked in the builder.
const REQUESTS = [
  { id: 'r1', student: 'Salma Farouk', studentId: '64-12345', course: 'CSEN 501', status: SLOT_CHANGE_STATUS.PENDING, submittedAt: '2026-10-01T14:02:00' },
  { id: 'r2', student: 'Youssef Adel', studentId: '61-10233', course: 'MATH 301', status: SLOT_CHANGE_STATUS.APPROVED, submittedAt: '2026-10-05T09:30:00' },
  { id: 'r3', student: '=HYPERLINK("x")', studentId: '61-08417', course: 'DMET 502', status: SLOT_CHANGE_STATUS.REJECTED, submittedAt: '2026-10-12T16:45:00' },
]
const REQUEST_CSV = [
  { header: 'Student', value: (row) => row.student },
  { header: 'Student ID', value: (row) => row.studentId },
  { header: 'Course', value: (row) => row.course },
  { header: 'Status', value: (row) => statusLabel(row.status) },
  { header: 'Submitted', value: (row) => formatDateTime(row.submittedAt) },
]
const PREVIEW_LAB = { id: 'MON-4-CSEN 301-LAB-P14', day: 'MON', slot: 4, code: 'CSEN 301', name: 'Data Structures and Algorithms', type: SESSION_TYPES.LAB, group: 'P14', room: 'C6.204', remaining: 8 }
const PREVIEW_CLASH = { ...PREVIEW_LAB, id: 'SUN-4-CSEN 301-LAB-P13', day: 'SUN', group: 'P13' }
const CSEN_301 = SCHEDULE_DRAFT.filter((session) => session.code === 'CSEN 301').map((session) => session.id)

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="border-b border-line pb-3 text-title font-semibold text-ink-strong">{title}</h2>
      {children}
    </section>
  )
}

export default function ComponentGalleryPage() {
  const toast = useToast()
  const [tab, setTab] = useState('completed')
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({ major: 'CS' })
  const [sort, setSort] = useState({ key: 'name', direction: 'asc' })
  const [page, setPage] = useState(1)
  const [modal, setModal] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [checked, setChecked] = useState(true)
  const [note, setNote] = useState('Approved. T9 still has seats.')
  const [decision, setDecision] = useState(null)
  const [deciding, setDeciding] = useState(false)
  const [decisionError, setDecisionError] = useState(null)
  const [range, setRange] = useState({ from: '', to: '' })
  const [previewClash, setPreviewClash] = useState(false)
  const datedRequests = REQUESTS.filter((row) => inDateRange(row.submittedAt, range))

  const submitDecision = ({ decision: choice, note: text }) => {
    setDeciding(true)
    setDecisionError(null)
    setTimeout(() => {
      setDeciding(false)
      // A note containing "refuse" shows how a server refusal looks.
      if (text.includes('refuse')) return setDecisionError('The replacement group T9 has no seats left. Pick another group.')
      setDecision(null)
      toast.success(choice === DECISIONS.APPROVE ? 'Slot change approved' : 'Slot change rejected', { description: 'Salma Farouk has been notified.' })
    }, 700)
  }

  const rows = STUDENTS.filter((s) => (!filters.major || s.major === filters.major) && s.name.toLowerCase().includes(search.toLowerCase())).sort((a, b) => {
    const order = String(a[sort.key]).localeCompare(String(b[sort.key]), undefined, { numeric: true })
    return sort.direction === 'asc' ? order : -order
  })

  return (
    <div className="mx-auto flex max-w-[1360px] flex-col gap-12 px-8 py-10">
      <PageHeader
        title="Shared components"
        breadcrumbs={[{ label: 'Development' }, { label: 'Shared components' }]}
        meta={['Graphite & Ember', 'Visible only while mocks are on']}
        actions={
          <>
            <Button variant="ghost" to="/login">
              Back to sign in
            </Button>
            <Button variant="primary" icon="check" onClick={() => toast.success('Schedule saved as draft', { description: 'Youssef Adel · Winter 2026' })}>
              Show a toast
            </Button>
          </>
        }
      />

      <Section title="Buttons">
        <Card>
          <Card.Body className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" icon="check">Save schedule</Button>
              <Button variant="dark">Ready for review</Button>
              <Button icon="download">Download</Button>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger" icon="trash">Delete course</Button>
              <Button variant="danger-quiet">Deactivate</Button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="lg">Large</Button>
              <Button>Medium</Button>
              <Button size="sm">Small</Button>
              <Button iconOnly icon="print" aria-label="Print" />
              <Button variant="primary" loading>Saving</Button>
              <Button variant="primary" disabledReason="The swap deadline passed on Thu 15 Oct 2026">Request swap</Button>
              <Button variant="danger" onClick={() => toast.error("Couldn't publish CSEN 503", { description: 'Two lab groups have no room.' })}>Error toast</Button>
            </div>
          </Card.Body>
        </Card>
      </Section>

      <Section title="Form controls">
        <Card>
          <Card.Body className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
            <Field label="Student ID" required help="Two digits, a dash, five digits.">
              {(props) => <Input {...props} mono placeholder="64-12345" />}
            </Field>
            <Field label="Advisor email">{(props) => <Input {...props} icon="mail" defaultValue="laila.ismail@guc.edu.eg" />}</Field>
            <Field label="Credit hours" required error="Enter a whole number from 1 to 8.">
              {(props) => <Input {...props} mono defaultValue="four" />}
            </Field>
            <Field label="Major" help="Set by the registrar.">{(props) => <Input {...props} readOnly defaultValue="Computer Science" />}</Field>
            <Field label="Course type">{(props) => <Select {...props} options={[{ value: 'CORE', label: 'Core' }, { value: 'ELECTIVE', label: 'Elective' }, { value: 'HUMA', label: 'Huma' }]} />}</Field>
            <Field label="Advising deadline">{(props) => <Input {...props} type="date" defaultValue="2026-10-22" />}</Field>
            <Field label="Avoid classes after">{(props) => <Input {...props} type="time" mono defaultValue="15:45" />}</Field>
            <div className="flex flex-col justify-end gap-3">
              <Checkbox checked={checked} onChange={(event) => setChecked(event.target.checked)}>Preferred day</Checkbox>
              <Checkbox indeterminate readOnly>Select all (3 of 10)</Checkbox>
            </div>
            <Field label="Response note" optional help="The student sees this note." className="md:col-span-2">
              {(props) => <Textarea {...props} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />}
            </Field>
          </Card.Body>
        </Card>
      </Section>

      <Section title="Status badges, alerts, tabs">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Card>
            <Card.Header title="StatusBadge" description="Driven by utils/statuses.js" />
            <Card.Body className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2">
                {Object.values(ADVISING_STATUS).map((status) => (
                  <StatusBadge key={status} status={status} />
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.values(NORMAL_STATUS).map((status) => (
                  <StatusBadge key={status} status={status} />
                ))}
                <Badge tone="outline" dot={false}>Normal</Badge>
                <Badge tone="review" dot={false}>Advising</Badge>
              </div>
              <Tabs
                label="Academic history"
                value={tab}
                onChange={setTab}
                tabs={[
                  { key: 'completed', label: 'Completed', count: 15 },
                  { key: 'current', label: 'Current', count: 6 },
                  { key: 'remaining', label: 'Remaining', count: 24 },
                ]}
              />
            </Card.Body>
          </Card>
          <div className="flex flex-col gap-3">
            <Alert title="Preferences are a request, not a guarantee.">Your advisor sees them when building your schedule.</Alert>
            <Alert tone="success" title="Term saved.">Winter 2026 deadlines were updated.</Alert>
            <Alert tone="warning" title="Advising closes in 19 days.">The deadline is Thu 22 Oct 2026.</Alert>
            <Alert tone="danger" title="Couldn't save the template." action={<Button size="sm">Try again</Button>}>The server didn't respond.</Alert>
            <Alert tone="locked" title="Read-only.">The advising deadline passed on Thu 22 Oct 2026.</Alert>
          </div>
        </div>
      </Section>

      <Section title="FilterBar and DataTable">
        <FilterBar
          search={{ value: search, onChange: setSearch, placeholder: 'Search by name, email or ID' }}
          filters={[
            { key: 'major', label: 'Major', options: MAJORS },
            { key: 'status', label: 'Workflow status', options: statusOptions(ADVISING_STATUS) },
          ]}
          values={filters}
          onChange={(key, value) => setFilters((current) => ({ ...current, [key]: value }))}
          onClear={() => {
            setSearch('')
            setFilters({})
          }}
        />
        <DataTable
          caption="Students"
          columns={COLUMNS}
          rows={rows}
          sort={sort}
          onSortChange={setSort}
          page={page}
          pageSize={TABLE_PAGE_SIZE}
          total={rows.length}
          onPageChange={setPage}
          onRowClick={(row) => toast.info(`Opened ${row.name}`)}
          rowLabel={(row) => `Open ${row.name}`}
          toolbar={
            <>
              <span>
                <strong className="font-medium text-ink-strong">{rows.length} students</strong> match
              </span>
              <span>Click a header to sort, a row to open</span>
            </>
          }
          empty={{ title: 'No students match', description: 'Try a shorter search or remove a filter.' }}
        />
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <DataTable columns={COLUMNS.slice(0, 3)} loading skeletonRows={4} toolbar={<span>Loading</span>} />
          <DataTable columns={COLUMNS.slice(0, 3)} rows={[]} toolbar={<span>Empty</span>} empty={{ title: 'No students match these filters', description: 'Try removing a filter.', action: <Button size="sm" icon="x">Clear all filters</Button> }} />
          <DataTable columns={COLUMNS.slice(0, 3)} error={new Error("The server didn't respond. Your filters are kept.")} errorTitle="Couldn't load students" onRetry={() => toast.info('Retrying')} toolbar={<span>Error</span>} />
        </div>
      </Section>

      <Section title="WeeklyTimetable">
        <h3 className="text-section font-semibold text-ink-strong">Read-only</h3>
        <WeeklyTimetable sessions={SCHEDULE_T7} label="Schedule for group T7" />
        <h3 className="text-section font-semibold text-ink-strong">Compare</h3>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <WeeklyTimetable sessions={SCHEDULE_T7} mode="compare" compareWith={SCHEDULE_T9} density="compact" label="Group T7" />
          <WeeklyTimetable sessions={SCHEDULE_T9} mode="compare" compareWith={SCHEDULE_T7} density="compact" label="Group T9" />
        </div>
        <h3 className="text-section font-semibold text-ink-strong">Edit, with a clash and remaining capacity</h3>
        <WeeklyTimetable
          sessions={SCHEDULE_DRAFT}
          mode="edit"
          daysOff={['TUE']}
          dropTarget={{ day: 'THU', slot: 2, label: 'Drop CSEN 501 Lab here' }}
          onAddSlot={(day, slot) => toast.info(`Add a slot on ${day}, slot ${slot}`)}
          onSessionClick={(session) => toast.info(`${session.code} ${session.group}`)}
        />
        <h3 className="text-section font-semibold text-ink-strong">Print</h3>
        <WeeklyTimetable sessions={SCHEDULE_T7} print />
      </Section>

      <Section title="Sprint 2: statuses, date range, export, decisions, preview">
        <Card>
          <Card.Header title="Request and settlement statuses" />
          <Card.Body className="flex flex-wrap gap-2">
            {[...Object.values(SWAP_REQUEST_STATUS), ...Object.values(SLOT_CHANGE_STATUS), ...Object.values(SETTLEMENT_STATUS)].filter((status, index, all) => all.indexOf(status) === index).map((status) => (
              <StatusBadge key={status} status={status} />
            ))}
          </Card.Body>
        </Card>
        <FilterBar active={Boolean(range.from || range.to)} onClear={() => setRange({ from: '', to: '' })}>
          <DateRangeFilter label="Submitted" value={range} onChange={setRange} />
        </FilterBar>
        <DataTable
          caption="Slot-change requests"
          columns={[
            { key: 'student', header: 'Student' },
            { key: 'studentId', header: 'ID', mono: true },
            { key: 'course', header: 'Course', mono: true },
            { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
            { key: 'submittedAt', header: 'Submitted', render: (row) => formatDateTime(row.submittedAt) },
          ]}
          rows={datedRequests}
          toolbar={
            <>
              <span><strong className="font-medium text-ink-strong">{datedRequests.length} requests</strong> match</span>
              <span className="flex gap-2">
                <ExportCsvButton size="sm" filename="slot-change-requests" noun="request" columns={REQUEST_CSV} rows={datedRequests} />
                <Button size="sm" onClick={() => setDecision(DECISIONS.REJECT)}>Reject</Button>
                <Button size="sm" variant="dark" onClick={() => setDecision(DECISIONS.APPROVE)}>Approve</Button>
              </span>
            </>
          }
          empty={{ title: 'No requests in these dates', description: 'Widen the date range or clear it.' }}
        />
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-section font-semibold text-ink-strong">Builder preview: CSEN 301 highlighted, lab group under the pointer drawn dashed</h3>
          <Button size="sm" onClick={() => setPreviewClash((value) => !value)}>{previewClash ? 'Preview P14 (no clash)' : 'Preview P13 (clashes)'}</Button>
        </div>
        <WeeklyTimetable sessions={SCHEDULE_DRAFT.filter((session) => session.code !== 'MATH 301')} mode="edit" density="compact" previewSessions={[previewClash ? PREVIEW_CLASH : PREVIEW_LAB]} highlightIds={CSEN_301} label="Draft with a preview" />
      </Section>

      <Section title="Empty and error states, dialogs">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Card>
            <EmptyState icon="calendar" title="No schedule yet" description="Your advisor hasn't sent a schedule for Winter 2026." action={<Button size="sm" icon="sliders">Set your preferences</Button>} />
          </Card>
          <Card>
            <ErrorState title="Couldn't load notifications" description="Check your connection and try again." onRetry={() => toast.info('Retrying')} />
          </Card>
          <Card>
            <Card.Header title="Dialogs" />
            <Card.Body className="flex flex-wrap gap-3">
              <Button onClick={() => setModal(true)}>Open a modal</Button>
              <Button variant="danger-quiet" onClick={() => setConfirm(true)}>Open a confirm dialog</Button>
            </Card.Body>
          </Card>
        </div>
      </Section>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Add advisor"
        description="We look up the name before you confirm."
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => setModal(false)}>Add advisor</Button>
          </>
        }
      >
        <Field label="Staff email">{(props) => <Input {...props} icon="mail" defaultValue="laila.ismail@guc.edu.eg" />}</Field>
        <Alert tone="success" title="Dr. Laila Ismail">Media Engineering and Technology</Alert>
      </Modal>

      <ConfirmDialog
        open={confirm}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false)
          toast.success('Course deleted', { action: { label: 'Undo', onClick: () => toast.info('Restored') } })
        }}
        title="Delete DMET 502 Computer Graphics?"
        description="It will be removed from the catalogue. This can't be undone."
        confirmLabel="Delete course"
      />

      <DecisionDialog
        open={Boolean(decision)}
        decision={decision ?? DECISIONS.APPROVE}
        onCancel={() => {
          setDecision(null)
          setDecisionError(null)
        }}
        onSubmit={submitDecision}
        loading={deciding}
        error={decisionError}
        title="Decide on Salma Farouk's slot change"
        description="CSEN 501 Lab · requested Thu 1 Oct 2026, 14:02"
        approve={{ hint: 'She moves to the replacement group', action: 'Approve change to P9' }}
        reject={{ hint: 'She keeps her current group' }}
        noteHelp='The student sees this note. Type "refuse" to see a server refusal.'
      >
        {(choice) => choice === DECISIONS.APPROVE ? <Alert title="Replacement group P9.">Wed 10:00, C7.02, 4 seats left. The schedule stays Ready for Student Review.</Alert> : null}
      </DecisionDialog>
    </div>
  )
}
