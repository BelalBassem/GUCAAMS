import EmptyState from '../../components/EmptyState.jsx'
import { STUDENT_TYPES } from '../../utils/roles.js'
import { ScheduleActivityHistory } from './ActivityHistoryPage.jsx'

export default function StudentActivityTab({ student }) {
  if (!student?.id || student.studentType !== STUDENT_TYPES.ADVISING) {
    return <EmptyState title="Schedule activity is unavailable" description="Open an advising student to view their schedule activity." />
  }

  return (
    <div className="space-y-4">
      <ScheduleActivityHistory studentId={student.id} studentLabel={student.studentId} />
    </div>
  )
}
