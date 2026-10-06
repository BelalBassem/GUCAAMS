import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { useToast } from '../../hooks/useToast.js'
import { formatDate, plural } from '../../utils/formatters.js'
import { SEASONS, TERM_STATUS, statusOptions } from '../../utils/statuses.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// The backend has GET/POST /terms and PATCH /terms/:id (Belal). getTerms
// already exists in offeringService.js; createTerm and updateTerm do not
// (frontend: Omar). Once they exist, delete this block, import getTerms,
// createTerm and updateTerm from the service, and change QUERY_KEY to ['terms']
// so the offering and template pages refresh too. Nothing else changes.
//
// Server: POST /terms, PATCH /terms/:id
//   Request:  { name ('Winter 2026'), registrationStart, registrationEnd, advisingStart,
//               advisingEnd, scheduleSwapStart, scheduleSwapEnd } (dates as YYYY-MM-DD)
//   Response: { term }
//   Errors:   400 a window ends before it starts (message names the window); 409 a term with this name already exists
// Shape this page expects (same as getTerms): { id, name, active, ...the six dates }
// ---------------------------------------------------------------------------
const MOCK_KEY = 'mock.terms'

const MOCK_SEED = [
  { id: 'term-w26', name: 'Winter 2026', registrationStart: '2026-09-20', registrationEnd: '2026-10-10', advisingStart: '2026-09-27', advisingEnd: '2026-10-22', scheduleSwapStart: '2026-10-11', scheduleSwapEnd: '2026-10-25' },
  { id: 'term-sp27', name: 'Spring 2027', registrationStart: '2027-01-24', registrationEnd: '2027-02-12', advisingStart: '2027-01-31', advisingEnd: '2027-02-19', scheduleSwapStart: '2027-02-13', scheduleSwapEnd: '2027-02-26' },
  { id: 'term-su26', name: 'Summer 2026', registrationStart: '2026-06-14', registrationEnd: '2026-06-25', advisingStart: '2026-06-16', advisingEnd: '2026-06-28', scheduleSwapStart: '2026-06-26', scheduleSwapEnd: '2026-07-02' },
  { id: 'term-sp26', name: 'Spring 2026', registrationStart: '2026-01-25', registrationEnd: '2026-02-13', advisingStart: '2026-02-01', advisingEnd: '2026-02-20', scheduleSwapStart: '2026-02-14', scheduleSwapEnd: '2026-02-27' },
]

function loadMock() {
  try {
    const stored = sessionStorage.getItem(MOCK_KEY)
    if (stored) return JSON.parse(stored)
  } catch {
    // Storage unavailable: fall back to the seed.
  }
  return MOCK_SEED
}

function saveMock(list) {
  try {
    sessionStorage.setItem(MOCK_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable: the change lasts until the next read.
  }
}

const wait = (data) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 350))
const refuse = (message, status) =>
  new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(message), { status, fieldErrors: {} })), 350))

// The same "active" rule as offeringService's toTerm.
function withActive(term) {
  const starts = [term.registrationStart, term.advisingStart, term.scheduleSwapStart].map((d) => new Date(d).getTime())
  const ends = [term.registrationEnd, term.advisingEnd, term.scheduleSwapEnd].map((d) => new Date(`${d}T23:59:59`).getTime())
  const now = Date.now()
  return { ...term, active: now >= Math.min(...starts) && now <= Math.max(...ends) }
}

function getTerms() {
  const terms = loadMock()
    .map(withActive)
    .sort((a, b) => new Date(b.registrationStart) - new Date(a.registrationStart))
  return wait({ terms })
}

function checkWindows(values) {
  for (const [start, end, label] of [
    ['registrationStart', 'registrationEnd', 'Registration'],
    ['advisingStart', 'advisingEnd', 'Advising'],
    ['scheduleSwapStart', 'scheduleSwapEnd', 'Schedule swap'],
  ]) {
    if (values[start] > values[end]) return `${label} end must be on or after its start`
  }
  return null
}

function createTerm(values) {
  const list = loadMock()
  if (list.some((term) => term.name === values.name)) return refuse('A term with this name already exists', 409)
  const invalid = checkWindows(values)
  if (invalid) return refuse(invalid, 400)
  const term = { id: `term-${Date.now()}`, ...values }
  saveMock([...list, term])
  return wait({ term: withActive(term) })
}

function updateTerm(id, values) {
  const list = loadMock()
  if (list.some((term) => term.id !== id && term.name === values.name)) return refuse('A term with this name already exists', 409)
  const invalid = checkWindows(values)
  if (invalid) return refuse(invalid, 400)
  const next = list.map((term) => (term.id === id ? { ...term, ...values } : term))
  saveMock(next)
  return wait({ term: withActive(next.find((term) => term.id === id)) })
}
// --------------------------- end of temporary mock ---------------------------

