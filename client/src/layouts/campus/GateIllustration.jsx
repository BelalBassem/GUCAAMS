import { lightingAt } from './campusTime.js'

const FONT = '"Geist Variable", Geist, sans-serif'

// A building: façade, window grid (lit at night) and its letter plaque.
function Building({ x, y, w, h, letter, lit }) {
  const cols = Math.floor((w - 20) / 26)
  const rows = Math.floor((h - 60) / 34)
  const windows = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const on = lit && (r * 7 + c * 13 + x) % 5 !== 0
      windows.push(<rect key={`${r}-${c}`} x={x + 14 + c * 26} y={y + 40 + r * 34} width="14" height="18" rx="2" fill={on ? '#ffd29a' : '#3a3d43'} />)
    }
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={lit ? '#2b2e35' : '#b8bcc4'} />
      {windows}
      <rect x={x + w / 2 - 22} y={y + 6} width="44" height="30" rx="4" fill="#18191b" />
      <text x={x + w / 2} y={y + 29} textAnchor="middle" fontFamily={FONT} fontWeight="700" fontSize="22" fill="#e9eaed">
        {letter}
      </text>
    </g>
  )
}

/**
 * The campus gate as a flat drawing: shown while the 3D scene loads, when the
 * browser has no WebGL, and for users who prefer reduced motion. The sky and
 * the lights follow the hour, like the 3D scene. view 'inside' (the hub's
 * background) leaves out the gate, walls and booth: the campus past the gate.
 */
export default function GateIllustration({ hour, view = 'gate', className }) {
  const light = lightingAt(hour)
  const lit = light.lamps > 0.3
  const bars = []
  for (let x = 616; x <= 984; x += 22) bars.push(<rect key={x} x={x} y="470" width="7" height="250" fill="#2e2f33" />)

  return (
    <svg viewBox="0 0 1600 820" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={className}>
      <rect width="1600" height="820" fill={light.sky} />
      <Building x={170} y={250} w={250} h={330} letter="A" lit={lit} />
      <Building x={470} y={170} w={230} h={410} letter="B" lit={lit} />
      <Building x={930} y={130} w={260} h={450} letter="C" lit={lit} />
      <Building x={1230} y={230} w={240} h={350} letter="D" lit={lit} />
      <Building x={700} y={320} w={230} h={260} letter="H" lit={lit} />
      <rect x="0" y="560" width="1600" height="260" fill={lit ? '#24262b' : '#8a8d94'} />
      <path d="M690 820 L760 560 L840 560 L910 820Z" fill={lit ? '#33363c' : '#a3a6ad'} />
      {view === 'inside' ? null : (
        <>
          <rect x="0" y="560" width="520" height="150" fill={lit ? '#3a3d43' : '#c3c6cc'} />
          <rect x="1080" y="560" width="520" height="150" fill={lit ? '#3a3d43' : '#c3c6cc'} />
          <rect x="500" y="300" width="110" height="420" fill="#c9ccd2" />
          <rect x="990" y="300" width="110" height="420" fill="#c9ccd2" />
          <rect x="485" y="285" width="140" height="22" fill="#a9adb5" />
          <rect x="975" y="285" width="140" height="22" fill="#a9adb5" />
          <rect x="470" y="210" width="660" height="80" fill="#222326" />
          <text x="800" y="262" textAnchor="middle" fontFamily={FONT} fontWeight="600" fontSize="30" letterSpacing="9" fill="#e9eaed">
            GERMAN UNIVERSITY IN CAIRO
          </text>
          <rect x="725" y="140" width="150" height="72" rx="6" fill="#18191b" />
          <text x="800" y="193" textAnchor="middle" fontFamily={FONT} fontWeight="700" fontSize="48" fill="#e0622a">
            GUC
          </text>
          {bars}
          <rect x="610" y="470" width="380" height="9" fill="#2e2f33" />
          <rect x="610" y="590" width="380" height="7" fill="#c2410c" />
          <rect x="610" y="712" width="380" height="9" fill="#2e2f33" />
          <rect x="250" y="560" width="170" height="190" fill="#d9dbdf" />
          <rect x="235" y="545" width="200" height="20" fill="#222326" />
          <rect x="280" y="600" width="110" height="64" rx="3" fill={lit ? '#ffc98a' : '#2b2e35'} />
          <text x="335" y="590" textAnchor="middle" fontFamily={FONT} fontWeight="600" fontSize="15" fill="#18191b">
            SECURITY
          </text>
        </>
      )}
    </svg>
  )
}
