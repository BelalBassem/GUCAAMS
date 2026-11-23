import { useEffect, useId, useRef, useState } from 'react'
import { isSimpleView, useSimpleView } from '../../context/simpleView.js'

// Vessel geometry, in viewBox units.
const W = 220
const H = 236
const X0 = 20
const X1 = 104
const Y0 = 10
const Y1 = 226
const reducedMotion = () => isSimpleView() || window.matchMedia('(prefers-reduced-motion: reduce)').matches

// A number that counts to its new value (about 400 ms) when it changes. The
// first value shows as is. State changes only from animation frames.
function CountUp({ value }) {
  const [counting, setCounting] = useState(null)
  const last = useRef(value)
  useEffect(() => {
    const start = last.current
    last.current = value
    if (typeof value !== 'number' || typeof start !== 'number' || start === value || reducedMotion()) return undefined
    const t0 = performance.now()
    let frame = 0
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 420)
      setCounting(p < 1 ? Math.round(start + (value - start) * (1 - (1 - p) ** 3)) : null)
      if (p < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      setCounting(null)
    }
  }, [value])
  return counting ?? value ?? 'Unconfigured'
}

// The level eases to the server's new total, with one short ripple on top that
// settles. Between changes nothing moves.
function useLevel(target) {
  const [moving, setMoving] = useState(null)
  const shown = useRef(target)
  useEffect(() => {
    const from = shown.current
    if (from === target || reducedMotion()) {
      shown.current = target
      return undefined
    }
    const t0 = performance.now()
    let frame = 0
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 520)
      const settle = Math.min(1, (now - t0) / 1100)
      shown.current = from + (target - from) * (1 - (1 - p) ** 3)
      setMoving(settle < 1 ? { value: shown.current, ripple: 3.5 * (1 - settle), phase: now / 160 } : null)
      if (settle < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      shown.current = target
      setMoving(null)
    }
  }, [target])
  return moving ?? { value: target, ripple: 0, phase: 0 }
}

/**
 * The builder's credit hours as a vessel marked with the student's own limits
 * (idea 8), above the same six numbers as text.
 *
 * credit: the server's creditHours { selected, standard, base, allowed, extra,
 *   unpaidExtra, remaining } (config/advisingEligibility.js creditSummary).
 * bachelor: a bachelor-project term, where only funded extra hours count.
 *
 * Graphite fills up to the allowance, hatched ember is paid extra hours, and
 * crimson is anything over what is allowed. It shows only what the server
 * returned, so the level moves only after the server confirmed a change.
 * In Simple view (context/simpleView.js) it is only the numbers, as before
 * the gauge, and nothing counts or moves.
 */
