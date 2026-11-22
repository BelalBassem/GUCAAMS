import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getTerms } from '../../services/offeringService.js'
import { createTerm, setTermActive, updateTerm } from '../../services/termService.js'
import { formatDate, plural } from '../../utils/formatters.js'
import { TERM_SEASONS, TERM_STATUS, statusOptions } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

// Shared with the offering and template pages, so they refresh after a save.
const QUERY_KEY = ['terms']
const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Academic Terms' }]

// The term itself, then the three periods that must fall inside it.
const WINDOWS = [
  { key: 'term', label: 'Term', start: 'termStart', end: 'termEnd', startLabel: 'Term start', endLabel: 'Term end', help: 'The whole term. Teaching, advising and schedule swap must fall inside it.' },
  { key: 'teaching', label: 'Teaching', start: 'teachingStart', end: 'teachingEnd', startLabel: 'Teaching start', endLabel: 'Teaching end', help: 'The first and last day of classes.' },
  { key: 'advising', label: 'Advising', start: 'advisingStart', end: 'advisingEnd', startLabel: 'Advising opens', endLabel: 'Advising deadline', help: 'Advisors prepare advising students’ schedules. Advising actions are blocked after the deadline.' },
  { key: 'swap', label: 'Schedule swap', start: 'scheduleSwapStart', end: 'scheduleSwapEnd', startLabel: 'Swap opens', endLabel: 'Swap deadline', help: 'Normal students may request a whole-schedule swap. Requests are blocked after the deadline.' },
]

const DATE_FIELDS = WINDOWS.flatMap((w) => [w.start, w.end])
const EMPTY_FORM = { season: '', year: '', ...Object.fromEntries(DATE_FIELDS.map((field) => [field, ''])) }

// YYYY-MM-DD for <input type="date">, from an ISO date or date-time.
const toInputDate = (value) => (value ? String(value).slice(0, 10) : '')

function statusOf(term) {
  if (term.active) return TERM_STATUS.ACTIVE_TERM
  const today = toInputDate(new Date().toISOString())
  if (toInputDate(term.termStart) > today) return TERM_STATUS.UPCOMING
  return toInputDate(term.termEnd) < today ? TERM_STATUS.CLOSED : TERM_STATUS.NOT_ACTIVE
}

// "Sun 20 Sep – Sat 10 Oct 2026"; the year is written once when both dates share it.
function formatRange(start, end) {
  const from = formatDate(start)
  const to = formatDate(end)
  const sameYear = from.slice(-4) === to.slice(-4)
  return `${sameYear ? from.slice(0, -5) : from} – ${to}`
}

function formFromTerm(term) {
  return {
    season: term.season,
    year: term.year,
    ...Object.fromEntries(DATE_FIELDS.map((field) => [field, toInputDate(term[field])])),
  }
}

// The season and the year: "Winter 2027", "Summer Round 1 2027", "Spring Makeup 2028".
function termName(form) {
  const season = TERM_SEASONS.find((s) => s.value === form.season)
  return season && /^\d{4}$/.test(form.year) ? `${season.label} ${form.year}` : ''
}

