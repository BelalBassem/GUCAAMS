import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { getAdvisingSchedule, getAdvisingScheduleById } from '../../services/builderService.js'
import {
  getDraftExtraHoursRequests, refreshExtraHoursAfterCancellation, reverseExtraHoursCharge, withdrawExtraHoursRequest,
} from '../../services/extraHoursService.js'
import DecisionDialog from '../../components/DecisionDialog.jsx'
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

const REVERSAL_ACTIONS = {
  refund: {
    label: 'Refund to wallet',
    description: 'Credit the paid amount to the student’s wallet.',
    unavailable: 'Only a paid charge can be refunded.',
    success: 'Payment refunded to the student’s wallet.',
    icon: 'wallet',
  },
  'cancel-deferred-charge': {
    label: 'Cancel deferred charge',
    description: 'Remove the unpaid charge from the student’s next installment.',
    unavailable: 'Only an unpaid deferred charge can be cancelled.',
    success: 'Deferred charge cancelled.',
    icon: 'x-circle',
  },
}

function ChargeReversalControls({ request, historyKey }) {
  const toast = useToast()
  const client = useQueryClient()
  const [choice, setChoice] = useState(null)
  const mutation = useMutation({
    mutationFn: ({ note }) => reverseExtraHoursCharge(request.id, choice, note),
    onSuccess: ({ settlementStatus }) => {
      client.setQueryData(historyKey, (rows) => rows?.map((row) => row.id === request.id
        ? { ...row, settlementStatus, financialReversalAction: null }
        : row))
      toast.success(REVERSAL_ACTIONS[choice].success)
      setChoice(null)
      void refreshExtraHoursAfterCancellation(client)
    },
    onError: (error) => {
      toast.error('The charge could not be reversed', { description: error.message })
      void client.invalidateQueries({ queryKey: historyKey })
    },
  })
  const available = request.financialReversalAction
  if (!available) return null

  const action = REVERSAL_ACTIONS[choice]
  return (
    <div className="mt-4 rounded-md border border-line bg-surface-sunken p-3">
      <p className="text-small font-semibold">Financial action required</p>
      <p className="mt-1 text-small text-ink-muted">
        The Coordinator approved the cancellation. {REVERSAL_ACTIONS[available].description}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {Object.entries(REVERSAL_ACTIONS).map(([key, item]) => (
          <Button key={key} size="sm" variant="danger-quiet" icon={item.icon}
            disabledReason={available === key ? null : item.unavailable}
            onClick={() => { mutation.reset(); setChoice(key) }}>
            {item.label}
          </Button>
        ))}
      </div>
      {action ? <DecisionDialog open fixed
        title={`${action.label} · ${formatMoney(request.totalCost)}`}
        description={action.description}
        approve={{ action: action.label }}
        noteRequired noteMinLength={1} noteMaxLength={1000}
        noteLabel="Note" noteHelp="Kept in the reversal history."
        notePlaceholder={{ approve: 'Explain the reason for this action' }}
        loading={mutation.isPending} error={mutation.error?.message}
        onCancel={() => setChoice(null)} onSubmit={mutation.mutate} /> : null}
    </div>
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
  const historyKey = ['extra-hours-history', schedule?.id]
  const requests = useQuery({ queryKey: historyKey, queryFn: () => getDraftExtraHoursRequests(schedule.id), enabled: Boolean(schedule?.id && allowed), retry: false })
  if (!allowed) return <Alert tone="locked">Only the currently assigned Advisor or a Coordinator can view this student’s extra-hours requests.</Alert>
  if (builder.isPending) return <LoadingSection shape="card" label="Loading the student’s draft…" />
  if (builder.error) return <ErrorState error={builder.error} onRetry={builder.refetch} />
  if (!schedule) return <Alert tone="info" title="Create a draft first" action={<Button to={`/students/${student.id}/builder`}>Open Schedule Builder</Button>}>Extra-hours requests belong to a draft and its academic term.</Alert>
  return <section className="flex flex-col gap-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-section font-semibold">Extra-hours requests</h2><p className="mt-1 text-small text-ink-muted">Approval alone adds no usable hours. Paid hours fund only their named courses.</p></div>
      <div className="flex flex-wrap gap-2"><Button onClick={() => { requests.refetch(); builder.refetch() }} disabled={requests.isFetching}>Refresh</Button>{user.role === ROLES.ADVISOR ? <Button variant="primary" onClick={() => setOpen(true)}>Request extra hours</Button> : null}</div></header>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {requests.isPending ? <LoadingSection shape="list" label="Loading request history…" /> : requests.error ? <ErrorState error={requests.error} onRetry={requests.refetch} /> : requests.data.length ? (
      <ul className="divide-y divide-line">
        {requests.data.map((request) => (
          <li key={request.id} className="py-5">
            <ExtraHoursRequestSummary request={request} />
            {user.role === ROLES.COORDINATOR ? (
              <Button className="mt-3" size="sm" to={`/extra-hours-requests/${request.id}`}>Open request</Button>
            ) : (
              <>
                {request.cancellation?.status === 'APPROVED' ? null : <WithdrawControl request={request} historyKey={historyKey} onWithdrawn={setNotice} />}
                <ChargeReversalControls request={request} historyKey={historyKey} />
              </>
            )}
          </li>
        ))}
      </ul>
    ) : <p className="py-5 text-ink-muted">No extra-hours requests for this draft’s term.</p>}
    {open ? <ExtraHoursRequestDialog draftId={schedule.id} onClose={() => setOpen(false)} onCreated={() => setNotice('Request sent to the Coordinator.')} /> : null}
  </section>
}