export default function CreditGauge({ credit, bachelor = false }) {
  const patternId = useId()
  const clipId = useId()
  // base is the student's own allowance (lower on probation); older responses send only standard.
  const baseAllowance = credit?.base ?? credit?.standard
  const configured = credit && credit.allowed != null && baseAllowance != null
  const selected = credit?.selected ?? 0
  const level = useLevel(selected)
  const simple = useSimpleView()

  const numbers = credit ? (
    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-small">
      {[
        ['Selected', credit.selected],
        ['Standard', credit.standard],
        ['Currently allowed', credit.allowed],
        ['Activated extra', credit.extra],
        ['Approved, awaiting payment', credit.unpaidExtra ?? 0],
        ['Remaining', credit.remaining],
      ].map(([label, value]) => (
        <div key={label}>
          <dt className="text-ink-muted">{label}</dt>
          <dd className="font-mono text-section font-semibold">
            <CountUp value={value} />
          </dd>
        </div>
      ))}
    </dl>
  ) : null
  if (!configured) return numbers
  const overBy = selected - credit.allowed
  const overNote =
    overBy > 0 ? (
      <p className="mt-2 rounded-md bg-crimson-50 px-3 py-2 text-small text-crimson-ink">
        {overBy} {overBy === 1 ? 'hour' : 'hours'} over the {credit.allowed} allowed.
      </p>
    ) : null
  if (simple) {
    return (
      <div>
        {overNote}
        {numbers}
      </div>
    )
  }

  // In a bachelor-project term the allowance is 0: every hour is funded extra.
  const allowance = bachelor ? 0 : baseAllowance
  const allowed = credit.allowed
  const max = Math.max(34, allowed, selected) + 2
  const perHour = (Y1 - Y0) / max
  const y = (hours) => Y1 - hours * perHour
  const value = level.value
  const base = Math.min(value, allowance)
  const extra = Math.max(0, Math.min(value, allowed) - allowance)
  const over = Math.max(0, value - allowed)
  const surface = over > 0 ? 'var(--color-crimson-600)' : extra > 0 ? `url(#${patternId})` : 'var(--color-graphite-600)'
  const width = X1 - X0
  let wave = ''
  if (level.ripple > 0.05 && value > 0) {
    const top = y(value)
    wave = `M${X0} ${top}`
    for (let x = X0; x <= X1; x += 6) wave += ` L${x} ${top + Math.sin(x / 14 + level.phase) * level.ripple}`
    wave += ` L${X1} ${top + 6} L${X0} ${top + 6} Z`
  }
  // A dashed line across the vessel with its name beside it. Two close lines
  // keep their names apart: the upper name moves up.
  const gap = y(allowance) - y(allowed)
  const lift = allowed > allowance && gap < 14 ? 14 - gap : 0
  const mark = (hours, name, color, raise = 0) => (
    <g>
      <line x1={X0} x2={X1 + 8} y1={y(hours)} y2={y(hours)} stroke={color} strokeWidth="1.5" strokeDasharray="4 3" />
      <text x={X1 + 13} y={y(hours) + 4 - raise} fontSize="11" fontWeight="600" fill={color}>
        {name} · {hours} h
      </text>
    </g>
  )
  const summary = `${selected} of ${allowed} allowed credit hours selected${overBy > 0 ? `, ${overBy} over the limit` : ''}. Allowance ${allowance}${credit.extra ? `, ${credit.extra} activated extra hours` : ''}.`

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="mt-3 block w-full max-w-60 font-sans">
        <defs>
          <clipPath id={clipId}>
            <rect x={X0} y={Y0} width={width} height={Y1 - Y0} rx="12" />
          </clipPath>
          <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--color-ember-600)" />
            <rect width="2" height="6" fill="var(--color-ember-300)" />
          </pattern>
        </defs>
        <rect x={X0} y={Y0} width={width} height={Y1 - Y0} rx="12" fill="var(--color-surface-sunken)" />
        <g clipPath={`url(#${clipId})`}>
          <rect x={X0} y={y(base)} width={width} height={base * perHour} fill="var(--color-graphite-600)" />
          {extra > 0 ? <rect x={X0} y={y(allowance + extra)} width={width} height={extra * perHour} fill={`url(#${patternId})`} /> : null}
          {over > 0 ? <rect x={X0} y={y(value)} width={width} height={over * perHour} fill="var(--color-crimson-600)" /> : null}
          {wave ? <path d={wave} fill={surface} /> : null}
        </g>
        <rect x={X0} y={Y0} width={width} height={Y1 - Y0} rx="12" fill="none" stroke="var(--color-line-strong)" strokeWidth="2" />
        {Array.from({ length: Math.floor(max / 2) + 1 }, (_, index) => index * 2).map((hours) => (
          <line key={hours} x1={X0 - (hours % 4 ? 4 : 8)} x2={X0} y1={y(hours)} y2={y(hours)} stroke="var(--color-line-strong)" />
        ))}
        {allowance > 0 ? mark(allowance, 'Allowance', 'var(--color-ink-strong)') : null}
        {allowed !== allowance ? mark(allowed, 'With extra', 'var(--color-ember-600)', lift) : null}
      </svg>
      {overNote}
      {numbers}
    </div>
  )
}
