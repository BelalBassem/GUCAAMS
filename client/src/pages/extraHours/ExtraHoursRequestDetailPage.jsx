import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import ExtraHoursRequestSummary from '../../components/ExtraHoursRequestSummary.jsx'
import DecisionDialog from '../../components/DecisionDialog.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import {
  getExtraHoursRequest, approveExtraHoursRequest, rejectExtraHoursRequest, decideExtraHoursCancellation, refreshExtraHoursAfterCancellation,
} from '../../services/extraHoursService.js'
import { DECISIONS } from '../../utils/statuses.js'
import { plural } from '../../utils/formatters.js'
import LoadingSection from '../../components/LoadingSection.jsx'

export default function ExtraHoursRequestDetailPage() {
  const { requestId } = useParams()
  const [params] = useSearchParams()
  const location = useLocation()
  const client = useQueryClient()
  const [decision, setDecision] = useState(null)
  const [notice, setNotice] = useState('')
  const [cancellationDecision, setCancellationDecision] = useState(null)
  const query = useQuery({ queryKey: ['extra-hours-request', requestId], queryFn: () => getExtraHoursRequest(requestId), retry: false })
  const mutation = useMutation({ mutationFn: ({ decision: choice, note }) => (choice === DECISIONS.APPROVE ? approveExtraHoursRequest : rejectExtraHoursRequest)(requestId, { note }),
    onSuccess: async (request) => {
      client.setQueryData(['extra-hours-request', requestId], request)
      await Promise.all(['extra-hours-requests', 'extra-hours-history', 'extra-hours-options', 'advising-builder'].map((name) => client.invalidateQueries({ queryKey: [name] })))
      setDecision(null); setNotice('Decision recorded. Funding activates after successful payment or confirmed installment deferral.')
    },
    onError: async (error) => {
      const refreshed = await query.refetch()
      if (error.code === 'NOT_PENDING' || (refreshed.data && refreshed.data.status !== 'PENDING')) { setDecision(null); setNotice('This request was already decided. The recorded decision has been refreshed.') }
    },
  })
  const cancellation = useMutation({
    mutationFn: ({ decision: choice, note }) => decideExtraHoursCancellation(requestId, choice === DECISIONS.APPROVE ? 'approve' : 'reject', note),
    onSuccess: (request) => {
      client.setQueryData(['extra-hours-request', requestId], request)
      void refreshExtraHoursAfterCancellation(client)
      setCancellationDecision(null)
      setNotice(request.cancellation?.status === 'APPROVED' ? 'Cancellation approved. The extra hours were revoked.' : 'Cancellation rejected.')
    },
    onError: async (error) => {
      if (error.code !== 'NOT_PENDING') return
      await query.refetch()
      setCancellationDecision(null)
      setNotice('This cancellation was already decided. The recorded decision has been refreshed.')
      void refreshExtraHoursAfterCancellation(client)
    },
  })
  const request = query.data
  const candidate = params.get('from')
  const origin = candidate && /^\/extra-hours-requests(\?[^#]*)?$/.test(candidate) ? candidate : '/extra-hours-requests'
  return <><PageHeader title="Extra-hours request" back={{ label: 'Extra-hours requests', to: origin }} badge={request ? <StatusBadge status={request.status} /> : null}
    meta={request ? [request.student?.fullName, request.student?.studentId, request.academicTerm?.name] : []}
    actions={request?.draftId && request.student ? <Button to={`/students/${request.student.id}/builder?${new URLSearchParams({ draftId: request.draftId, from: location.pathname + location.search })}`}>Open matching schedule</Button> : null} />
    {query.isPending ? <LoadingSection shape="card" label="Loading request…" /> : query.error ? <ErrorState error={query.error} onRetry={query.refetch} /> : <section className="flex flex-col gap-5">
      {notice ? <Alert tone="info">{notice}</Alert> : null}
      {request.cancellation?.status === 'PENDING' ? (
        <Alert tone="warning" icon="alert-circle" title="Cancellation needs review">
          The student requested a cancellation and is waiting for a Coordinator decision.
        </Alert>
      ) : null}
      {request.financialReversalAction ? (
        <Alert tone="warning" title="Cancellation approved. Financial action required.">
          {request.financialReversalAction === 'refund'
            ? 'The paid amount still needs to be refunded to the student’s wallet.'
            : 'The deferred charge still needs to be removed from the student’s next installment.'}
        </Alert>
      ) : null}
      <p className="text-small text-ink-muted">Requested by {request.advisor?.fullName ?? 'Unavailable Advisor'} · {request.advisor?.email}. {request.graduatingWithinOneYear ? 'Graduating-within-one-year flag was recorded at submission.' : 'Standard three-hour increase limit applies.'}</p>
      <ExtraHoursRequestSummary request={request} showStatus={false} />
      {request.financialReviewAttempts?.length ? (
        <Alert tone="warning" title="Card payment needs financial review">
          {request.financialReviewAttempts.map((attempt) => (
            <span className="block" key={attempt.reference}>{attempt.reference} · Gateway transaction {attempt.gatewayTransactionId}</span>
          ))}
        </Alert>
      ) : null}
      {request.cancellation?.status === 'PENDING' ? (
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <Button onClick={() => { cancellation.reset(); setCancellationDecision(DECISIONS.REJECT) }}>Reject cancellation</Button>
          <Button variant="primary" onClick={() => { cancellation.reset(); setCancellationDecision(DECISIONS.APPROVE) }}>Approve cancellation</Button>
        </div>
      ) : null}
      {request.eligibility ? <section aria-label="Eligibility checks" className="border-t border-line pt-4 text-small">
        <h2 className="font-semibold">Current eligibility checks</h2>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          <div><dt>Eligible for approval</dt><dd>{request.eligibility.eligible ? 'Yes' : 'No'}</dd></div>
          <div><dt>Probation</dt><dd>{request.eligibility.probation ? 'Yes — no increase permitted' : 'No'}</dd></div>
          <div><dt>Standard allowance</dt><dd>{request.eligibility.standardAllowance ?? 'Unconfigured'} hours</dd></div>
          <div><dt>Maximum increase</dt><dd>{request.eligibility.maximumIncrease} hours</dd></div>
          <div><dt>Previously approved</dt><dd>{request.eligibility.approvedHours} hours</dd></div>
          <div><dt>Remaining requestable</dt><dd>{request.eligibility.remainingRequestableHours} hours</dd></div>
        </dl>
      </section> : null}
      {request.status === 'PENDING' && request.approvalIssue ? <Alert tone="warning" title="Approval unavailable">{request.approvalIssue}</Alert> : null}
      {request.status === 'PENDING' ? <div className="flex justify-end gap-2 border-t border-line pt-4">
        <Button onClick={() => { mutation.reset(); setDecision(DECISIONS.REJECT) }}>Reject</Button>
        <Button variant="primary" disabledReason={request.canApprove === false ? request.approvalIssue ?? 'This request is no longer eligible.' : null} onClick={() => { mutation.reset(); setDecision(DECISIONS.APPROVE) }}>Approve</Button>
      </div> : null}
    </section>}
    <DecisionDialog open={Boolean(cancellationDecision)} fixed decision={cancellationDecision ?? DECISIONS.APPROVE}
      title={cancellationDecision === DECISIONS.APPROVE ? 'Approve cancellation' : 'Reject cancellation'}
      approve={{ action: 'Approve cancellation' }} reject={{ action: 'Reject cancellation' }}
      noteRequired noteMinLength={1} noteMaxLength={1000} noteHelp="Maximum 1,000 characters."
      onCancel={() => setCancellationDecision(null)} onSubmit={cancellation.mutate}
      loading={cancellation.isPending} error={cancellation.error?.message} />
    <DecisionDialog open={Boolean(decision)} fixed decision={decision ?? DECISIONS.APPROVE} title={decision === DECISIONS.APPROVE ? 'Approve extra hours' : 'Reject extra hours'}
      description={request ? `${request.student?.fullName} · ${plural(request.totalHours, 'extra hour')}` : ''} noteRequired noteMinLength={1} noteMaxLength={1000} noteHelp="Required for either decision. Maximum 1,000 characters."
      onCancel={() => setDecision(null)} onSubmit={mutation.mutate} loading={mutation.isPending} error={mutation.error?.message} />
  </>
}
