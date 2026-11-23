// The campus scene's light follows the time of day in Cairo. Shared by the 3D
// scene (gateScene.js) and the flat drawing (GateIllustration.jsx).

export function cairoHour(date = new Date()) {
  const [hours, minutes] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(date)
    .split(':')
    .map(Number)
  return hours + minutes / 60
}

// Keyframes through the day: sky colour, sun and fill light, lamps and lit
// windows (0 off .. 1 on).
const KEYS = [
  { hour: 0, sky: '#0d0f14', sun: 0.05, hemi: 0.22, lamps: 1 },
  { hour: 5, sky: '#141821', sun: 0.08, hemi: 0.25, lamps: 1 },
  { hour: 6.5, sky: '#d9b9a3', sun: 0.6, hemi: 0.45, lamps: 0.6 },
  { hour: 8, sky: '#cdd5de', sun: 1.15, hemi: 0.7, lamps: 0 },
  { hour: 16, sky: '#cbd3dc', sun: 1.1, hemi: 0.7, lamps: 0 },
  { hour: 17.75, sky: '#c98b6b', sun: 0.6, hemi: 0.45, lamps: 0.5 },
  { hour: 19.25, sky: '#1a1d26', sun: 0.1, hemi: 0.26, lamps: 1 },
  { hour: 24, sky: '#0d0f14', sun: 0.05, hemi: 0.22, lamps: 1 },
]

const toRgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const toHex = (rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`

// { sky: '#rrggbb', sun, hemi, lamps } for an hour from 0 to 24.
export function lightingAt(hour) {
  let a = KEYS[0]
  let b = KEYS[KEYS.length - 1]
  for (let index = 0; index < KEYS.length - 1; index++) {
    if (hour >= KEYS[index].hour && hour <= KEYS[index + 1].hour) {
      a = KEYS[index]
      b = KEYS[index + 1]
      break
    }
  }
  const t = (hour - a.hour) / Math.max(0.0001, b.hour - a.hour)
  const mix = (x, y) => x + (y - x) * t
  const [from, to] = [toRgb(a.sky), toRgb(b.sky)]
  return { sky: toHex(from.map((value, index) => mix(value, to[index]))), sun: mix(a.sun, b.sun), hemi: mix(a.hemi, b.hemi), lamps: mix(a.lamps, b.lamps) }
}
