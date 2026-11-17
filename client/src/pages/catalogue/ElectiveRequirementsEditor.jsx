import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import Card from '../../components/ui/Card.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Select from '../../components/ui/Select.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { getMajors, updateElectiveRequirements } from '../../services/courseService.js'
import { useToast } from '../../hooks/useToast.js'

export default function ElectiveRequirementsEditor() {
  const query = useQuery({ queryKey: ['majors'], queryFn: getMajors })
  const [selected, setSelected] = useState('')
  const majors = query.data?.majors ?? []
  const major = majors.find((row) => row.id === selected) ?? majors[0]
  return <Card>
    <Card.Header title="Major elective requirements" description="Distinct passes are pooled across semesters 9 and 10." />
    <Card.Body className="flex flex-col gap-3">
      {query.error ? <Alert tone="danger" title="Couldn't load majors">{query.error.message}</Alert> : null}
      <Field label="Major">{(props) => <Select {...props} value={major?.id ?? ''} options={majors.map((row) => ({ value: row.id, label: row.code }))} disabled={!majors.length} onChange={(event) => setSelected(event.target.value)} />}</Field>
      {major ? <RequirementForm key={`${major.id}:${JSON.stringify(major.requiredElectivesBySemester)}`} major={major} /> : null}
    </Card.Body>
  </Card>
}
function RequirementForm({ major }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [counts, setCounts] = useState(Object.fromEntries([9, 10].map((semester) => [semester, major.requiredElectivesBySemester?.find((row) => row.semester === semester)?.count ?? 2])))
  const save = useMutation({ mutationFn: () => updateElectiveRequirements(major.id, [9, 10].map((semester) => ({ semester, count: Number(counts[semester]) }))),
    onSuccess: () => { for (const key of ['majors', 'cohort-majors', 'elective-declaration', 'academic-history', 'mandatory-courses', 'students', 'advising-students']) queryClient.invalidateQueries({ queryKey: [key] }); toast.success('Elective requirements saved') } })
  return <form onSubmit={(event) => { event.preventDefault(); save.mutate() }} className="flex flex-col gap-3">
    <div className="grid gap-3 sm:grid-cols-2">{[9, 10].map((semester) => <Field key={semester} label={`Semester ${semester} electives`} required>{(props) => <Input {...props} type="number" min="0" max="10" step="1" required value={counts[semester]} onChange={(event) => setCounts((current) => ({ ...current, [semester]: event.target.value }))} />}</Field>)}</div>
    <p className="text-small">Total required passes: {Number(counts[9]) + Number(counts[10])}</p>
    {save.error ? <Alert tone="danger" title="Couldn't save requirements">{save.error.message}</Alert> : null}
    {/* Secondary: "Add course" is the page's one primary action. */}
    <Button type="submit" variant="secondary" className="self-end" loading={save.isPending}>Save requirements</Button>
  </form>
}