const QUERY_KEY = ['mock', 'terms']
const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Academic Terms' }]
const PAGE_SIZE = 10

const WINDOWS = [
  { key: 'registration', label: 'Registration', column: 'Registration', start: 'registrationStart', end: 'registrationEnd', help: 'Students register for the term.' },
  { key: 'advising', label: 'Advising', column: 'Advising (deadline)', start: 'advisingStart', end: 'advisingEnd', help: 'Advisors prepare advising students’ schedules. The end is the advising deadline.' },
  { key: 'swap', label: 'Schedule swap', column: 'Schedule swap (deadline)', start: 'scheduleSwapStart', end: 'scheduleSwapEnd', help: 'Normal students may request a whole-schedule swap. The end is the swap deadline.' },
]

const DATE_FIELDS = WINDOWS.flatMap((w) => [w.start, w.end])
const EMPTY_FORM = { season: '', year: '', ...Object.fromEntries(DATE_FIELDS.map((field) => [field, ''])) }

// YYYY-MM-DD for <input type="date">, from an ISO date or date-time.
const toInputDate = (value) => (value ? String(value).slice(0, 10) : '')

function statusOf(term) {
  if (term.active) return TERM_STATUS.ACTIVE_TERM
  return new Date(term.registrationStart) > new Date() ? TERM_STATUS.UPCOMING : TERM_STATUS.CLOSED
}

// "Sun 20 Sep – Sat 10 Oct 2026"; the year is written once when both dates share it.
function formatRange(start, end) {
  const from = formatDate(start)
  const to = formatDate(end)
  const sameYear = from.slice(-4) === to.slice(-4)
  return `${sameYear ? from.slice(0, -5) : from} – ${to}`
}

function formFromTerm(term) {
  const [season = '', year = ''] = term.name.split(' ')
  const knownSeason = SEASONS.find((s) => s.label === season)
  return {
    season: knownSeason?.value ?? '',
    year,
    ...Object.fromEntries(DATE_FIELDS.map((field) => [field, toInputDate(term[field])])),
  }
}

function termName(form) {
  const season = SEASONS.find((s) => s.value === form.season)
  return season && form.year ? `${season.label} ${form.year}` : ''
}

// Inline checks before anything is sent. Returns { field: 'message' }.
function validate(form) {
  const errors = {}
  if (!form.season) errors.season = 'Choose the season.'
  if (!form.year) errors.year = 'Enter the academic year, for example 2026.'
  else if (!/^\d{4}$/.test(form.year) || Number(form.year) < 2000 || Number(form.year) > 2100) errors.year = 'Enter a four-digit year between 2000 and 2100.'
  for (const w of WINDOWS) {
    if (!form[w.start]) errors[w.start] = `Choose the ${w.label.toLowerCase()} start date.`
    if (!form[w.end]) errors[w.end] = `Choose the ${w.label.toLowerCase()} end date.`
    else if (form[w.start] && form[w.end] < form[w.start]) errors[w.end] = `${w.label} must end on or after it starts (${formatDate(form[w.start])}). Pick a later end date.`
  }
  return errors
}

// Create or edit one term in a dialog. term is null when creating.
function TermDialog({ term, onClose }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => (term ? formFromTerm(term) : EMPTY_FORM))
  const [touched, setTouched] = useState({})

  const save = useMutation({
    mutationFn: (values) => (term ? updateTerm(term.id, values) : createTerm(values)),
    onSuccess: ({ term: saved }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      toast.success(term ? 'Term saved' : 'Term created', { description: saved.name })
      onClose()
    },
  })

  const errors = validate(form)
  const shown = (field) => (touched[field] ? errors[field] : undefined)
  const change = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }))
    save.reset()
  }
  const blur = (field) => () => setTouched((current) => ({ ...current, [field]: true }))

  const submit = (event) => {
    event.preventDefault()
    setTouched(Object.fromEntries(Object.keys(EMPTY_FORM).map((field) => [field, true])))
    if (Object.keys(errors).length > 0) return
    save.mutate({ name: termName(form), ...Object.fromEntries(DATE_FIELDS.map((field) => [field, form[field]])) })
  }

  // A duplicate name belongs next to the season and year.
  const duplicate = save.error?.status === 409

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      busy={save.isPending}
      title={term ? `Edit ${term.name}` : 'New academic term'}
      description="Each window ends on or after it starts."
      footer={
        <>
          <Button disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="term-form" variant="primary" loading={save.isPending}>
            {term ? 'Save term' : 'Create term'}
          </Button>
        </>
      }
    >
      <form id="term-form" noValidate className="flex flex-col gap-5" onSubmit={submit}>
        {save.error && !duplicate ? (
          <Alert tone="danger" title={term ? "Couldn't save the term." : "Couldn't create the term."}>
            {save.error.message}
          </Alert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Season" required error={shown('season') ?? (duplicate ? save.error.message : undefined)}>
            {(props) => <Select {...props} placeholder="Choose a season" options={SEASONS} value={form.season} onChange={change('season')} onBlur={blur('season')} />}
          </Field>
          <Field label="Academic year" required help={termName(form) ? `The term will be called ${termName(form)}.` : undefined} error={shown('year')}>
            {(props) => <Input {...props} mono inputMode="numeric" maxLength={4} placeholder="2026" value={form.year} onChange={change('year')} onBlur={blur('year')} />}
          </Field>
        </div>

        {WINDOWS.map((w) => (
          <fieldset key={w.key} className="flex flex-col gap-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-small font-semibold text-ink-strong">{w.label}</legend>
            <p className="-mt-1 text-small text-ink-muted">{w.help}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts" required error={shown(w.start)}>
                {(props) => <Input {...props} type="date" value={form[w.start]} onChange={change(w.start)} onBlur={blur(w.start)} />}
              </Field>
              <Field label="Ends" required error={shown(w.end)}>
                {(props) => <Input {...props} type="date" min={form[w.start] || undefined} value={form[w.end]} onChange={change(w.end)} onBlur={blur(w.end)} />}
              </Field>
            </div>
          </fieldset>
        ))}
      </form>
    </Modal>
  )
}

