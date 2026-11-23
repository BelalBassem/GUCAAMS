import ElectiveProgress from '../../components/ElectiveProgress.jsx'
import { useQuery } from '@tanstack/react-query'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getMandatoryCourses } from '../../services/academicHistoryService.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'

const COLUMNS = [
  { key: 'code', header: 'Course code', mono: true, width: '160px', copy: 'course code' },
  { key: 'name', header: 'Course name' },
]

const FAILED_COLUMNS = [...COLUMNS, { key: 'grade', header: 'Latest grade', mono: true, width: '120px' }]

// Mandatory Courses tab of the student detail hub (req 61): the failed and
// unattended courses the server names as mandatory-course candidates, never
// inferred from grades here. Term exemptions belong in Schedule Builder.
//
// student: { id, fullName, studentType }
export default function MandatoryCoursesTab({ student }) {
  const { user } = useAuth()
  const permitted = user?.role === ROLES.ADVISOR || user?.role === ROLES.COORDINATOR
  const advising = student?.studentType === STUDENT_TYPES.ADVISING
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['mandatory-courses', student?.id],
    queryFn: () => getMandatoryCourses(student.id),
    enabled: Boolean(permitted && advising),
  })

  if (!permitted) {
    return <Card><EmptyState icon="lock" title="Mandatory courses are not available for your role" description="Only Advisors and Coordinators can view mandatory-course candidates." /></Card>
  }

  if (!student) {
    return <Card><EmptyState title="Student information is not available" description="Return to the student list and open a student to view their mandatory courses." /></Card>
  }

  if (!advising) {
    return <Card><EmptyState title="Mandatory courses apply to advising students" description="Choose another tab to view this student's information." /></Card>
  }

  const sections = [
    { key: 'failed', title: 'Failed courses', rows: data?.failedCourses, columns: FAILED_COLUMNS, description: 'Courses with a failing latest result, including attendance-related drops.', empty: 'No failed courses', emptyDescription: 'No failed courses were returned as mandatory-course candidates.' },
    { key: 'unattended', title: 'Unattended courses', rows: data?.unattendedCourses, columns: COLUMNS, description: 'Required courses the student has never taken.', empty: 'No unattended courses', emptyDescription: 'No unattended courses were returned as mandatory-course candidates.' },
  ]

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-section font-semibold text-ink-strong">Mandatory courses</h2>
          <p className="text-small text-ink-muted">Failed or never-taken courses from earlier curriculum semesters. Courses in the assigned current schedule are excluded.</p>
          <p className="mt-1 text-small text-ink-muted">A pending registration without an assigned schedule does not remove a failed or never-taken course from this list.</p>
          <p className="mt-1 text-small text-ink-muted">The full backlog is shown. A course can only be registered when it is available in the appropriate season.</p>
        </div>
        <Badge tone="outline" dot={false}>Academic obligations</Badge>
      </div>
      <ElectiveProgress progress={data?.electiveProgress} />
      <Alert tone="info" title="Term-specific scheduling exceptions">
        These courses remain mandatory until completed. The assigned Advisor can request an exemption in Schedule Builder. Coordinator approval excludes the course from scheduling for that term only. It remains mandatory in later terms.
      </Alert>
      {isPending || error ? (
        <DataTable columns={COLUMNS} loading={isPending} error={error} onRetry={refetch} errorTitle="Couldn't load mandatory courses" caption="Mandatory-course candidates" />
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
