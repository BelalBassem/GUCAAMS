import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Select from '../../components/ui/Select.jsx'
import {
  editDuplication, getDuplicationBatch, getDuplicationBatches, getDuplicationSources,
  processDuplication, publishDuplication, queueDuplication,
} from '../../services/offeringDuplicationService.js'

const categories = { LECTURE: 'Lecturer', TUTORIAL: 'TA Tutorial', LAB: 'TA Lab' }
const patterns = { EVERY_WEEK: 'Every week', ODD_WEEKS: 'Odd weeks', EVEN_WEEKS: 'Even weeks' }
const states = { QUEUED: 'Queued', REVIEW: 'In review', PUBLISHED: 'Published', EMPTY: 'No courses copied' }
const option = (value, label = value) => ({ value, label })
const titleCase = (value) => value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : 'Unknown'
const baseKey = (termId) => ['offering-duplications', termId]
const detailKey = (id) => ['offering-duplication', id]

function Field({ label, children }) {
  return <label className="space-y-1 text-small font-medium"><span className="block">{label}</span>{children}</label>
}

function Choice({ label, value, onChange, options, required = true }) {
  return (
    <Field label={label}>
      <Select required={required} value={value} onChange={(event) => onChange(event.target.value)} options={options} placeholder="Select…" />
    </Field>
  )
}

function QueueForm({ terms, selectedTerm, onQueued }) {
  const [targetId, setTargetId] = useState(selectedTerm.id)
  const [year, setYear] = useState('')
  const [sourceId, setSourceId] = useState('')
  const sources = useQuery({ queryKey: ['offering-duplication-sources'], queryFn: getDuplicationSources })
  const target = terms.find((term) => term.id === targetId)
  const eligible = (sources.data ?? []).filter((source) => new Date(source.termEnd) < new Date(target?.termStart))
  const source = eligible.find((item) => item.id === sourceId)
  const queue = useMutation({
    mutationFn: () => queueDuplication({ sourceAcademicYear: source.academicYear, sourceSeason: source.season, targetTermId: targetId }),
    onSuccess: (batch) => {
      onQueued(targetId, batch.id)
      setYear('')
      setSourceId('')
    },
  })
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (source && target) queue.mutate() }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Choice label="Source academic year" value={year} onChange={(value) => { setYear(value); setSourceId('') }}
          options={[...new Set(eligible.map((row) => row.academicYear))].map((value) => option(value))} />
        <Choice label="Source season" value={sourceId} onChange={setSourceId}
          options={eligible.filter((row) => row.academicYear === year).map((row) => option(row.id, row.name))} />
        <Choice label="Target term" value={targetId} onChange={(value) => { setTargetId(value); setYear(''); setSourceId('') }}
          options={terms.map((row) => option(row.id, row.name))} />
      </div>
      {sources.isPending ? <p className="text-small">Loading previous terms…</p> : null}
      {sources.isSuccess && !eligible.length ? <p className="text-small">No previous teaching term is available for this target.</p> : null}
      {sources.error || queue.error ? <Alert tone="danger">{(queue.error ?? sources.error).message}</Alert> : null}
      {source && target ? <p className="text-small">Copy from {source.name} into {target.name}.</p> : null}
      <Button type="submit" variant="primary" loading={queue.isPending} disabled={!source || !target}>Queue duplication</Button>
    </form>
  )
}

function groupName(batch, group) {
  const major = batch.majors.find((row) => row.id === group.major)
  return `${major?.name ?? group.major} · semester ${group.semesterNumber} · group ${group.groupNumber}${group.tutorialNumber ? ` / tutorial ${group.tutorialNumber}` : ''}`
}

