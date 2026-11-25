import { cn } from '../../utils/cn.js'

const SIZE = 132
const STROKE = 12
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/**
 * The builder's credit hours as a ring: the selected hours out of the hours
 * allowed, then the same as three numbers. Extra-hour details live on the
 * Extra Hours tab, not here.
 *
 * credit: the server's creditHours { selected, allowed, remaining, ... }
 *   (config/advisingEligibility.js creditSummary).
 * bachelor: a bachelor-project term, where only funded extra hours are allowed.
 *
 * Graphite fills up to what is allowed; anything over turns the ring crimson.
 * Nothing moves, so it is the same in Simple view.
 */
export default function CreditGauge({ credit, bachelor = false }) {
  if (!credit) return null
  const selected = credit.selected ?? 0
  const allowed = credit.allowed
  const configured = allowed != null
  const over = configured && selected > allowed
  const share = configured ? (allowed > 0 ? Math.min(1, selected / allowed) : selected > 0 ? 1 : 0) : 0
  const remaining = credit.remaining ?? (configured ? Math.max(0, allowed - selected) : null)
  const summary = configured
    ? `${selected} of ${allowed} allowed credit hours selected${over ? `, ${selected - allowed} over the limit` : ''}.`
    : `${selected} credit hours selected. The allowance is not configured.`

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={summary} className="size-33 shrink-0 font-sans">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="var(--color-surface-muted)" strokeWidth={STROKE} />
        {share > 0 ? (
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke={over ? 'var(--color-crimson-600)' : 'var(--color-graphite-900)'}
            strokeWidth={STROKE}
            strokeLinecap={share < 1 ? 'round' : 'butt'}
            strokeDasharray={`${share * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        ) : null}
        {/* "6 h", never a bare number: the numbers below are the ones to read (and to find in tests). */}
        <text x="50%" y="48%" textAnchor="middle" className="fill-ink-strong font-mono text-[26px] font-semibold">
          {`${selected} h`}
        </text>
        <text x="50%" y="66%" textAnchor="middle" className="fill-ink-muted text-[11px]">
          {configured ? `of ${allowed} allowed` : 'selected'}
        </text>
      </svg>
      <div className="flex min-w-0 flex-col gap-2">
        <dl className="grid grid-cols-3 gap-x-4 text-small">
          {[
            ['Selected', selected],
            ['Allowed', configured ? allowed : 'Unconfigured'],
            ['Remaining', remaining ?? 'Unknown'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-ink-muted">{label}</dt>
              <dd className={cn('font-mono text-section font-semibold', label === 'Remaining' && over ? 'text-crimson-ink' : 'text-ink-strong')}>{value}</dd>
            </div>
          ))}
        </dl>
        {over ? (
          <p className="rounded-md bg-crimson-50 px-3 py-2 text-small text-crimson-ink">
            {selected - allowed} {selected - allowed === 1 ? 'hour' : 'hours'} over the {allowed} allowed.
          </p>
        ) : null}
        {bachelor ? <p className="text-caption text-ink-muted">Bachelor-project term: only funded extra hours are allowed.</p> : null}
      </div>
    </div>
  )
}
