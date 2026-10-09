import Card from './ui/Card.jsx'
import Badge from './ui/Badge.jsx'

export default function ElectiveProgress({ progress }) {
  if (!progress) return null
  return <Card>
    <Card.Header title="Elective progress" actions={<Badge tone={progress.remainingCount === 0 ? 'success' : 'outline'}>{progress.configured ? `${progress.passedCount} of ${progress.requiredTotal} passed` : 'Requirements not configured'}</Badge>} />
    <Card.Body className="flex flex-col gap-2 text-small">
      {progress.configured ? <>
        <p>{progress.requirements.map((row) => `Semester ${row.semester}: ${row.count}`).join(' · ')}. Any distinct eligible elective passes count toward the total.</p>
        {progress.currentSemesterTarget != null ? <p>Current semester target: {progress.currentSemesterTarget} elective(s).</p> : null}
        <p>{progress.remainingCount} remaining to pass · {progress.activeRegistrationCount} currently registered · {progress.overdueCount} overdue required slots.</p>
      </> : <p>The administrator needs to configure the major’s elective requirements.</p>}
      <p className="text-ink-muted">A failed elective can be replaced by another eligible course. All attempted grades remain in the transcript and GPA.</p>
    </Card.Body>
  </Card>
}
