import BrandMark from '../layouts/BrandMark.jsx'
import { initials } from '../utils/formatters.js'

// Code 39, for the barcode of the student ID: one pattern of nine elements
// (bar, space, bar, ...) per character, 1 for a wide element. Characters
// without a pattern are left out of the bars (never of the printed ID).
const CODE39 = {
  0: '000110100', 1: '100100001', 2: '001100001', 3: '101100000', 4: '000110001',
  5: '100110000', 6: '001110000', 7: '000100101', 8: '100100100', 9: '001100100',
  '-': '010000101', '*': '010010100',
}
const NARROW = 1
const WIDE = 2.5

function barcode(text) {
  const characters = `*${[...String(text ?? '')].filter((character) => CODE39[character]).join('')}*`
  const bars = []
  let x = 0
  for (const character of characters) {
    ;[...CODE39[character]].forEach((wide, index) => {
      const width = wide === '1' ? WIDE : NARROW
      if (index % 2 === 0) bars.push({ x, width })
      x += width
    })
    x += NARROW
  }
  return { bars, width: x - NARROW }
}

// Pointer position over the card, -0.5 to 0.5, for the tilt (CSS .id-card).
function tilt(event) {
  if (event.pointerType !== 'mouse') return
  const box = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--tilt-x', ((event.clientX - box.left) / box.width - 0.5).toFixed(3))
  event.currentTarget.style.setProperty('--tilt-y', ((event.clientY - box.top) / box.height - 0.5).toFixed(3))
}
function untilt(event) {
  event.currentTarget.style.removeProperty('--tilt-x')
  event.currentTarget.style.removeProperty('--tilt-y')
}

/**
 * The student's profile as a GUC student ID card (idea 2), front only, laid out
 * like the real card: the university's name, the student's name and studies
 * and a barcode on the left; the photo (initials, as the app has no photo) and
 * "Student Identity Card" on the right. ID-1 proportions (85.6 x 54 mm).
 * Only data from GET /users/me; no date of birth or card number. The app's own
 * brand mark stands in for the university's logo. It tilts toward the mouse
 * (not on touch or with reduced motion). Students only; not in Simple view.
 *
 * profile: { fullName, studentId, major, semester }
 */
export default function IdCard({ profile, className }) {
  const code = barcode(profile.studentId)
  return (
    <figure
      aria-label={`Student identity card of ${profile.fullName}`}
      onPointerMove={tilt}
      onPointerLeave={untilt}
      className={`id-card m-0 grid aspect-[85.6/54] w-full max-w-[26rem] grid-cols-[minmax(0,1fr)_30%] overflow-hidden rounded-[15px] border border-line bg-surface text-ink-strong shadow-md ${className ?? ''}`}
    >
      <div className="flex min-w-0 flex-col px-[5%] pb-[4%] pt-[5%]">
        <div className="flex items-center gap-2">
          <BrandMark light />
          <div className="flex min-w-0 flex-col">
            <span className="text-[22px] leading-5 font-semibold tracking-wider text-graphite-900">GUC</span>
            <span className="truncate text-[8.5px] leading-3 text-ink-muted">German University in Cairo</span>
            <span lang="ar" dir="rtl" className="truncate text-left text-[8.5px] leading-3 text-ink-muted">
              الجامعة الألمانية بالقاهرة
            </span>
          </div>
        </div>
        <figcaption className="mt-[5%] flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[15px] leading-5 font-bold">{profile.fullName}</span>
          <span className="truncate text-[13px] leading-4.5 text-ink">{profile.major || 'Major not set'}</span>
          {profile.semester ? <span className="text-[13px] leading-4.5 text-ink">Semester {profile.semester}</span> : null}
          <span className="font-mono text-[13px] leading-4.5 text-ink">{profile.studentId}</span>
        </figcaption>
        {code.bars.length > 2 ? (
          <svg aria-hidden="true" viewBox={`0 0 ${code.width} 10`} preserveAspectRatio="none" className="mt-auto block h-[14%] w-[88%]">
            {code.bars.map((bar) => (
              <rect key={bar.x} x={bar.x} width={bar.width} height="10" fill="var(--color-graphite-900)" />
            ))}
          </svg>
        ) : null}
      </div>
      <div className="flex flex-col items-center justify-center gap-[7%] border-l border-line-strong px-[7%] py-[6%]">
        <span aria-hidden="true" className="flex aspect-[3/4] w-full items-center justify-center bg-surface-muted text-[26px] font-semibold text-graphite-600">
          {initials(profile.fullName)}
        </span>
        <span className="text-center font-serif text-[12.5px] leading-4 text-ink-strong">
          Student
          <br />
          Identity Card
        </span>
      </div>
    </figure>
  )
}