// Inline checks before anything is sent. Returns { field: 'message' }.
function validate(form) {
  const errors = {}
  if (!form.season) errors.season = 'Choose the season.'
  if (!form.year) errors.year = 'Enter the year, for example 2027.'
  else if (!/^\d{4}$/.test(form.year) || Number(form.year) < 2000 || Number(form.year) > 2100) errors.year = 'Enter a four-digit year between 2000 and 2100.'
  for (const w of WINDOWS) {
    if (!form[w.start]) errors[w.start] = 'Choose a date.'
    if (!form[w.end]) errors[w.end] = 'Choose a date.'
    else if (form[w.start] && form[w.end] < form[w.start]) errors[w.end] = `Must be on or after ${formatDate(form[w.start])}. Pick a later date.`
    if (w.key === 'term' || !form.termStart || !form.termEnd || form.termEnd < form.termStart) continue
    const inside = `Must be inside the term (${formatRange(form.termStart, form.termEnd)}).`
    for (const field of [w.start, w.end]) {
      if (!errors[field] && (form[field] < form.termStart || form[field] > form.termEnd)) errors[field] = inside
    }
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
  // The server's rejection of a date shows next to that date.
  const shown = (field) => (touched[field] ? errors[field] : undefined) ?? save.error?.fieldErrors?.[field]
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
  const onField = [...DATE_FIELDS, 'season'].some((field) => save.error?.fieldErrors?.[field])

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      busy={save.isPending}
      title={term ? `Edit ${term.name}` : 'New academic term'}
      description="The term is named by its season and year. Every period must fall inside the term."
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
        {save.error && !duplicate && !onField ? (
          <Alert tone="danger" title={term ? "Couldn't save the term." : "Couldn't create the term."}>
            {save.error.message}
          </Alert>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Season" required error={shown('season') ?? (duplicate ? `${save.error.message}. Choose another season or year, or edit that term.` : undefined)}>
            {(props) => <Select {...props} placeholder="Choose a season" options={TERM_SEASONS} value={form.season} onChange={change('season')} onBlur={blur('season')} />}
          </Field>
          <Field label="Year" required help={termName(form) ? `The term will be called ${termName(form)}.` : 'Four digits, for example 2027.'} error={shown('year')}>
            {(props) => <Input {...props} mono inputMode="numeric" maxLength={4} placeholder="2027" value={form.year} onChange={change('year')} onBlur={blur('year')} />}
          </Field>
        </div>

        {WINDOWS.map((w) => (
          <fieldset key={w.key} className="flex flex-col gap-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-small font-semibold text-ink-strong">{w.label}</legend>
            <p className="-mt-1 text-small text-ink-muted">{w.help}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={w.startLabel} required error={shown(w.start)}>
                {(props) => <Input {...props} type="date" min={w.key === 'term' ? undefined : form.termStart || undefined} max={w.key === 'term' ? undefined : form.termEnd || undefined} value={form[w.start]} onChange={change(w.start)} onBlur={blur(w.start)} />}
              </Field>
              <Field label={w.endLabel} required error={shown(w.end)}>
                {(props) => <Input {...props} type="date" min={form[w.start] || undefined} max={w.key === 'term' ? undefined : form.termEnd || undefined} value={form[w.end]} onChange={change(w.end)} onBlur={blur(w.end)} />}
              </Field>
            </div>
          </fieldset>
        ))}
      </form>
    </Modal>
  )
}

// Academic Terms (reqs 16, 17): list, create and edit terms with their term
// and teaching dates and their advising and schedule-swap deadlines, and choose
// the active term. Administrator only.
export default function TermsPage() {
  const [pageSize, tableRef] = useTablePageSize()
  // Search, filter and page live in the URL, so a refresh keeps them.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'term', direction: 'desc' })
  // null: closed; { term: null }: creating; { term }: editing.
  const [dialog, setDialog] = useState(null)
  // The term being switched on or off, while the admin confirms.
  const [switching, setSwitching] = useState(null)
  const toast = useToast()
  const queryClient = useQueryClient()

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getTerms })

  const activate = useMutation({
    mutationFn: (term) => setTermActive(term.id, !term.active),
    onSuccess: ({ term }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      setSwitching(null)
      toast.success(term.active ? 'Term set as active' : 'Term deactivated', { description: term.name })
    },
    // A refusal is explained inside the dialog.
  })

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
    .sort((a, b) => (sort.key === 'name' ? a.name.localeCompare(b.name) : new Date(a.termStart) - new Date(b.termStart)) * direction)
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * pageSize, page * pageSize)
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
    { key: 'term', header: 'Term dates', sortable: true, render: (term) => formatRange(term.termStart, term.termEnd) },
    { key: 'teaching', header: 'Teaching', render: (term) => formatRange(term.teachingStart, term.teachingEnd) },
    { key: 'advising', header: 'Advising deadline', render: (term) => formatDate(term.advisingEnd) },
    { key: 'swap', header: 'Swap deadline', render: (term) => formatDate(term.scheduleSwapEnd) },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '210px',
      render: (term) => (
        <span className="inline-flex gap-1.5">
          <Button
            size="sm"
            onClick={() => {
              activate.reset()
              setSwitching(term)
            }}
          >
            {term.active ? 'Deactivate' : 'Set active'}
          </Button>
          <Button size="sm" icon="edit" onClick={() => setDialog({ term })}>
            Edit
          </Button>
        </span>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Academic Terms"
        meta={[data ? plural(all.length, 'term') : null, active ? `${active.name} is active` : data ? 'No term is active' : null]}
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
        caption="Academic terms with their term and teaching dates and their advising and swap deadlines"
        columns={columns}
        rows={rows}
        loading={isPending}
        error={error}
        errorTitle="Couldn't load the academic terms"
        onRetry={refetch}
        sort={sort}
        onSortChange={setSort}
        page={page}
        ref={tableRef}
        pageSize={pageSize}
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
                description: 'Create the first term with its term and teaching dates and its advising and swap deadlines.',
                action: (
                  <Button size="sm" icon="plus" onClick={() => setDialog({ term: null })}>
                    New term
                  </Button>
                ),
              }
        }
      />

      <Alert tone="locked" icon="info" title="One term is active at a time.">
        Setting a term active deactivates the current one. A new term starts not active. Course offerings, schedule templates and group assignments are made per term.
      </Alert>

      {dialog ? <TermDialog term={dialog.term} onClose={() => setDialog(null)} /> : null}

      <ConfirmDialog
        open={Boolean(switching)}
        tone="default"
        icon="calendar"
        title={switching ? (switching.active ? `Deactivate ${switching.name}?` : `Set ${switching.name} as the active term?`) : ''}
        description={
          switching?.active
            ? 'No term will be active until you set one.'
            : active
              ? `${active.name} is active now and will be deactivated.`
              : 'No term is active now.'
        }
        confirmLabel={switching?.active ? 'Deactivate term' : 'Set active'}
        loading={activate.isPending}
        error={activate.error ? `Couldn't change the active term. ${activate.error.message}` : undefined}
        onCancel={() => setSwitching(null)}
        onConfirm={() => activate.mutate(switching)}
      />
    </>
  )
}
