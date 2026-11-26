import ElectiveProgress from '../../components/ElectiveProgress.jsx'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getAcademicHistory } from '../../services/academicHistoryService.js'
import { formatGpa, majorCode, plural } from '../../utils/formatters.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'
import { SEASONS } from '../../utils/statuses.js'

const BASE_COLUMNS = [
  { key: 'code', header: 'Course code', mono: true, copy: 'course code' },
  { key: 'name', header: 'Course name' },
]
const TERM_COLUMN = { key: 'term', header: 'Term', render: (course) => course.term ?? '—' }
const COLUMNS = {
  completed: [...BASE_COLUMNS, TERM_COLUMN, { key: 'grade', header: 'Final grade', mono: true, render: (course) => course.grade ?? '—' },
    { key: 'assessmentHistory', header: 'Assessment results', render: (course) => course.assessmentHistory?.length ? <ul className="space-y-1 text-small">{course.assessmentHistory.map((assessment) => <li key={assessment.attemptNumber}>
      {['Original', 'First makeup', 'Second makeup'][assessment.attemptNumber] ?? 'Assessment'} · {assessment.term?.name ?? 'Term unavailable'}: <span className="font-mono">{assessment.grade}</span>
    </li>)}</ul> : '—' }],
  current: [...BASE_COLUMNS, TERM_COLUMN],
  remaining: [
    ...BASE_COLUMNS,
    { key: 'creditHours', header: 'Credit hours', align: 'right', mono: true, render: (course) => course.creditHours ?? '—' },
    // The codes are missing when the server sent course ids only; the number of prerequisites is still known.
    { key: 'prerequisites', header: 'Prerequisites', render: (course) => Array.isArray(course.prerequisites) ? (course.prerequisites.length ? <span className="font-mono">{course.prerequisites.join(', ')}</span> : 'None') : course.prerequisiteCount ? plural(course.prerequisiteCount, 'course') : '—' },
    { key: 'offeringSeasons', header: 'Offering season', render: (course) => Array.isArray(course.offeringSeasons) ? (course.offeringSeasons.length ? course.offeringSeasons.map((season) => SEASONS.find((option) => option.value === season)?.label ?? season).join(', ') : 'Not offered') : '—' },
  ],
}
const SECTIONS = [
  { key: 'completed', label: 'Completed', empty: 'No completed courses', description: 'Completed courses and their grades will appear here.' },
  { key: 'current', label: 'Current', empty: 'No current courses', description: 'The student has no current courses in their academic record.' },
  { key: 'remaining', label: 'Remaining', empty: 'No remaining courses', description: 'No remaining courses were returned in the academic record.' },
]

// Req 54, shared between the student's page and the staff detail-hub tab. The
// hub passes the student; on /academic-history the student is the signed-in
// user. The history's shape is in academicHistoryService.js.
export default function AcademicHistoryPage({ student }) {
  const { user } = useAuth()
  const [active, setActive] = useState('completed')
  const embedded = Boolean(student)
  const self = user?.role === ROLES.ADVISING_STUDENT
  const staff = user?.role === ROLES.ADVISOR || user?.role === ROLES.COORDINATOR
  const subject = student ?? (self ? user : null)
  const permitted = subject?.studentType === STUDENT_TYPES.ADVISING && (self ? subject.id === user.id : staff && embedded)
  const query = useQuery({ queryKey: ['academic-history', subject?.id], queryFn: () => getAcademicHistory(subject.id), enabled: Boolean(permitted) })
  const history = query.data ?? null
  const loading = permitted && query.isPending
  const error = query.error
  const onRetry = query.refetch
  // Never render records identified as belonging to a different student.
  const mismatched = history != null && history.studentId !== subject?.id
  const section = SECTIONS.find((item) => item.key === active)
  const ready = permitted && !mismatched && !loading && !error && history != null && SECTIONS.every((item) => Array.isArray(history[item.key]))
  const header = !embedded ? <PageHeader title="Academic History" back={{ label: 'Back to My Schedule', to: '/schedule' }} breadcrumbs={[{ label: 'Academics' }, { label: 'Academic History' }]} /> : null

  if (!permitted || mismatched) {
    return <>{header}<Card><EmptyState icon="lock" title="Academic history is not available" description={self ? 'You can only view your own academic history.' : 'Advisors and Coordinators can view academic history from an advising student’s detail page.'} /></Card></>
  }

  return (
    <>
      {header}
      <div className="flex flex-col gap-5">
        <Card>
          <Card.Header title="Academic summary" description={`Academic record for ${subject.fullName}.`} />
          <Card.Body>
            {loading ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5" aria-busy="true" aria-label="Loading academic summary">{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}</div> : (
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Detail label="Advisor">{ready ? (history.advisor?.fullName ?? 'Not assigned') : '—'}{ready && history.advisor?.email ? <p className="break-words text-caption text-ink-muted">{history.advisor.email}</p> : null}</Detail>
                <Detail label="Major">{subject.major ? majorCode(subject.major) : '—'}</Detail>
                <Detail label="GPA" mono={ready && history.gpa != null}>{ready ? (history.gpa == null ? 'Not available yet' : formatGpa(history.gpa)) : '—'}</Detail>
                <Detail label="Completed credit hours" mono>{ready ? (history.completedHours ?? '—') : '—'}</Detail>
                <Detail label="Current semester" mono>{ready ? (history.currentSemester ?? '—') : '—'}</Detail>
              </dl>
            )}
          </Card.Body>
        </Card>
        {ready && history.currentSemester >= 9 ? <ElectiveProgress progress={history.electiveProgress} /> : null}
        <Tabs label="Academic course sections" value={active} onChange={setActive} tabs={SECTIONS.map((item) => ({ key: item.key, label: item.label, count: ready ? history[item.key].length : undefined }))} />
        <div role="tabpanel" className="vt-tab-panel" aria-label={`${section.label} courses`}>
          <DataTable
            columns={COLUMNS[active]}
            rows={ready ? history[active] : []}
            rowKey={(course) => `${course.code} ${course.term ?? ''}`}
            loading={loading}
            error={error}
            onRetry={onRetry}
            errorTitle="Couldn't load academic history"
            caption={`${section.label} courses`}
            empty={ready ? { title: section.empty, description: section.description } : { title: 'Academic records are not available yet', description: 'The summary and course lists will appear once academic records are connected.' }}
          />
        </div>
      </div>
    </>
  )
}