function MeetingForm({ batch, group, meeting, busy, onSave, onCancel }) {
  const [offeringId, setOfferingId] = useState(meeting?.courseOffering ?? '')
  const [componentType, setComponentType] = useState(meeting?.componentType ?? (group.tutorialNumber ? 'TUTORIAL' : 'LECTURE'))
  const [day, setDay] = useState(meeting?.day ?? '')
  const [slot, setSlot] = useState(String(meeting?.slot ?? ''))
  const [pattern, setPattern] = useState(meeting?.weekPattern ?? 'EVERY_WEEK')
  const [room, setRoom] = useState(meeting?.room ?? '')
  const [instructorId, setInstructorId] = useState(meeting?.instructorId ?? '')
  const offering = batch.offerings.find((row) => row.id === offeringId)
  const elective = offering?.electiveBlock != null || meeting?.blockNumber != null
  const components = group.tutorialNumber ? (elective ? ['LECTURE', 'TUTORIAL'] : ['TUTORIAL', 'LAB']) : ['LECTURE']
  const teachers = offering?.instructors.filter((row) => row.instructorType === categories[componentType]) ?? []
  const rooms = batch.rooms.filter((row) => row.type === componentType)
  const valid = offering && components.includes(componentType) && day && slot && rooms.some((row) => row.id === room) && teachers.some((row) => row.userId === instructorId)

  return (
    <form className="space-y-3 rounded border border-line p-3" onSubmit={(event) => {
      event.preventDefault()
      if (!valid) return
      const fields = { day, slot: Number(slot), weekPattern: elective ? 'EVERY_WEEK' : pattern, room, instructorId }
      onSave(meeting ? { type: 'EDIT_MEETING', meetingId: meeting.id, ...fields }
        : { type: 'ADD_MEETING', groupId: group.id, courseOffering: offeringId, componentType, ...fields })
    }}>
      {!meeting ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Choice label="Offering" value={offeringId} options={batch.offerings.filter((row) => group.tutorialNumber || row.electiveBlock == null)
            .map((row) => option(row.id, `${row.code} · ${row.name}`))} onChange={(value) => {
              setOfferingId(value)
              setComponentType(group.tutorialNumber ? 'TUTORIAL' : 'LECTURE')
              setRoom('')
              setInstructorId('')
            }} />
          <Choice label="Component" value={componentType} options={components.map((value) => option(value, titleCase(value)))}
            onChange={(value) => { setComponentType(value); setRoom(''); setInstructorId('') }} />
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Choice label="Day" value={day} options={batch.days.map((value) => option(value, titleCase(value)))} onChange={setDay} />
        <Choice label="Time" value={slot} options={batch.slots.map((row) => option(String(row.slot), `${row.startTime}–${row.endTime}`))} onChange={setSlot} />
        {!elective ? <Choice label="Recurrence" value={pattern} options={Object.entries(patterns).map(([value, label]) => option(value, label))} onChange={setPattern} /> : null}
        <Choice label="Room" value={room} options={rooms.map((row) => option(row.id, row.name))} onChange={setRoom} />
        <Choice label="Instructor" value={instructorId} options={teachers.map((row) => option(row.userId, row.name))} onChange={setInstructorId} />
      </div>
      {elective ? <p className="text-small">Meeting times are shared by all alternatives in an elective block.</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!valid}>Save meeting</Button>
        <Button type="button" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

function GroupForm({ batch, onSave, busy }) {
  const [major, setMajor] = useState('')
  const [semester, setSemester] = useState('')
  const [group, setGroup] = useState('')
  const [tutorial, setTutorial] = useState('')
  const numbers = [
    { label: 'Semester', value: semester, set: setSemester, required: true },
    { label: 'Lecture group', value: group, set: setGroup, required: true },
    { label: 'Tutorial group (optional)', value: tutorial, set: setTutorial, required: false },
  ]
  return (
    <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => {
      event.preventDefault()
      onSave({ type: 'ADD_GROUP', major, semesterNumber: Number(semester), groupNumber: Number(group),
        ...(tutorial ? { tutorialNumber: Number(tutorial) } : {}) })
    }}>
      <Choice label="Major" value={major} options={batch.majors.map((row) => option(row.id, row.name))} onChange={setMajor} />
      {numbers.map((row) => (
        <Field key={row.label} label={row.label}>
          <input className="w-full rounded border border-line px-2 py-1.5" type="number" min="1" step="1" required={row.required}
            value={row.value} onChange={(event) => row.set(event.target.value)} />
        </Field>
      ))}
      <Button type="submit" size="sm" loading={busy}>Add group</Button>
    </form>
  )
}

function BatchReview({ id, termId }) {
  const queryClient = useQueryClient()
  const [reviewAll, setReviewAll] = useState(false)
  const [editor, setEditor] = useState(null)
  const [remove, setRemove] = useState(null)
  const query = useQuery({ queryKey: detailKey(id), queryFn: () => getDuplicationBatch(id) })
  const batch = query.data
  const edit = useMutation({
    mutationFn: (change) => editDuplication(id, { expectedRevision: batch.revision, change }),
    onSuccess: (result) => {
      queryClient.setQueryData(detailKey(id), result)
      void queryClient.invalidateQueries({ queryKey: baseKey(termId) })
      setEditor(null)
      setRemove(null)
    },
    onError: () => void query.refetch(),
  })
  const publish = useMutation({
    mutationFn: () => publishDuplication(id, batch.revision),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: detailKey(id) })
      void queryClient.invalidateQueries({ queryKey: baseKey(termId) })
      void queryClient.invalidateQueries({ queryKey: ['offerings'] })
    },
    onError: (error) => {
      if (error.details?.batch) queryClient.setQueryData(detailKey(id), error.details.batch)
      else void query.refetch()
    },
  })
  if (query.isPending) return <p>Loading review…</p>
  if (query.error && !batch) return <Alert tone="danger">{query.error.message} <Button size="sm" onClick={() => query.refetch()}>Retry</Button></Alert>
  if (batch.status !== 'REVIEW') return null
  const busy = edit.isPending || publish.isPending
  const nameById = new Map(batch.offerings.map((row) => [row.id, row]))
  const affectedMeetings = new Set(batch.issues.flatMap((issue) => [issue.meetingId, issue.otherMeetingId]).filter(Boolean))
  const meetingById = new Map(batch.meetings.map((row) => [row.id, row]))
  const issueCourse = (issue) => nameById.get(issue.offeringId ?? meetingById.get(issue.meetingId)?.courseOffering)
    ?? batch.offerings.find((row) => issue.message.startsWith(`${row.code}:`))
  const rosterIssues = new Set(batch.issues.filter((issue) => issue.kind === 'INSTRUCTOR').map((issue) => issueCourse(issue)?.id))
  const rosterLinks = batch.created.filter((row) => reviewAll || rosterIssues.has(row.offeringId))
  const visibleMeetings = reviewAll ? batch.meetings : batch.meetings.filter((row) => affectedMeetings.has(row.id))
  const visibleGroups = reviewAll ? batch.groups : batch.groups.filter((group) => visibleMeetings.some((row) => row.groupId === group.id))

  return (
    <div className="space-y-4">
      {batch.issues.length ? (
        <Alert tone="danger" title={`${batch.issues.length} issue${batch.issues.length === 1 ? '' : 's'} to resolve before publishing`}>
          <span role="list" className="mt-1 block space-y-1">
            {batch.issues.map((issue, index) => {
              const code = issueCourse(issue)?.code
              return (
                <span role="listitem" className="block" key={index}>
                  {code && !issue.message.startsWith(code) ? <strong>{code} · </strong> : null}
                  {issue.day ? `${titleCase(issue.day)}, slot ${issue.slot}, ${patterns[issue.weekPattern]?.toLowerCase()} · ` : ''}
                  {issue.message}
                </span>
              )
            })}
          </span>
        </Alert>
      ) : <p className="text-small">No blocking issues found.</p>}
      {edit.error || publish.error || query.error ? <Alert tone="danger">{(edit.error ?? publish.error ?? query.error).message}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" loading={publish.isPending} disabled={busy || query.isFetching || query.isError || Boolean(batch.issues.length)}
          onClick={() => publish.mutate()}>Publish batch</Button>
        <Button aria-expanded={reviewAll} onClick={() => {
          setReviewAll(!reviewAll)
          setEditor(null)
          setRemove(null)
        }}>{reviewAll ? 'Hide full review' : 'Review everything'}</Button>
        {batch.issues.length || query.isError ? (
          <Button onClick={() => query.refetch()} disabled={busy || query.isFetching}>Recheck conflicts</Button>
        ) : null}
      </div>
      {rosterLinks.length ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-small">
          {rosterLinks.map((row) => (
            <Button key={row.offeringId} size="sm" to={`/offerings/${row.offeringId}?term=${termId}`}>Review {row.code} roster</Button>
          ))}
        </div>
      ) : null}
      {reviewAll && !batch.meetings.length ? <p className="text-small">No timetable meetings are staged. Offerings without layouts can be scheduled through the usual generation flow after publication.</p> : null}
      {visibleGroups.map((group) => (
        <details key={`${group.id}:${reviewAll}`} open={!reviewAll || undefined} className="rounded border border-line p-3">
          <summary className="cursor-pointer font-medium">{groupName(batch, group)}</summary>
          <ul className="mt-2 divide-y divide-line">
            {visibleMeetings.filter((row) => row.groupId === group.id).map((row) => {
              const time = batch.slots.find((slot) => slot.slot === row.slot)
              const room = batch.rooms.find((item) => item.id === row.room)
              const offering = nameById.get(row.courseOffering)
              const instructor = offering?.instructors.find((item) => item.userId === row.instructorId)?.name ?? row.instructorName
              return (
                <li className="space-y-2 py-2 text-small" key={row.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex-1">
                      <strong>{offering?.code ?? 'Unavailable offering'} · {titleCase(row.componentType)}</strong>
                      {row.blockNumber ? ` · block ${row.blockNumber}` : ''}
                      {` · ${titleCase(row.day)} ${time?.startTime ?? row.slot} · ${patterns[row.weekPattern]} · ${room?.name ?? 'Unavailable room'} · ${instructor ?? 'Unavailable instructor'} · ${row.remainingCapacity}/${row.maximumCapacity} seats`}
                      {affectedMeetings.has(row.id) ? <strong className="ml-2">Needs attention</strong> : null}
                    </span>
                    <Button size="sm" disabled={busy} onClick={() => setEditor(row.id)}>Edit</Button>
                    <Button size="sm" disabled={busy} onClick={() => setRemove({ type: 'REMOVE_MEETING', meetingId: row.id })}>Remove</Button>
                  </div>
                  {editor === row.id ? <MeetingForm batch={batch} group={group} meeting={row} busy={busy} onSave={edit.mutate} onCancel={() => setEditor(null)} /> : null}
                </li>
              )
            })}
          </ul>
          {reviewAll ? (
            <div className="mt-2 flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => setEditor(group.id)}>Add meeting</Button>
              <Button size="sm" disabled={busy} onClick={() => setRemove({ type: 'REMOVE_GROUP', groupId: group.id })}>Remove group</Button>
            </div>
          ) : null}
          {reviewAll && editor === group.id ? <MeetingForm batch={batch} group={group} busy={busy} onSave={edit.mutate} onCancel={() => setEditor(null)} /> : null}
        </details>
      ))}
      {remove ? (
        <div className="space-y-2">
          <Alert title={remove.type === 'REMOVE_GROUP' ? 'Remove this copied group and its meetings?' : 'Remove this copied meeting?'} />
          <div className="flex gap-2">
            <Button size="sm" loading={edit.isPending} onClick={() => edit.mutate(remove)}>Confirm removal</Button>
            <Button size="sm" onClick={() => setRemove(null)}>Cancel</Button>
          </div>
        </div>
      ) : null}
      {reviewAll ? (
        <details>
          <summary className="cursor-pointer text-small font-medium">Add a group</summary>
          <div className="mt-2"><GroupForm batch={batch} busy={busy} onSave={edit.mutate} /></div>
        </details>
      ) : null}
    </div>
  )
}

