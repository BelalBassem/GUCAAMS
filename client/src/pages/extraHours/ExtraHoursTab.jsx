import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth.js'
import { getAdvisingSchedule, getAdvisingScheduleById } from '../../services/builderService.js'
import { getDraftExtraHoursRequests } from '../../services/extraHoursService.js'
import ExtraHoursRequestDialog from '../../components/ExtraHoursRequestDialog.jsx'
import ExtraHoursRequestSummary from '../../components/ExtraHoursRequestSummary.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { ROLES } from '../../utils/roles.js'

export default function ExtraHoursTab({ student }) {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const explicit = params.get('draftId')
  const allowed = user.role === ROLES.COORDINATOR || (user.role === ROLES.ADVISOR && student.assignedAdvisor?.id === user.id)
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const builder = useQuery({ queryKey: ['advising-builder', student.id, explicit || 'active'], queryFn: async () => {
    const schedule = explicit ? await getAdvisingScheduleById(explicit) : await getAdvisingSchedule(student.id)
    if (schedule && schedule.studentId !== student.id) throw new Error('This draft belongs to another student. Open the matching student profile.')
    return schedule
  }, enabled: allowed, retry: false })
  const schedule = builder.data
  const requests = useQuery({ queryKey: ['extra-hours-history', schedule?.id], queryFn: () => getDraftExtraHoursRequests(schedule.id), enabled: Boolean(schedule?.id && allowed), retry: false })
  if (!allowed) return <Alert tone="locked">Only the currently assigned Advisor or a Coordinator can view this student’s extra-hours requests.</Alert>
  if (builder.isPending) return <p role="status">Loading the student’s draft…</p>
  if (builder.error) return <ErrorState error={builder.error} onRetry={builder.refetch} />
  if (!schedule) return <Alert tone="info" title="Create a draft first" action={<Button to={`/students/${student.id}/builder`}>Open Schedule Builder</Button>}>Extra-hours requests belong to a draft and its academic term.</Alert>
  return <section className="flex flex-col gap-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-section font-semibold">Extra-hours requests</h2><p className="mt-1 text-small text-ink-muted">Approval alone adds no usable hours. Paid hours fund only their named courses.</p></div>
      <div className="flex flex-wrap gap-2"><Button onClick={() => { requests.refetch(); builder.refetch() }} disabled={requests.isFetching}>Refresh</Button>{user.role === ROLES.ADVISOR ? <Button variant="primary" onClick={() => setOpen(true)}>Request extra hours</Button> : null}</div></header>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {requests.isPending ? <p role="status">Loading request history…</p> : requests.error ? <ErrorState error={requests.error} onRetry={requests.refetch} /> : requests.data.length ? <ul className="divide-y divide-line">{requests.data.map((request) => <li key={request.id} className="py-5"><ExtraHoursRequestSummary request={request} />{user.role === ROLES.COORDINATOR ? <Button className="mt-3" size="sm" to={`/extra-hours-requests/${request.id}`}>Open request</Button> : null}</li>)}</ul> : <p className="py-5 text-ink-muted">No extra-hours requests for this draft’s term.</p>}
    {open ? <ExtraHoursRequestDialog draftId={schedule.id} onClose={() => setOpen(false)} onCreated={() => setNotice('Request sent to the Coordinator.')} /> : null}
  </section>
}
