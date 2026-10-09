import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import PageHeader from '../../components/PageHeader.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import ElectiveProgress from '../../components/ElectiveProgress.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Card from '../../components/ui/Card.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { getMyElectiveDeclaration, saveMyElectiveDeclaration, dropMyElective } from '../../services/electiveService.js'
import { useToast } from '../../hooks/useToast.js'

const STATES = {
  NO_ASSIGNMENT: 'Your coordinator must assign your core schedule before you can declare electives.',
  ELECTIVES_UNPUBLISHED: 'Your coordinator has not published elective options for your assigned group yet.',
  REGISTRATION_CLOSED: 'The elective registration deadline has passed. Your saved selections are shown below.',
  REQUIREMENT_FILLED: 'Your elective requirement is already passed or covered by active registrations.',
  REQUIREMENTS_UNCONFIGURED: 'The administrator needs to configure your major’s elective requirements.',
  NO_OPTIONS: 'No eligible elective options are available for your remaining requirement. Contact your coordinator.',
  READ_ONLY: 'Your saved declaration is available for viewing.',
}
const dateText = (value) => new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Cairo' })
const KEY = ['elective-declaration']
export default function ElectiveDeclarationPage() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const query = useQuery({ queryKey: KEY, queryFn: getMyElectiveDeclaration, retry: false })
  if (query.isPending) return <Card><Card.Body>Loading elective declaration…</Card.Body></Card>
  if (query.error) return <Card><ErrorState title="Couldn't load elective declaration" error={query.error} onRetry={query.refetch} /></Card>
  return <DeclarationForm key={`${query.data.term.id}:${query.data.revision}`} data={query.data} onSaved={(data) => {
    queryClient.setQueryData(KEY, data)
    for (const key of ['schedule', 'my-courses', 'academic-history', 'mandatory-courses', 'elective-declaration']) queryClient.invalidateQueries({ queryKey: [key] })
    toast.success('Elective declaration updated')
  }} />
}
function DeclarationForm({ data, onSaved }) {
  const [choices, setChoices] = useState(() => Object.fromEntries(data.selections.map((row) => [row.blockNumber, row.offeringId])))
  const [dropping, setDropping] = useState(null)
  const save = useMutation({ mutationFn: (selections) => saveMyElectiveDeclaration({ selections, revision: data.revision }), onSuccess: onSaved })
  const drop = useMutation({ mutationFn: (blockNumber) => dropMyElective(blockNumber, data.revision), onSuccess: (result) => { setDropping(null); onSaved(result) } })
  const selections = Object.entries(choices).filter(([, offeringId]) => offeringId).map(([blockNumber, offeringId]) => ({ blockNumber: Number(blockNumber), offeringId }))
  const selectedOptions = data.blocks.flatMap((block) => block.options).filter((option) => selections.some((row) => row.offeringId === option.offeringId))
  const missingCorequisite = selectedOptions.some((option) => (option.requiredConcurrentCourseIds ?? []).some((id) => !selectedOptions.some((selected) => selected.courseId === id)))
  const minimum = data.minimumSelectionCount ?? data.allowedSelectionCount
  const sessions = [...data.coreSessions, ...data.electiveSessions.filter((session) => selections.some((row) => row.offeringId === session.courseOfferingId && row.blockNumber === session.electiveBlock))]
  return <>
    <PageHeader title="Elective Declaration" meta={[data.term.name, data.assignment ? `Group ${data.assignment.groupNumber} · Tutorial ${data.assignment.tutorialNumber}` : null]} />
    <ElectiveProgress progress={data.progress} />
    <Alert tone={data.editable ? 'info' : 'warning'} title={data.editable ? `Choose ${minimum < data.allowedSelectionCount ? 'up to ' : ''}${data.allowedSelectionCount} elective${data.allowedSelectionCount === 1 ? '' : 's'}` : 'Declaration status'}>
      {data.editable ? 'Choose one course per block. Everyone in your tutorial group uses the same reserved lecture and tutorial times.' : STATES[data.state]}
      <p className="mt-2">Registration closes {dateText(data.addDeadline)} Cairo time. Ungraded drops close {dateText(data.dropDeadline)}.</p>
    </Alert>
    {data.selections.length ? <Card><Card.Header title="Saved declaration" /><Card.Body className="flex flex-col gap-3">
      {data.selections.map((row) => <div key={row.blockNumber} className="flex flex-wrap items-center justify-between gap-2">
        <p>Block {row.blockNumber}: {row.code} · {row.name}</p>
        {row.droppable ? <Button size="sm" variant="danger-quiet" disabled={save.isPending || drop.isPending} onClick={() => { drop.reset(); setDropping(row.blockNumber) }}>Drop registered elective</Button> : null}
      </div>)}
    </Card.Body></Card> : null}
    <form onSubmit={(event) => { event.preventDefault(); save.mutate(selections) }} className="flex flex-col gap-5">
      {data.blocks.map((block) => <Card key={block.blockNumber}>
        <Card.Header title={`Elective block ${block.blockNumber}`} description={`Lecture: ${block.lecture.day}, slot ${block.lecture.slot} · Tutorial: ${block.tutorial.day}, slot ${block.tutorial.slot}`} />
        <Card.Body className="flex flex-col gap-3">
          <Field label={`Course for block ${block.blockNumber}`}>
            {(props) => <Select {...props} placeholder="Choose an elective" value={choices[block.blockNumber] ?? ''} disabled={!data.editable || save.isPending || drop.isPending}
              options={block.options.map((option) => ({ value: option.offeringId, label: `${option.code} · ${option.name}${option.reason ? ` (${option.reason})` : ''}`, disabled: !option.eligible && choices[block.blockNumber] !== option.offeringId }))}
              onChange={(event) => setChoices((current) => ({ ...current, [block.blockNumber]: event.target.value }))} />}
          </Field>
          {!block.options.some((option) => option.eligible) && !choices[block.blockNumber] ? <p className="text-small text-ink-muted">No eligible courses are available in this block.</p> : null}
          {data.electiveSessions.filter((session) => session.courseOfferingId === choices[block.blockNumber]).map((session) => <p className="text-small" key={session.id}>
            {session.type === 'LECTURE' ? 'Lecture' : 'Tutorial'}: {session.startTime}–{session.endTime} · {session.room} · {session.instructors.map((person) => person.name).join(', ')}
          </p>)}
          <details className="text-small"><summary className="cursor-pointer font-medium">All option times, rooms and instructors</summary>
            <div className="mt-3 flex flex-col gap-3">{block.options.map((option) => <div key={option.offeringId}>
              <p className="font-medium">{option.code} · {option.name}{option.reason ? ` — ${option.reason}` : ''}</p>
              {data.electiveSessions.filter((session) => session.courseOfferingId === option.offeringId).map((session) => <p key={session.id}>{session.type === 'LECTURE' ? 'Lecture' : 'Tutorial'}: {session.startTime}–{session.endTime} · {session.room} · {session.instructors.map((person) => person.name).join(', ')}</p>)}
            </div>)}</div>
          </details>
        </Card.Body>
      </Card>)}
      {save.error ? <Alert tone="danger" title="Couldn't save declaration">{save.error.message}</Alert> : null}
      {data.editable ? <Button type="submit" variant="primary" loading={save.isPending} disabledReason={selections.length < minimum || selections.length > data.allowedSelectionCount ? `Choose ${minimum < data.allowedSelectionCount ? `${minimum}–` : ''}${data.allowedSelectionCount} elective(s)` : missingCorequisite ? 'Choose the required concurrent elective too' : drop.isPending ? 'An elective is being dropped' : undefined}>Save elective declaration</Button> : null}
    </form>
    <Card><Card.Header title="Combined timetable preview" /><Card.Body><WeeklyTimetable sessions={sessions} slots={data.slots} label="Core timetable with chosen electives" /></Card.Body></Card>
    <ConfirmDialog open={dropping !== null} title="Drop this elective?" description="The ungraded registration will be removed. A replacement can only be added before the registration deadline." confirmLabel="Drop elective" tone="danger" loading={drop.isPending} error={drop.error?.message} onCancel={() => setDropping(null)} onConfirm={() => drop.mutate(dropping)} />
  </>
}
