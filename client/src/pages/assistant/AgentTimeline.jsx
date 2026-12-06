import Icon from '../../components/ui/Icon.jsx'
import Spinner from '../../components/ui/Spinner.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { cn } from '../../utils/cn.js'

const STEP_ICONS = { TOOL: 'sliders', MODEL: 'spark', FALLBACK: 'alert', NOTE: 'info' }
const seconds = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.max(0, Math.round(ms))} ms`)

// The steps an assistant run took, in order, as the server records them:
// each engine or data tool the agent called, what the model said, and any
// fallback. New steps rise in while the run is working (not in Simple view).
//
// steps: [{ type, label, tool, summary, ok, ms }]; working: the run is still going
export default function AgentTimeline({ steps = [], working = false }) {
  const simple = useSimpleView()
  if (!steps.length && !working) return null
  return (
    <ol className="flex flex-col divide-y divide-line rounded-md border border-line bg-surface-sunken" aria-live="polite" aria-label="Assistant steps">
      {steps.map((step, index) => (
        <li key={`${index}-${step.label}`} className={cn('flex items-start gap-3 px-3 py-2.5', !simple && working && 'animate-rise')}>
          <span className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md',
            step.ok === false || step.type === 'FALLBACK' ? 'bg-ochre-50 text-ochre-ink' : step.type === 'MODEL' ? 'bg-ember-50 text-ember-700' : 'bg-surface-muted text-ink')}>
            <Icon name={step.ok === false ? 'alert' : STEP_ICONS[step.type] ?? 'info'} size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium text-ink-strong">
              {step.label}
              {step.tool ? <span className="ml-2 font-mono text-caption font-normal text-ink-muted">{step.tool}</span> : null}
            </p>
            {step.summary ? <p className="break-words text-small text-ink-muted">{step.summary}</p> : null}
          </div>
          {step.ms ? <span className="shrink-0 font-mono text-caption text-ink-muted">{seconds(step.ms)}</span> : null}
        </li>
      ))}
      {working ? (
        <li className="flex items-center gap-3 px-3 py-2.5 text-small text-ink-muted">
          <Spinner size={14} /> Working on the next step…
        </li>
      ) : null}
    </ol>
  )
}