// Academic Terms (reqs 16, 17): list, create and edit terms and their
// registration, advising and schedule-swap windows. Administrator only.
export default function TermsPage() {
  // Search, filter and page live in the URL, so a refresh keeps them.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'registration', direction: 'desc' })
  // null: closed; { term: null }: creating; { term }: editing.
  const [dialog, setDialog] = useState(null)

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getTerms })

  const setParam = (key, value) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        if (key !== 'page') next.delete('page')
        return next
      },
      { replace: true },
    )

  const search = params.get('q') ?? ''
  const values = { status: params.get('status') ?? '' }
  const all = (data?.terms ?? []).map((term) => ({ ...term, status: statusOf(term) }))
  const needle = search.trim().toLowerCase()
  const direction = sort.direction === 'asc' ? 1 : -1
  const matching = all
    .filter((term) => !needle || term.name.toLowerCase().includes(needle))
    .filter((term) => !values.status || term.status === values.status)
    .sort((a, b) => (sort.key === 'name' ? a.name.localeCompare(b.name) : new Date(a.registrationStart) - new Date(b.registrationStart)) * direction)
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const filtered = Boolean(needle || values.status)
  const active = all.find((term) => term.status === TERM_STATUS.ACTIVE_TERM)

  const clearFilters = () => setParams({}, { replace: true })

  const columns = [
    {
      key: 'name',
      header: 'Term',
      sortable: true,
      render: (term) => (
        <span className="flex items-center gap-2.5 py-2">
          <span className="font-medium text-ink-strong">{term.name}</span>
          <StatusBadge status={term.status} />
        </span>
      ),
    },
    ...WINDOWS.map((w) => ({
      key: w.key,
      header: w.column,
      sortable: w.key === 'registration',
      render: (term) => formatRange(term[w.start], term[w.end]),
    })),
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '90px',
      render: (term) => (
        <Button size="sm" icon="edit" onClick={() => setDialog({ term })}>
          Edit
        </Button>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Academic Terms"
        meta={[data ? plural(all.length, 'term') : null, active ? `${active.name} is active` : data ? 'No term is active today' : null]}
        actions={
          <Button variant="primary" icon="plus" onClick={() => setDialog({ term: null })}>
            New term
          </Button>
        }
      />

      <FilterBar
        search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by term name' }}
        filters={[{ key: 'status', label: 'Status', options: statusOptions(TERM_STATUS) }]}
        values={values}
        onChange={setParam}
        onClear={clearFilters}
      />

      <DataTable
        caption="Academic terms with their registration, advising and schedule-swap windows"
        columns={columns}
        rows={rows}
        loading={isPending}
        error={error}
        errorTitle="Couldn't load the academic terms"
        onRetry={refetch}
        sort={sort}
        onSortChange={setSort}
        page={page}
        pageSize={PAGE_SIZE}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        empty={
          filtered
            ? {
                title: 'No terms match these filters',
                description: 'Try removing the filter or changing the search.',
                action: (
                  <Button size="sm" icon="x" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                ),
              }
            : {
                icon: 'calendar',
                title: 'No academic terms yet',
                description: 'Create the first term and its registration, advising and schedule-swap dates.',
                action: (
                  <Button size="sm" icon="plus" onClick={() => setDialog({ term: null })}>
                    New term
                  </Button>
                ),
              }
        }
      />

      <Alert tone="locked" icon="info" title="A term is active from its first window's start to its last window's end.">
        Course offerings, schedule templates and group assignments are made per term.
      </Alert>

      {dialog ? <TermDialog term={dialog.term} onClose={() => setDialog(null)} /> : null}
    </>
  )
}
