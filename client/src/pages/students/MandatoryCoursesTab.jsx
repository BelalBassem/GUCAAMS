import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'

const COLUMNS = [
  { key: 'code', header: 'Course code', mono: true },
  { key: 'name', header: 'Course name' },
  { key: 'creditHours', header: 'Credit hours', mono: true, align: 'right', render: (course) => course.creditHours ?? '—' },
]

const FAILED_COLUMNS = [
  ...COLUMNS,
  { key: 'grade', header: 'Last grade', mono: true, render: (course) => course.grade ?? '—' },
]

// Provisional presentation props for req 61; API integration is deferred.
// Each course: { id, code, name, creditHours }; failed courses may include grade.
// null means not connected; [] means loaded with no candidates. The hub may
// provide these lists on student.mandatoryCourses, or integration may pass props.
// These are candidates supplied by the backend, never inferred from grades here.
export default function MandatoryCoursesTab({
  student,
  failedCourses = student?.mandatoryCourses?.failedCourses ?? null,
  unattendedCourses = student?.mandatoryCourses?.unattendedCourses ?? null,
  loading = false,
  error = null,
  onRetry,
}) {
  const { user } = useAuth()
  const permitted = user?.role === ROLES.ADVISOR || user?.role === ROLES.COORDINATOR

  if (!permitted) {
    return <Card><EmptyState icon="lock" title="Mandatory courses are not available for your role" description="Only Advisors and Coordinators can view mandatory-course candidates." /></Card>
  }

  if (!student) {
    return <Card><EmptyState title="Student information is not available" description="Return to the student list and open a student to view their mandatory courses." /></Card>
  }

  if (student.studentType !== STUDENT_TYPES.ADVISING) {
    return <Card><EmptyState title="Mandatory courses apply to advising students" description="Choose another tab to view this student's information." /></Card>
  }

  const ready = !loading && !error && Array.isArray(failedCourses) && Array.isArray(unattendedCourses)
  const sections = [
    { key: 'failed', title: 'Failed courses', rows: failedCourses, columns: FAILED_COLUMNS, description: 'Courses the student has failed.', empty: 'No failed courses', emptyDescription: 'No failed courses were returned as mandatory-course candidates.' },
    { key: 'unattended', title: 'Unattended courses', rows: unattendedCourses, columns: COLUMNS, description: 'Required courses the student has not attended.', empty: 'No unattended courses', emptyDescription: 'No unattended courses were returned as mandatory-course candidates.' },
  ]

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-section font-semibold text-ink-strong">Mandatory courses</h2>
          <p className="text-small text-ink-muted">Failed and unattended course candidates for {student.fullName}.</p>
        </div>
        <Badge tone="outline" dot={false}>Read-only</Badge>
      </div>
      <Alert tone="locked" title="Read-only in Sprint 1.">
        Mandatory-course candidates can be reviewed here. Removal requests are not available in this sprint.
      </Alert>
      {loading || error ? (
        <DataTable columns={COLUMNS} loading={loading} error={error} onRetry={onRetry} errorTitle="Couldn't load mandatory courses" caption="Mandatory-course candidates" />
      ) : !ready ? (
        <Card><EmptyState title="Mandatory-course data is not available yet" description="Failed and unattended courses will appear here once student records are connected." /></Card>
      ) : (
        sections.map((section) => (
          <section key={section.key} aria-labelledby={`${section.key}-courses-title`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id={`${section.key}-courses-title`} className="text-section font-semibold text-ink-strong">{section.title}</h3>
                <p className="text-small text-ink-muted">{section.description}</p>
              </div>
              <span className="text-small text-ink-muted">{section.rows.length} {section.rows.length === 1 ? 'course' : 'courses'}</span>
            </div>
            <DataTable
              columns={section.columns}
              rows={section.rows}
              rowKey={(course) => course.id ?? course.code}
              caption={section.title}
              empty={{ title: section.empty, description: section.emptyDescription }}
            />
          </section>
        ))
      )}
    </div>
  )
}
