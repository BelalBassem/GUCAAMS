import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import { ASSISTANT_RUN_STATUS } from '../../utils/statuses.js'
import { formatDateTime } from '../../utils/formatters.js'
import AgentTimeline from './AgentTimeline.jsx'

const number = new Intl.NumberFormat('en-GB')

// One assistant section: its title and start button, the live agent steps,
// the finished result (children) and a line saying which model produced it.
//
// title, description; action: { label, variant, disabledReason }; onStart()
// state: useAssistantRun(...) result; emptyText: shown before the first run
export default function AssistantRunPanel({ id, title, description, action, onStart, state, emptyText, children }) {
  const { run, query, start, working } = state
  const failed = run?.status === ASSISTANT_RUN_STATUS.FAILED
  const done = run?.status === ASSISTANT_RUN_STATUS.SUCCEEDED
  const startError = start.error
  return (
    <Card as="section" aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`${id}-title`} className="text-section font-semibold text-ink-strong">{title}</h3>
            {run ? <StatusBadge status={run.status} /> : null}
          </div>
          <p className="text-small text-ink-muted">{description}</p>
        </div>
        <Button variant={action.variant ?? 'secondary'} icon="spark" loading={start.isPending} disabledReason={working ? 'The assistant is still working on this' : action.disabledReason}
          onClick={onStart}>
          {done || failed ? action.again ?? action.label : action.label}
        </Button>
      </div>

      {startError ? (
        <Alert tone={startError.status === 409 ? 'warning' : 'danger'} title="The assistant could not start">{startError.message}</Alert>
      ) : null}
      {query.isPending && query.fetchStatus !== 'idle' ? <LoadingSection label="Loading the last suggestion…" rows={2} /> : null}
      {query.error ? <ErrorState compact title="Couldn't load the last suggestion" error={query.error} onRetry={query.refetch} /> : null}
      {!run && !query.isPending && !query.error ? <p className="text-small text-ink-muted">{emptyText}</p> : null}

      {run ? <AgentTimeline steps={run.steps} working={working} /> : null}
      {failed ? <Alert tone="danger" title="The assistant stopped">{run.error?.message ?? 'Something went wrong. Try again.'}</Alert> : null}
      {done ? children : null}

      {done ? (
        <p className="text-caption text-ink-muted">
          {run.provider?.fallback
            ? `Scheduling engine only: ${run.provider.fallbackReason ?? 'no language model'}.`
            : `Model ${run.provider?.model ?? '—'} · ${run.usage?.modelCalls ?? 0} model calls · ${number.format((run.usage?.promptTokens ?? 0) + (run.usage?.completionTokens ?? 0))} tokens`}
          {' '}· {((run.usage?.ms ?? 0) / 1000).toFixed(1)} s · {formatDateTime(run.finishedAt ?? run.createdAt)}
        </p>
      ) : null}
    </Card>
  )
}