export default function OfferingDuplicationSection({ terms, term, onQueued, openId, onOpen }) {
  const queryClient = useQueryClient()
  const batches = useQuery({ queryKey: baseKey(term.id), queryFn: () => getDuplicationBatches(term.id) })
  const process = useMutation({
    mutationFn: processDuplication,
    onSuccess: (batch) => {
      void queryClient.invalidateQueries({ queryKey: baseKey(term.id) })
      void queryClient.invalidateQueries({ queryKey: detailKey(batch.id) })
      void queryClient.invalidateQueries({ queryKey: ['offerings', term.id] })
      onOpen(batch.id)
    },
  })

  return (
    <section className="space-y-4 rounded border border-line p-4" aria-labelledby="duplication-heading">
      <h2 id="duplication-heading" className="font-semibold">Duplication</h2>
      <QueueForm key={term.id} terms={terms} selectedTerm={term} onQueued={(target, id) => {
        void queryClient.invalidateQueries({ queryKey: baseKey(target) })
        onQueued(target, id)
      }} />
      {batches.isPending ? <p className="text-small">Loading duplication batches…</p> : null}
      {batches.error || process.error ? <Alert tone="danger">{(process.error ?? batches.error).message}</Alert> : null}
      {batches.isSuccess && !batches.data.length ? <p className="text-small">No duplication batches for {term.name}.</p> : null}
      {batches.data?.map((batch) => (
        <article className="space-y-2 border-t border-line pt-3" key={batch.id}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 font-medium">{batch.sourceName} → {batch.targetName} · {states[batch.status]}</h3>
            {batch.status === 'QUEUED' ? (
              <Button size="sm" loading={process.isPending && process.variables === batch.id}
                disabled={process.isPending} onClick={() => process.mutate(batch.id)}>Process</Button>
            ) : null}
            {batch.status === 'REVIEW' ? (
              <Button size="sm" onClick={() => onOpen(openId === batch.id ? null : batch.id)}>
                {openId === batch.id ? 'Close review' : 'Review drafts'}
              </Button>
            ) : null}
          </div>
          {batch.created.length ? <p className="text-small">{batch.created.length} offering{batch.created.length === 1 ? '' : 's'} copied.</p> : null}
          {batch.status === 'REVIEW' && batch.created.some((row) => row.layoutCohorts?.length === 0) ? (
            <p className="text-small">No source timetable for {batch.created.filter((row) => row.layoutCohorts?.length === 0).map((row) => row.code).join(', ')}.</p>
          ) : null}
          {batch.skipped.length ? (
            <ul className="list-disc pl-5 text-small">
              {batch.skipped.map(({ code, reason }) => <li key={code}>{code} skipped · {reason}</li>)}
            </ul>
          ) : null}
          {batch.status === 'REVIEW' && openId === batch.id ? <BatchReview id={batch.id} termId={term.id} /> : null}
        </article>
      ))}
    </section>
  )
}
