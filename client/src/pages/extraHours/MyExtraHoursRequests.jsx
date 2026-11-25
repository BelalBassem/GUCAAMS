import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import ExtraHoursRequestSummary from '../../components/ExtraHoursRequestSummary.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import {
  getMyExtraHoursRequests, MY_EXTRA_HOURS_REQUESTS_KEY, refreshExtraHoursAfterCancellation, requestExtraHoursCancellation,
} from '../../services/extraHoursService.js'

function canRequestCancellation(request) {
  return request.status === 'APPROVED'
    && request.cancellation?.status !== 'PENDING' && request.cancellation?.status !== 'APPROVED'
    && request.settlementStatus !== 'REFUNDED'
    && !(request.settlementStatus === 'CANCELLED' && request.settlementOption === 'NEXT_INSTALLMENT')
}

export default function MyExtraHoursRequests() {
  const client = useQueryClient()
  const toast = useToast()
  const [selected, setSelected] = useState(null)
  const [reason, setReason] = useState('')
  const history = useQuery({ queryKey: MY_EXTRA_HOURS_REQUESTS_KEY, queryFn: getMyExtraHoursRequests })
  const cancellation = useMutation({
    mutationFn: () => requestExtraHoursCancellation(selected.id, reason.trim()),
    onSuccess: (request) => {
      client.setQueryData(MY_EXTRA_HOURS_REQUESTS_KEY, (rows = []) => rows.map((row) => row.id === request.id ? request : row))
      void refreshExtraHoursAfterCancellation(client)
      setSelected(null)
      toast.success('Cancellation requested')
    },
    onError: () => void refreshExtraHoursAfterCancellation(client),
  })

  return (
    <section aria-labelledby="extra-hours-request-history">
      <Card>
        <Card.Header title={<span id="extra-hours-request-history">Request history</span>} />
        <Card.Body>
          {history.isPending ? <p role="status">Loading request history…</p> : history.isError
            ? <ErrorState title="Couldn't load request history" error={history.error} onRetry={() => history.refetch()} />
            : history.data.length ? (
              <ul className="divide-y divide-line">
                {history.data.map((request) => (
                  <li key={request.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <ExtraHoursRequestSummary request={request} />
                    {canRequestCancellation(request) ? (
                      <Button size="sm" onClick={() => { cancellation.reset(); setReason(''); setSelected(request) }}>Request cancellation</Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : <EmptyState compact icon="inbox" title="No extra-hours requests yet" />}
        </Card.Body>
      </Card>
      <ConfirmDialog open={Boolean(selected)} tone="default" title="Request extra-hours cancellation"
        description="The Coordinator will review your request. Payment choices are paused during review."
        confirmLabel="Submit cancellation request" confirmDisabledReason={reason.trim() ? undefined : 'Enter a reason'}
        onCancel={() => setSelected(null)} onConfirm={() => cancellation.mutate()}
        loading={cancellation.isPending} error={cancellation.error?.message}>
        <Field label="Cancellation reason" required>
          {(props) => <Textarea {...props} value={reason} onChange={(event) => setReason(event.target.value)}
            maxLength={1000} disabled={cancellation.isPending} />}
        </Field>
      </ConfirmDialog>
    </section>
  )
}
