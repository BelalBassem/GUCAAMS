import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Card from '../../components/ui/Card.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Button from '../../components/ui/Button.jsx'
import { getElectiveSchedule, saveElectiveSchedule } from '../../services/electiveService.js'
import { DAYS, dayKey } from '../../utils/timetable.js'
import { useToast } from '../../hooks/useToast.js'

export default function ElectiveScheduleEditorPage() {
  const { scheduleId } = useParams()
  const queryClient = useQueryClient()
  const toast = useToast()
  const key = ['elective-schedules', 'detail', scheduleId]
  const query = useQuery({ queryKey: key, queryFn: () => getElectiveSchedule(scheduleId) })
  if (query.isPending) return <Card><Card.Body>Loading elective schedule…</Card.Body></Card>
  if (query.error) return <Card><ErrorState title="Couldn't load elective schedule" error={query.error} onRetry={query.refetch} /></Card>
  return <Editor key={`${scheduleId}:${query.data.schedule.__v}`} data={query.data} onSaved={(data) => {
    queryClient.setQueryData(key, data)
    for (const prefix of ['elective-schedules', 'elective-declaration', 'schedule-templates']) queryClient.invalidateQueries({ queryKey: [prefix] })
    toast.success('Elective schedule saved')
  }} />
}
function Editor({ data, onSaved }) {
  const [blocks, setBlocks] = useState(() => structuredClone(data.schedule.blocks))
  const locked = data.schedule.publicationStatus === 'published'
  const save = useMutation({ mutationFn: () => saveElectiveSchedule(data.schedule._id, blocks, data.schedule.__v), onSuccess: onSaved })
  const updatePosition = (blockNumber, field, patch) => setBlocks((current) => current.map((block) => block.blockNumber === blockNumber ? { ...block, [field]: { ...block[field], ...patch } } : block))
  const updateOption = (blockNumber, offeringId, field, patch) => setBlocks((current) => current.map((block) => block.blockNumber === blockNumber ? { ...block,
    options: block.options.map((option) => option.courseOffering === offeringId ? { ...option, [field]: { ...option[field], ...patch } } : option) } : block))
  const preview = data.electiveSessions.map((session) => {
    const block = blocks.find((row) => row.blockNumber === session.electiveBlock)
    const field = session.type.toLowerCase()
    const option = block.options.find((row) => row.courseOffering === session.courseOfferingId)
    const room = data.rooms.find((row) => row._id === option[field].room)
    const teacher = data.offerings.find((row) => row._id === session.courseOfferingId)?.instructors.find((row) => row.userId === option[field].instructorId && row.instructorType === (field === 'lecture' ? 'Lecturer' : 'TA Tutorial'))
    return { ...session, day: dayKey(block[field].day[0].toUpperCase() + block[field].day.slice(1)), slot: block[field].slot,
      room: room?.roomLocation ?? '', roomId: option[field].room, instructors: teacher ? [teacher] : [] }
  })
  const back = `/schedule-templates?major=${data.schedule.major}&semester=${data.schedule.semesterNumber}`
  return <>
    <PageHeader title={`Electives · Group ${data.schedule.groupNumber} · Tutorial ${data.schedule.tutorialNumber}`} breadcrumbs={[{ label: 'Schedule Templates', to: back }]} meta={[`Semester ${data.schedule.semesterNumber}`, locked ? 'Published' : 'Draft']} actions={<Button to={back}>Back to templates</Button>} />
    {locked ? <Alert tone="locked" title="Published elective schedule">Students can declare these options. Published positions and resources are frozen.</Alert> : null}
    <form onSubmit={(event) => { event.preventDefault(); save.mutate() }} className="flex flex-col gap-5">
      {blocks.map((block) => <Card key={block.blockNumber}>
        <Card.Header title={`Choice block ${block.blockNumber}`} description="All alternatives in this block share the same lecture and tutorial times." />
        <Card.Body className="flex flex-col gap-5">
          <div className="grid gap-3 md:grid-cols-4">
            {['lecture', 'tutorial'].map((field) => <div key={field} className="contents">
              <Field label={`${field === 'lecture' ? 'Lecture' : 'Tutorial'} day`}>{(props) => <Select {...props} value={block[field].day} disabled={locked || save.isPending} options={DAYS.map((day) => ({ value: day.label.toLowerCase(), label: day.label }))} onChange={(event) => updatePosition(block.blockNumber, field, { day: event.target.value })} />}</Field>
              <Field label={`${field === 'lecture' ? 'Lecture' : 'Tutorial'} slot`}>{(props) => <Select {...props} value={block[field].slot} disabled={locked || save.isPending} options={data.slots.map((slot) => ({ value: slot.slot, label: `${slot.slot}: ${slot.start}–${slot.end}` }))} onChange={(event) => updatePosition(block.blockNumber, field, { slot: Number(event.target.value) })} />}</Field>
            </div>)}
          </div>
          {block.options.map((option) => {
            const offering = data.offerings.find((row) => row._id === option.courseOffering)
            return <div className="rounded-md border border-line p-3" key={option.courseOffering}>
              <h3 className="mb-3 font-medium">{offering?.course.code} · {offering?.course.name}</h3>
              <div className="grid gap-3 md:grid-cols-4">
                {['lecture', 'tutorial'].map((field) => <div className="contents" key={field}>
                  <Field label={`${field === 'lecture' ? 'Lecture' : 'Tutorial'} room`}>{(props) => <Select {...props} value={option[field].room} disabled={locked || save.isPending} options={data.rooms.filter((room) => room.roomType === field.toUpperCase()).map((room) => ({ value: room._id, label: room.roomLocation }))} onChange={(event) => updateOption(block.blockNumber, option.courseOffering, field, { room: event.target.value })} />}</Field>
                  <Field label={`${field === 'lecture' ? 'Lecturer' : 'Tutorial instructor'}`}>{(props) => <Select {...props} value={option[field].instructorId} disabled={locked || save.isPending} options={(offering?.instructors ?? []).filter((teacher) => teacher.instructorType === (field === 'lecture' ? 'Lecturer' : 'TA Tutorial')).map((teacher) => ({ value: teacher.userId, label: teacher.name }))} onChange={(event) => updateOption(block.blockNumber, option.courseOffering, field, { instructorId: event.target.value })} />}</Field>
                </div>)}
              </div>
            </div>
          })}
        </Card.Body>
      </Card>)}
      {save.error ? <Alert tone="danger" title="Couldn't save elective schedule">{save.error.message}</Alert> : null}
      {!locked ? <Button type="submit" variant="primary" loading={save.isPending}>Save elective schedule</Button> : null}
    </form>
    <Card><Card.Header title="Core schedule and elective alternatives" description="Courses within the same choice block are alternatives; each student chooses one." /><Card.Body><WeeklyTimetable mode="options" sessions={[...data.coreSessions, ...preview]} slots={data.slots} label="Core schedule and elective alternatives" /></Card.Body></Card>
  </>
}
