// Display formats used across the app. See "Formats" in client/CLAUDE.md.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function toDate(value) {
  if (value == null || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

const pad = (n) => String(n).padStart(2, '0')

// "Thu 15 Oct 2026"
export function formatDate(value, fallback = 'Not set') {
  const d = toDate(value)
  if (!d) return fallback
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`
}

// "08:15" (24-hour)
export function formatTime(value, fallback = '') {
  const d = toDate(value)
  if (!d) return fallback
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// "Thu 15 Oct 2026, 14:20"
export function formatDateTime(value, fallback = 'Not set') {
  const d = toDate(value)
  if (!d) return fallback
  return `${formatDate(d)}, ${formatTime(d)}`
}

// "08:15-09:45" from two "HH:mm" strings
export function formatTimeRange(start, end) {
  return `${start}–${end}`
}

// "10 min ago", "3 h ago", "Yesterday, 14:20", then a full date.
export function formatRelative(value, now = new Date()) {
  const d = toDate(value)
  if (!d) return 'Never'
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60 && d.getDate() === now.getDate()) return `${Math.floor(minutes / 60)} h ago`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${formatTime(d)}`
  return formatDate(d)
}

// "EGP 4,800.00"; negative amounts get a minus sign, not brackets.
export function formatMoney(amount, { sign = false } = {}) {
  const value = Number(amount) || 0
  const abs = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const prefix = value < 0 ? '− ' : sign && value > 0 ? '+ ' : ''
  return `${prefix}EGP ${abs}`
}

// "Winter 2026"
export function formatTerm(season, year) {
  if (!season) return ''
  const name = season.charAt(0).toUpperCase() + season.slice(1).toLowerCase()
  return year ? `${name} ${year}` : name
}

// The server stores a major by its full name; tables and filters show the
// programme code. A major that is not listed here is shown by its name.
const MAJOR_CODES = {
  'Computer Science and Engineering': 'CSEN',
  'Digital Media Engineering and Technology': 'DMET',
}

// "CSEN" from "Computer Science and Engineering"
export function majorCode(name) {
  return MAJOR_CODES[name] ?? name ?? ''
}

// "SF" from "Salma Farouk"; titles such as "Dr." are skipped.
export function initials(name = '') {
  return name
    .split(/\s+/)
    .filter((part) => part && !/^(dr|eng|prof)\.?$/i.test(part))
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
}

// A GPA to two decimal places: 3.6957 -> "3.70". Standing is decided by the server on
// the unrounded value.
export function formatGpa(value) {
  const gpa = Number(value)
  return Number.isFinite(gpa) ? gpa.toFixed(2) : String(value)
}

// "1 student", "3 students"
export function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : pluralForm}`
}

// Student IDs look like 64-12345. The exact format is an open point with the backend.
export const STUDENT_ID_PATTERN = /^\d{2}-\d{4,5}$/

// Course codes look like "CSEN 501".
export const COURSE_CODE_PATTERN = /^[A-Z]{3,4} \d{3}$/
