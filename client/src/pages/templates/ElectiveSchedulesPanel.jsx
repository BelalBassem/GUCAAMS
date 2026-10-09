import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import Card from '../../components/ui/Card.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { getElectiveSchedules, generateElectiveSchedules, publishElectiveSchedules, deleteElectiveSchedules } from '../../services/electiveService.js'

export default function ElectiveSchedulesPanel({ cohort, ready }) {
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState(false)
  const query = useQuery({ queryKey: ['elective-schedules', cohort], queryFn: () => getElectiveSchedules(cohort) })
  const schedules = query.data?.schedules ?? []
  const refresh = () => {
    for (const key of ['elective-schedules', 'elective-declaration', 'schedule', 'schedule-templates']) queryClient.invalidateQueries({ queryKey: [key] })
  }
  const change = useMutation({ mutationFn: (run) => run(cohort), onSuccess: () => { setDeleting(false); refresh() } })
  return <section className="flex flex-col gap-3" aria-label="Elective schedules">
    <Card>
      <Card.Header title="3. Electives" description="Shared lecture/tutorial choice blocks fitted around each tutorial group's core timetable." />
      <Card.Body className="flex flex-wrap gap-2">
        <p className="w-full text-small text-ink-muted">Electives use free positions while preserving the core timetable’s reserved days off. Other days without core classes can be used. Each parallel alternative needs its own room and instructor.</p>
        <Button onClick={() => change.mutate(generateElectiveSchedules)} loading={change.isPending} disabledReason={!ready ? 'Generate lecture and tutorial templates first' : schedules.length ? 'Elective schedules already exist' : undefined}>Generate elective schedules</Button>
        <Button onClick={() => change.mutate(publishElectiveSchedules)} disabledReason={!schedules.length ? 'Generate elective schedules first' : schedules.every((row) => row.publicationStatus === 'published') ? 'Elective schedules are published' : change.isPending ? 'A change is in progress' : undefined}>Publish elective schedules</Button>
        <Button variant="danger-quiet" onClick={() => { change.reset(); setDeleting(true) }} disabled={!schedules.length || change.isPending}>Delete elective schedules</Button>
      </Card.Body>
    </Card>
    {change.error && !deleting ? <Alert tone="danger" title="Elective schedule change failed">{change.error.message}</Alert> : null}
    <DataTable caption="Elective schedules" rows={schedules} rowKey={(row) => row._id} loading={query.isPending} error={query.error} onRetry={query.refetch}
      columns={[
        { key: 'groupNumber', header: 'Lecture group', render: (row) => `Group ${row.groupNumber}` },
        { key: 'tutorialNumber', header: 'Tutorial group', render: (row) => `Tutorial ${row.tutorialNumber}` },
        { key: 'blocks', header: 'Choice blocks', render: (row) => row.blocks.length },
        { key: 'publicationStatus', header: 'Status' },
        { key: 'actions', header: 'Actions', render: (row) => <Button size="sm" to={`/elective-schedules/${row._id}`}>View / edit</Button> },
      ]} empty={{ title: 'No elective schedules yet', description: 'Publish elective offerings in every required choice block, then generate their shared slots.' }} />
    <ConfirmDialog open={deleting} title="Delete these elective schedules?" description="Core schedules and student grades are retained. Assigned students with declarations must be unassigned first." confirmLabel="Delete elective schedules" tone="danger" loading={change.isPending} error={change.error?.message} onCancel={() => setDeleting(false)} onConfirm={() => change.mutate(deleteElectiveSchedules)} />
  </section>
}
