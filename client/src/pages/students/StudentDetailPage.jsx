import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import CopyText from '../../components/CopyText.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import WorkflowBadges from '../../components/WorkflowBadges.jsx'
import StudentTabPanel from '../../components/StudentTabPanel.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { DEFAULT_STUDENT_TAB, studentTabsFor } from '../../routes/studentTabs.js'
import { getAdvisingStudent, getStudent } from '../../services/studentService.js'
import { ROLES, STUDENT_TYPE_LABELS } from '../../utils/roles.js'

// Staff detail hub for requirements 9 and 53. Coordinators and administrators
// read the student from GET /users/students/:id, which refuses advisors;
// advisors read GET /advising-students/:id. The student is passed to every
// tab; its shape is in studentService.js.
// Never use a list's navigation state as authoritative student/permission data.
export default function StudentDetailPage() {
  const { studentId, tab } = useParams()
  const { user } = useAuth()
  const advisor = user?.role === ROLES.ADVISOR
  const query = useQuery({ queryKey: ['student', studentId, advisor], queryFn: () => (advisor ? getAdvisingStudent(studentId) : getStudent(studentId)), retry: false })
  const student = query.data ?? null
  const loading = query.isPending
  // 400 is an id the server can't read: the same dead end as a missing student.
  const notFound = query.error?.status === 404 || query.error?.status === 400
  const error = notFound ? null : query.error
  const onRetry = query.refetch
  const location = useLocation()
  const [params] = useSearchParams()
  const defaultList = advisor ? '/advising-students' : '/students'
  const candidate = params.get('from') ?? location.state?.from
  // Only return to one of our lists; preserve its search/filter/page query.
  const origin = typeof candidate === 'string' && /^\/(students|advising-students|(?:mandatory-removal-requests|extra-hours-requests)(?:\/[a-f\d]{24})?)(\?[^#]*)?$/.test(candidate) ? candidate : defaultList
  const back = { label: origin.startsWith('/extra-hours-requests') ? 'Extra-hours requests' : origin.startsWith('/mandatory-removal-requests') ? 'Term exemption requests' : origin.split('?')[0] === '/advising-students' ? 'Advising Students' : 'Students', to: origin }
  const ready = Boolean(student && String(student.id) === studentId && !loading && !error && !notFound)
  // The list passes the name ahead, so the header shows it (and the row's name
  // morphs into it) while the record loads.
  const preview = loading ? location.state?.preview?.fullName : null
  const allowedTabs = ready ? studentTabsFor(user?.role, student.studentType, encodeURIComponent(studentId)) : []
  const selectedTab = tab ?? DEFAULT_STUDENT_TAB
  const selected = allowedTabs.find((item) => item.key === selectedTab)
  // Carry the source list in tab URLs, since the shared linked Tabs component
  // does not carry navigation state and refresh should retain the Back target.
  const returnParams = new URLSearchParams({ from: origin })
  if (params.get('draftId')) returnParams.set('draftId', params.get('draftId'))
  const returnQuery = returnParams.toString()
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
        title={ready ? student.fullName : preview ?? 'Student details'}
        back={back}
        leading={ready || preview ? <Avatar name={ready ? student.fullName : preview} size="lg" /> : undefined}
        badge={ready && selectedTab !== 'builder' ? <WorkflowBadges values={student.workflowStatuses} /> : undefined}
        meta={ready ? [
          <CopyText key="id" value={student.studentId} label="student ID" className="font-mono" />,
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
          <section className="vt-tab-panel" aria-label={`${selected.label} for ${student.fullName}`}>
            <StudentTabPanel tab={selectedTab} student={student} />
          </section>
        </>
      )}
    </>
  )
}
