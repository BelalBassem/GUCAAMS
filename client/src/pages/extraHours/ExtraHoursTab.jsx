import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { getAdvisingSchedule, getAdvisingScheduleById } from '../../services/builderService.js'
import { getDraftExtraHoursRequests, withdrawExtraHoursRequest } from '../../services/extraHoursService.js'
import ExtraHoursRequestDialog from '../../components/ExtraHoursRequestDialog.jsx'
import ExtraHoursRequestSummary from '../../components/ExtraHoursRequestSummary.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { formatDateTime, formatMoney, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { EXTRA_HOURS_DECISION } from '../../utils/statuses.js'
import LoadingSection from '../../components/LoadingSection.jsx'

// Why a request that is no longer Pending can't be withdrawn (96).
function notWithdrawableReason(request) {
  if (request.status === EXTRA_HOURS_DECISION.APPROVED) return 'Can’t be withdrawn: the Coordinator already approved it.'
  if (request.status === EXTRA_HOURS_DECISION.REJECTED) return 'Can’t be withdrawn: the Coordinator already rejected it.'
  if (request.status === EXTRA_HOURS_DECISION.WITHDRAWN) {
    return `Withdrawn${request.withdrawnBy?.fullName ? ` by ${request.withdrawnBy.fullName}` : ''}${request.withdrawnAt ? ` on ${formatDateTime(request.withdrawnAt)}` : ''}.`
  }
  return null
}

// Withdraw for the assigned Advisor (96): Pending only, behind a confirmation. When the
// Coordinator decided in the meantime (409 NOT_PENDING), the history is refetched and
// the reason is shown.
function WithdrawControl({ request, historyKey, onWithdrawn }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState(null)
  const [decided, setDecided] = useState(null)
  const withdraw = useMutation({
    mutationFn: () => withdrawExtraHoursRequest(request.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: historyKey })
      setConfirming(false)
      toast.success('Extra-hours request withdrawn', { description: 'The Coordinator will no longer see it. You can submit a new request.' })
      onWithdrawn('Request withdrawn. You can submit a new request for this term.')
    },
    onError: (refusal) => {
      if (refusal.code === 'NOT_PENDING') {
        queryClient.invalidateQueries({ queryKey: historyKey })
        setConfirming(false)
        setDecided(`${refusal.message} The Coordinator already decided this request; the history was refreshed.`)
        toast.error('This request can’t be withdrawn any more', { description: refusal.message })
        return
      }
      setError(refusal.message)
      toast.error('The request wasn’t withdrawn', { description: refusal.message })
    },
  })

  if (request.status !== EXTRA_HOURS_DECISION.PENDING) {
    const reason = notWithdrawableReason(request)
    return reason ? <p className="mt-3 text-small text-ink-muted">{reason}</p> : null
  }
  return (
    <>
      {decided ? <Alert className="mt-3" tone="warning">{decided}</Alert> : null}
      <Button className="mt-3" size="sm" variant="danger-quiet" icon="x" onClick={() => { setError(null); setConfirming(true) }}>
        Withdraw request
      </Button>
      <ConfirmDialog
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => withdraw.mutate()}
        loading={withdraw.isPending}
        error={error}
        icon="x"
        title="Withdraw this extra-hours request?"
        description={`${plural(request.totalHours ?? 0, 'extra hour')} · ${formatMoney(request.totalCost)}${request.academicTerm?.name ? ` · ${request.academicTerm.name}` : ''}`}
        confirmLabel="Withdraw request"
      >
        <p className="text-small text-ink">The Coordinator will no longer be able to decide it. It stays in the history as Withdrawn, and you can submit a new request for this term.</p>
      </ConfirmDialog>
    </>
  )
}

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
  if (builder.isPending) return <LoadingSection shape="card" label="Loading the student’s draft…" />
  if (builder.error) return <ErrorState error={builder.error} onRetry={builder.refetch} />
  if (!schedule) return <Alert tone="info" title="Create a draft first" action={<Button to={`/students/${student.id}/builder`}>Open Schedule Builder</Button>}>Extra-hours requests belong to a draft and its academic term.</Alert>
  return <section className="flex flex-col gap-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-section font-semibold">Extra-hours requests</h2><p className="mt-1 text-small text-ink-muted">Approval alone adds no usable hours. Paid hours fund only their named courses.</p></div>
      <div className="flex flex-wrap gap-2"><Button onClick={() => { requests.refetch(); builder.refetch() }} disabled={requests.isFetching}>Refresh</Button>{user.role === ROLES.ADVISOR ? <Button variant="primary" onClick={() => setOpen(true)}>Request extra hours</Button> : null}</div></header>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {requests.isPending ? <LoadingSection shape="list" label="Loading request history…" /> : requests.error ? <ErrorState error={requests.error} onRetry={requests.refetch} /> : requests.data.length ? <ul className="divide-y divide-line">{requests.data.map((request) => <li key={request.id} className="py-5"><ExtraHoursRequestSummary request={request} />{user.role === ROLES.COORDINATOR ? <Button className="mt-3" size="sm" to={`/extra-hours-requests/${request.id}`}>Open request</Button> : null}{user.role === ROLES.ADVISOR ? <WithdrawControl request={request} historyKey={['extra-hours-history', schedule.id]} onWithdrawn={setNotice} /> : null}</li>)}</ul> : <p className="py-5 text-ink-muted">No extra-hours requests for this draft’s term.</p>}
    {open ? <ExtraHoursRequestDialog draftId={schedule.id} onClose={() => setOpen(false)} onCreated={() => setNotice('Request sent to the Coordinator.')} /> : null}
  </section>
}
