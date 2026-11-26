import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import DecisionDialog from '../../components/DecisionDialog.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Detail from '../../components/ui/Detail.jsx'
import { getRemovalRequest, approveRemovalRequest, rejectRemovalRequest } from '../../services/mandatoryRemovalService.js'
import { getTerms } from '../../services/offeringService.js'
import { REQUEST_STATUS, DECISIONS } from '../../utils/statuses.js'
import { formatDateTime } from '../../utils/formatters.js'
import LoadingSection from '../../components/LoadingSection.jsx'

export default function RemovalRequestDetailPage() {
  const { requestId } = useParams()
  const [params] = useSearchParams()
  const location = useLocation()
  const client = useQueryClient()
  const [decision, setDecision] = useState(null)
  const [notice, setNotice] = useState('')
  const query = useQuery({ queryKey: ['removal-request', requestId], queryFn: () => getRemovalRequest(requestId), retry: false })
  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const mutation = useMutation({
    mutationFn: ({ decision: choice, note }) => (choice === DECISIONS.APPROVE ? approveRemovalRequest : rejectRemovalRequest)(requestId, { note }),
    onSuccess: async (request) => {
      client.setQueryData(['removal-request', requestId], request)
      await Promise.all(
        ['removal-requests', 'advising-builder', 'builder-options', 'builder-slots', 'draft-removal-requests', 'mandatory-courses', 'schedule'].map((name) =>
          client.invalidateQueries({ queryKey: [name] }),
        ),
      )
      setDecision(null)
      setNotice('Decision recorded.')
    },
    onError: async (error) => {
      if (error.code === 'NOT_PENDING') {
        await query.refetch()
        setDecision(null)
        setNotice('This request was already decided. The recorded decision has been refreshed.')
      }
    },
  })
  const candidate = params.get('from')
  const origin = candidate && /^\/mandatory-removal-requests(\?[^#]*)?$/.test(candidate) ? candidate : '/mandatory-removal-requests'
  const request = query.data
  const evidence = request?.academicEvidence
  const historicalTerm = (term) =>
    term?.name ??
    terms.data?.terms.find((item) => item.id === String(term?._id ?? term))?.name ??
    (typeof term === 'string' && !/^[a-f\d]{24}$/i.test(term) ? term : 'Historical term unavailable')
  return (
    <>
      <PageHeader
        title={request ? `${request.course?.code ?? 'Course'} term exemption` : 'Term exemption request'}
        badge={request ? <StatusBadge status={request.status} /> : null}
        back={{ label: 'Term exemption requests', to: origin }}
        meta={request ? [request.student?.fullName, request.student?.studentId, request.academicTerm?.name, formatDateTime(request.submittedAt)] : []}
        actions={
          request?.draftId && request.student ? (
            <Button
              to={`/students/${request.student.id}/builder?${new URLSearchParams({ draftId: request.draftId, from: location.pathname + location.search })}`}
            >
              Open matching schedule
            </Button>
          ) : null
        }
      />
      {query.isPending ? (
        <LoadingSection shape="card" label="Loading request…" />
      ) : query.error ? (
        <ErrorState title="Couldn't load removal request" error={query.error} onRetry={query.refetch} />
      ) : (
        <div className="flex flex-col gap-6">
          {notice ? <Alert tone="info">{notice}</Alert> : null}
          <Alert tone="info" title="Exemption for this term only">
            Approval excludes this course from scheduling for {request.academicTerm?.name ?? 'the requested term'}, removes any selected meetings and prevents selecting it again in that term. The course remains mandatory to complete and is required again in later terms unless completed.
          </Alert>
          <section className="border-b border-line pb-5">
            <h2 className="text-section font-semibold text-ink-strong">Request reason</h2>
            <p className="mt-3 whitespace-pre-wrap text-body">{request.explanation}</p>
            <p className="mt-3 text-small text-ink-muted">
              Submitted by {request.advisor?.fullName ?? 'Unavailable Advisor'} · {request.advisor?.email}
            </p>
          </section>
          <section className="border-b border-line pb-5">
            <h2 className="text-section font-semibold text-ink-strong">Academic evidence</h2>
            {evidence ? (
              <>
                <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Detail label="Completed credit hours" mono>
                    {evidence.completedCreditHours}
                  </Detail>
                  <Detail label="Unpassed failed courses" mono>
                    {evidence.unpassedFailedCourseCount}
                  </Detail>
                  <Detail label="First-makeup entitlement">{evidence.firstMakeupEntitlement ? 'Available' : 'Not established'}</Detail>
                  <Detail label="Second-makeup failure-count eligibility">
                    {evidence.secondMakeupFailureCountEligible ? 'Eligible by count' : 'Not eligible by count'}
                  </Detail>
                </dl>
                <h3 className="mt-5 font-medium">Course attempts</h3>
                {evidence.enrollments?.length ? (
                  <ul className="mt-2 divide-y divide-line text-small">
                    {evidence.enrollments.map((row, index) => (
                      <li key={index} className="py-2">
                        {historicalTerm(row.term)} · Grade {row.grade ?? 'Not recorded'} ·{' '}
                        {row.hasAssessmentHistory ? 'Assessment history available' : 'No assessment history'}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-small text-ink-muted">No previous enrollment evidence recorded.</p>
                )}
                {evidence.assessments?.length ? (
                  <ul className="mt-2 text-small">
                    {evidence.assessments.map((row, index) => (
                      <li key={index}>
                        Attempt {row.attemptNumber} · {historicalTerm(row.term)} · Grade {row.grade ?? 'Not recorded'}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {evidence.restrictedPairsRequireCoordinatorReview ? (
                  <p className="mt-4 text-small text-ink-muted">
                    Restricted CS/Math/Physics pairs require Coordinator judgment; the supplied rules do not enumerate an automatic pair catalogue.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="mt-3 text-small text-ink-muted">Academic evidence is unavailable for this record.</p>
            )}
          </section>
          <section>
            <h2 className="text-section font-semibold text-ink-strong">Decision history</h2>
            {request.decision ? (
              <div className="mt-3">
                <StatusBadge status={request.status} />
                <p className="mt-2 whitespace-pre-wrap text-body">{request.decision.note}</p>
                <p className="mt-2 text-small text-ink-muted">
                  {request.decision.decidedBy?.fullName ?? 'Coordinator'} · {formatDateTime(request.decision.decidedAt)}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-small text-ink-muted">Awaiting Coordinator decision.</p>
            )}
          </section>
          {request.status === REQUEST_STATUS.PENDING ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
              <Button
                variant="secondary"
                onClick={() => {
                  mutation.reset()
                  setDecision(DECISIONS.REJECT)
                }}
              >
                Reject
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  mutation.reset()
                  setDecision(DECISIONS.APPROVE)
                }}
              >
                Approve
              </Button>
            </div>
          ) : null}
        </div>
      )}
      <DecisionDialog
        open={Boolean(decision)}
        fixed
        decision={decision ?? DECISIONS.APPROVE}
        title={decision === DECISIONS.APPROVE ? 'Approve term exemption' : 'Reject term exemption'}
        description={request ? `${request.student?.fullName} · ${request.course?.code} · ${request.academicTerm?.name ?? 'Requested term'}` : ''}
        noteRequired
        noteMinLength={1}
        noteMaxLength={1000}
        noteHelp="Required for both decisions. Maximum 1,000 characters."
        onCancel={() => setDecision(null)}
        onSubmit={mutation.mutate}
        loading={mutation.isPending}
        error={mutation.error?.message}
      />
    </>
  )
}
