import { useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Spinner from '../../components/ui/Spinner.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { cn } from '../../utils/cn.js'

const STEP_ICONS = { TOOL: 'sliders', MODEL: 'spark', FALLBACK: 'alert', NOTE: 'info' }
const seconds = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.max(0, Math.round(ms))} ms`)
const warns = (step) => step.ok === false || step.type === 'FALLBACK'

// What the assistant is doing, as one status line that updates in place while
// the run works: the latest step the server recorded, and a spinner. When the
// run ends it keeps the last step. Every step stays available behind
// "All steps" for anyone who wants to see how the agent got there.
//
// steps: [{ type, label, tool, summary, ok, ms }]; working: the run is still going
export default function AgentTimeline({ steps = [], working = false }) {
  const simple = useSimpleView()
  const [open, setOpen] = useState(false)
  if (!steps.length && !working) return null
  const latest = steps[steps.length - 1]
  return (
    <div className="rounded-md border border-line bg-surface-sunken">
      <div className="flex items-center gap-3 px-4 py-3">
        <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-md',
          !working && latest && warns(latest) ? 'bg-ochre-50 text-ochre-ink' : working ? 'bg-ember-50 text-ember-700' : 'bg-moss-50 text-moss-ink')}>
          {working ? <Spinner size={14} /> : <Icon name={latest && warns(latest) ? 'alert' : 'check'} size={14} />}
        </span>
        {/* Keyed by step count so each new step replaces the line (and rises in, outside Simple view). */}
        <div key={steps.length} className={cn('min-w-0 flex-1', !simple && working && 'animate-rise')} aria-live="polite">
          <p className="text-body font-medium text-ink-strong">
            {working ? (latest ? `${latest.label}…` : 'Starting…') : latest?.label}
            {latest?.tool ? <span className="ml-2 font-mono text-caption font-normal text-ink-muted">{latest.tool}</span> : null}
          </p>
          {latest?.summary ? <p className="break-words text-small text-ink-muted">{latest.summary}</p> : null}
        </div>
        {steps.length ? (
          <Button size="sm" variant="ghost" icon={open ? 'x' : 'menu'} onClick={() => setOpen((value) => !value)} aria-expanded={open}>
            {open ? 'Hide steps' : `Show all steps (${steps.length})`}
          </Button>
        ) : null}
      </div>
      {open ? (
        <ol className="flex flex-col divide-y divide-line border-t border-line" aria-label="Assistant steps">
          {steps.map((step, index) => (
            <li key={`${index}-${step.label}`} className="flex items-start gap-3 px-4 py-2.5">
              <span className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md',
                warns(step) ? 'bg-ochre-50 text-ochre-ink' : step.type === 'MODEL' ? 'bg-ember-50 text-ember-700' : 'bg-surface-muted text-ink')}>
                <Icon name={step.ok === false ? 'alert' : STEP_ICONS[step.type] ?? 'info'} size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-small font-medium text-ink-strong">
                  {step.label}
                  {step.tool ? <span className="ml-2 font-mono text-caption font-normal text-ink-muted">{step.tool}</span> : null}
                </p>
                {step.summary ? <p className="break-words text-caption text-ink-muted">{step.summary}</p> : null}
              </div>
              {step.ms ? <span className="shrink-0 font-mono text-caption text-ink-muted">{seconds(step.ms)}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}
