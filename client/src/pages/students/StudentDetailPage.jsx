import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import StudentTabPanel from '../../components/StudentTabPanel.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { DEFAULT_STUDENT_TAB, studentTabsFor } from '../../routes/studentTabs.js'
import { getAdvisingStudents, getStudent } from '../../services/studentService.js'
import { ROLES, STUDENT_TYPE_LABELS } from '../../utils/roles.js'

// Staff detail hub for requirements 9 and 53. Coordinators and administrators
// read the one student (GET /users/students/:id). Advisors may not call that;
// for them the student is found in the advising-student list their own page
// reads (same query, so opening a row needs no second request). The student is
// passed to every tab; its shape is in studentService.js.
// Never use a list's navigation state as authoritative student/permission data.
export default function StudentDetailPage() {
  const { studentId, tab } = useParams()
  const { user } = useAuth()
  const advisor = user?.role === ROLES.ADVISOR
  const listQuery = useQuery({ queryKey: ['advising-students'], queryFn: getAdvisingStudents, enabled: advisor })
  const oneQuery = useQuery({ queryKey: ['student', studentId], queryFn: () => getStudent(studentId), enabled: !advisor, retry: false })
  const query = advisor ? listQuery : oneQuery
  const missing = !advisor && oneQuery.error?.status === 404
  const student = (advisor ? listQuery.data?.find((item) => item.id === studentId) : oneQuery.data) ?? null
  const loading = query.isPending
  const error = missing ? null : query.error
  const onRetry = query.refetch
  const notFound = missing || (query.isSuccess && !student)
  const location = useLocation()
  const [params] = useSearchParams()
  const defaultList = advisor ? '/advising-students' : '/students'
  const candidate = params.get('from') ?? location.state?.from
  // Only return to one of our lists; preserve its search/filter/page query.
  const origin = typeof candidate === 'string' && /^\/(students|advising-students)(\?[^#]*)?$/.test(candidate) ? candidate : defaultList
  const back = { label: origin.split('?')[0] === '/advising-students' ? 'Advising Students' : 'Students', to: origin }
  const ready = Boolean(student && String(student.id) === studentId && !loading && !error && !notFound)
  const allowedTabs = ready ? studentTabsFor(user?.role, student.studentType, encodeURIComponent(studentId)) : []
  const selectedTab = tab ?? DEFAULT_STUDENT_TAB
  const selected = allowedTabs.find((item) => item.key === selectedTab)
  // Carry the source list in tab URLs, since the shared linked Tabs component
  // does not carry navigation state and refresh should retain the Back target.
  const returnQuery = new URLSearchParams({ from: origin }).toString()
  const tabs = allowedTabs.map((item) => ({ ...item, to: `${item.to}?${returnQuery}` }))

  if (ready && !selected && allowedTabs.length) {
    const fallback = allowedTabs.find((item) => item.key === DEFAULT_STUDENT_TAB) ?? allowedTabs[0]
    return <Navigate to={`${fallback.to}?${returnQuery}`} replace />
  }
  if (ready && !tab && selected) {
    return <Navigate to={`${selected.to}?${returnQuery}`} replace />
  }

  return (
    <>
      <PageHeader
        title={ready ? student.fullName : 'Student details'}
        back={back}
        leading={ready ? <Avatar name={student.fullName} size="lg" /> : undefined}
        badge={ready && student.workflowStatus ? <StatusBadge status={student.workflowStatus} /> : undefined}
        meta={ready ? [
          <span key="id" className="font-mono">{student.studentId}</span>,
          student.email,
          STUDENT_TYPE_LABELS[student.studentType],
          student.major,
          student.currentSemester ? `Semester ${student.currentSemester}` : null,
        ] : []}
      />
      {loading ? (
        <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading student details">
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      ) : error ? (
        <Card><ErrorState title="Couldn't load student details" error={error} onRetry={onRetry} /></Card>
      ) : notFound ? (
        <Card><EmptyState icon="search" title="Student not found" description="This student record is unavailable. Return to the list and choose another student." action={<Button to={origin} icon="arrow-left">Back to {back.label}</Button>} /></Card>
      ) : !ready ? (
        <Card><EmptyState icon="user" title="Student details are not available yet" description="Return to the student list while this record is unavailable." action={<Button to={origin} icon="arrow-left">Back to {back.label}</Button>} /></Card>
      ) : !selected ? (
        <Card><EmptyState icon="lock" title="Student details are unavailable for this account" description="Return to the list to continue." action={<Button to={origin}>Back to {back.label}</Button>} /></Card>
      ) : (
        <>
          <Tabs tabs={tabs} label="Student information" />
          <section aria-label={`${selected.label} for ${student.fullName}`}>
            <StudentTabPanel tab={selectedTab} student={student} />
          </section>
        </>
      )}
    </>
  )
}
