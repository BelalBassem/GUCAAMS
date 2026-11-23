import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Modal from './ui/Modal.jsx'
import Button from './ui/Button.jsx'
import Field from './ui/Field.jsx'
import Checkbox from './ui/Checkbox.jsx'
import Input from './ui/Input.jsx'
import Textarea from './ui/Textarea.jsx'
import Alert from './ui/Alert.jsx'
import ErrorState from './ErrorState.jsx'
import { getExtraHoursOptions, createExtraHoursRequest } from '../services/extraHoursService.js'
import { formatMoney } from '../utils/formatters.js'
import LoadingSection from './LoadingSection.jsx'

export default function ExtraHoursRequestDialog({ draftId, onClose, onCreated }) {
  const client = useQueryClient()
  const [hours, setHours] = useState({})
  const [note, setNote] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [refreshRequired, setRefreshRequired] = useState(false)
  const options = useQuery({ queryKey: ['extra-hours-options', draftId], queryFn: () => getExtraHoursOptions(draftId), retry: false, staleTime: 0 })
  const mutation = useMutation({
    mutationFn: () => createExtraHoursRequest({ draftId, courses: Object.entries(hours).map(([courseId, value]) => ({ courseId, hours: Number(value) })), note: note.trim() }),
    onSuccess: async (request) => {
      await Promise.all(['extra-hours-history', 'extra-hours-options', 'extra-hours-requests', 'advising-builder'].map((name) => client.invalidateQueries({ queryKey: [name] })))
      onCreated?.(request)
      onClose()
    },
    onError: async (error) => {
      if (error.status === 0) setRefreshRequired(true)
      await Promise.all([options.refetch(), client.invalidateQueries({ queryKey: ['extra-hours-history', draftId] })])
    },
  })
  const selected = Object.entries(hours)
  const total = selected.reduce((sum, [, value]) => sum + Number(value || 0), 0)
  const cost = selected.reduce((sum, [id, value]) => sum + Number(value || 0) * (options.data?.courses.find((course) => course.courseId === id)?.pricePerHour ?? 0), 0)
  const invalid = !selected.length ? 'Select at least one course.' : selected.some(([id, value]) => !Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > (options.data?.courses.find((course) => course.courseId === id)?.maxHours ?? 0))
    ? 'Enter whole extra hours within each course’s available limit.' : total > options.data?.remainingRequestableHours ? 'The requested total exceeds the remaining extra-hours allowance.' : null
  const unavailable = refreshRequired ? 'The outcome is uncertain. Close this form and check request history before submitting again.' : options.isFetching ? 'Checking the current allowance.' : options.error ? 'Load the current allowance before submitting.' : options.data?.reason || (options.data?.courses.length === 0 ? 'No unselected eligible courses available.' : null)
  return (
    <Modal open title="Request extra hours" size="lg" onClose={onClose} busy={mutation.isPending}
      description={options.data?.academicTerm?.name}
      footer={<><Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>Cancel</Button><Button variant="primary" loading={mutation.isPending} disabledReason={unavailable} onClick={() => { setAttempted(true); if (!invalid) mutation.mutate() }}>Send request</Button></>}>
      <p className="text-small text-ink-muted">Request only the extra portion of each course. With 30 allowed, 28 selected and a 4-hour course, request 2 extra hours. Approval awaits payment; it does not select courses or reserve seats.</p>
      {options.isPending ? <LoadingSection shape="list" label="Loading eligible courses…" /> : options.error ? <ErrorState error={options.error} onRetry={options.refetch} /> : <>
        <p className="text-small">Standard allowance: <strong>{options.data.standardAllowance ?? 'Unconfigured'}</strong> · Further hours available: <strong>{options.data.remainingRequestableHours}</strong></p>
        {options.data.reason ? <Alert tone="locked">{options.data.reason}</Alert> : null}
        <ul className="divide-y divide-line">
          {options.data.courses.map((course) => <li key={course.courseId} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1"><Checkbox checked={Object.hasOwn(hours, course.courseId)} disabled={!options.data.canRequest || !course.maxHours || mutation.isPending}
              onChange={(event) => setHours((previous) => { const next = { ...previous }; if (event.target.checked) next[course.courseId] = 1; else delete next[course.courseId]; return next })}>
              <span><span className="font-mono">{course.code}</span> · {course.name}</span></Checkbox>
              <p className="mt-1 text-small text-ink-muted">{course.creditHours} course hours · {course.repeated ? 'Repeated' : 'New'} · {formatMoney(course.pricePerHour)} / extra hour · Up to {course.maxHours} extra</p>
            </div>
            {Object.hasOwn(hours, course.courseId) ? <Field label={`Extra hours for ${course.code}`} className="w-40">{(props) => <Input {...props} type="number" min="1" max={course.maxHours} step="1" value={hours[course.courseId]} disabled={mutation.isPending} onChange={(event) => setHours((previous) => ({ ...previous, [course.courseId]: event.target.value }))} />}</Field> : null}
          </li>)}
        </ul>
        {!options.data.courses.length ? <p>No unselected eligible courses available.</p> : null}
      </>}
      <Field label="Advisor note" optional help="Maximum 1,000 characters.">{(props) => <Textarea {...props} rows={3} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} disabled={mutation.isPending} />}</Field>
      <p aria-live="polite" className="font-mono text-small">{total} extra hours · Estimated total {formatMoney(cost)}</p>
      {attempted && invalid ? <Alert tone="danger">{invalid}</Alert> : null}
      {mutation.error ? <Alert tone="danger">{refreshRequired ? 'The outcome is uncertain. Close this form and refresh request history before retrying.' : mutation.error.message}</Alert> : null}
    </Modal>
  )
}
