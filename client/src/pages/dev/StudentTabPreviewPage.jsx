import { Link, useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import StudentTabPanel from '../../components/StudentTabPanel.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { MOCK_USERS } from '../../mocks/users.js'
import { STUDENT_TABS } from '../../routes/studentTabs.js'
import { STUDENT_TYPES } from '../../utils/roles.js'

// Development only (mocks on): shows one tab of the student detail hub with a
// mock student, so a tab can be looked at before the hub page exists.
//   /dev/student-tab/:tab/:studentId   e.g. /dev/student-tab/schedule/u-advising
// Sign in first; tabs read the signed-in role.

const STUDENTS = [
  ...MOCK_USERS.filter((user) => user.studentType),
  { id: 'stu-draft', fullName: 'Malak Ehab', studentId: '61-07764', email: 'malak.ehab@student.guc.edu.eg', studentType: STUDENT_TYPES.ADVISING, major: 'CS', semester: 7 },
  { id: 'stu-none', fullName: 'Nour Samir', studentId: '61-08417', email: 'nour.samir@student.guc.edu.eg', studentType: STUDENT_TYPES.ADVISING, major: 'CS', semester: 5 },
  { id: 'stu-nogroup', fullName: 'Ali Samir', studentId: '64-10001', email: 'ali.samir@student.guc.edu.eg', studentType: STUDENT_TYPES.NORMAL, major: 'CS', semester: 5 },
]

// Omar's Sprint 1 tabs, and every Sprint 2 tab, including those still hidden
// from the hub by `enabled: false`.
const TABS = ['schedule', 'preferences', 'builder', 'extra-hours', 'graduation-plan', 'activity']
const tabLabel = (key) => STUDENT_TABS.find((item) => item.key === key)?.label ?? key

export default function StudentTabPreviewPage() {
  const { tab, studentId } = useParams()
  const student = STUDENTS.find((item) => item.id === studentId) ?? STUDENTS[0]

  return (
    <div className="flex min-h-screen flex-col gap-5 bg-canvas px-7 pt-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Development' }, { label: 'Student tab preview' }]}
        leading={<Avatar name={student.fullName} size="lg" />}
        title={student.fullName}
        meta={[<span key="id" className="font-mono">{student.studentId}</span>, `${student.major}, semester ${student.semester}`, 'Preview only: the real hub page is not built yet']}
      />
      <nav aria-label="Mock students" className="flex flex-wrap gap-x-4 gap-y-1 text-small">
        {STUDENTS.map((item) => (
          <Link key={item.id} to={`/dev/student-tab/${tab}/${item.id}`} className={item.id === student.id ? 'font-semibold text-ink-strong' : 'text-ember-700'}>
            {item.fullName} ({item.id})
          </Link>
        ))}
      </nav>
      <Tabs label="Tab" tabs={TABS.map((key) => ({ key, label: tabLabel(key), to: `/dev/student-tab/${key}/${student.id}` }))} />
      <StudentTabPanel tab={tab} student={student} />
    </div>
  )
}
