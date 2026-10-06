import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { createTemplate, getTemplateOptions } from '../../services/templateService.js'
import { SEMESTERS } from '../../utils/statuses.js'
import { templateName } from '../../utils/templates.js'

const FORM_ID = 'new-template-form'
const BREADCRUMBS = [{ label: 'Setup' }, { label: 'Schedule Templates', to: '/schedule-templates' }, { label: 'New template' }]
const SEMESTER_OPTIONS = SEMESTERS.map((semester) => ({ value: semester, label: `Semester ${semester}` }))
const GROUP_PATTERN = /^T[1-9]\d?$/

const STEPS = [
  'A template is identified by its major, semester and study group. There is one per group and term.',
  'In the editor you place a lecture, tutorial and lab group for every published course of that major and semester.',
  'Once every course is complete and nothing clashes, publish it. Students assigned to the group then get this schedule.',
]

function validate(form) {
  const errors = {}
  if (!form.termId) errors.termId = 'Choose the academic term.'
  if (!form.majorId) errors.majorId = 'Choose the major.'
  if (!form.semester) errors.semester = 'Choose the semester.'
  if (!form.group) errors.group = 'Enter the study group, for example T7.'
  else if (!GROUP_PATTERN.test(form.group)) errors.group = 'A study group is the letter T and a number, for example T7.'
  return errors
}

/**
 * First step of a new standard schedule template: which major, semester and
 * study group it is for (req 28). Creating it opens the editor.
 */
export default function NewTemplateForm() {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params] = useSearchParams()
  const [form, setForm] = useState({ termId: params.get('term') ?? '', majorId: '', semester: '', group: '', prefill: true })
  const [touched, setTouched] = useState({})
  const [serverErrors, setServerErrors] = useState({})

  // Terms and majors come from one request.
  const terms = useQuery({ queryKey: ['schedule-templates', 'options'], queryFn: getTemplateOptions })
  const termList = terms.data?.terms ?? []
  const majorOptions = (terms.data?.majors ?? []).map((major) => ({ value: major.id, label: `${major.code} · ${major.name}` }))
  const termId = form.termId || termList.find((term) => term.active)?.id || ''
  const values = { ...form, termId, semester: form.semester ? Number(form.semester) : '' }
  const errors = { ...validate(values), ...serverErrors }
  const shown = (field) => (touched[field] ? errors[field] : undefined)
  const listPath = termId ? `/schedule-templates?term=${termId}` : '/schedule-templates'

  const update = (patch) => {
    setForm((current) => ({ ...current, ...patch }))
    // The server's "already exists" message applies to the combination that was sent.
    setServerErrors({})
  }
  const touch = (field) => setTouched((current) => ({ ...current, [field]: true }))

  const creation = useMutation({
    mutationFn: createTemplate,
    onSuccess: (template) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      toast.success(`Template for ${templateName(template)} created`, { description: 'It is a draft until you publish it.' })
      navigate(`/schedule-templates/${template.id}`, { replace: true })
    },
    onError: (error) => {
      setServerErrors(error.fieldErrors ?? {})
      setTouched((current) => ({ ...current, group: true }))
    },
  })

  const submit = (event) => {
    event.preventDefault()
    setTouched({ termId: true, majorId: true, semester: true, group: true })
    if (Object.keys(validate(values)).length) return
    creation.mutate(values)
  }

  const header = (actions) => <PageHeader breadcrumbs={BREADCRUMBS} title="New template" meta={['A standard weekly schedule for one study group']} actions={actions} />

  if (terms.isPending) {
    return (
      <>
        {header(null)}
        <Skeleton className="h-80 w-full rounded-lg" />
      </>
    )
  }

  if (terms.error) {
    return (
      <>
        {header(null)}
        <Card>
          <ErrorState title="Couldn't load the academic terms and majors" error={terms.error} onRetry={terms.refetch} />
        </Card>
      </>
    )
  }

  return (
    <>
      {header(
        <>
          <Button variant="ghost" to={listPath}>
            Cancel
          </Button>
          <Button variant="primary" icon="arrow-right" type="submit" form={FORM_ID} loading={creation.isPending}>
            Create and open editor
          </Button>
        </>,
      )}

      {creation.error && !Object.keys(creation.error.fieldErrors ?? {}).length ? (
        <Alert tone="danger" title="Couldn't create the template.">
          {creation.error.message}
        </Alert>
      ) : null}

      <form id={FORM_ID} noValidate onSubmit={submit} className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <Card.Header title="Who is this template for?" description="Fields marked * are required." />
          <Card.Body className="grid gap-5 md:grid-cols-2">
            <Field label="Academic term" required error={shown('termId')}>
              {(props) => (
                <Select
                  {...props}
                  placeholder="Choose a term"
                  value={termId}
                  options={termList.map((item) => ({ value: item.id, label: item.active ? `${item.name} (active)` : item.name }))}
                  onChange={(event) => update({ termId: event.target.value })}
                  onBlur={() => touch('termId')}
                />
              )}
            </Field>
            <Field label="Major" required error={shown('majorId')}>
              {(props) => <Select {...props} placeholder="Choose a major" value={form.majorId} options={majorOptions} onChange={(event) => update({ majorId: event.target.value })} onBlur={() => touch('majorId')} />}
            </Field>
            <Field label="Semester" required error={shown('semester')}>
              {(props) => (
                <Select {...props} placeholder="Choose a semester" value={form.semester} options={SEMESTER_OPTIONS} onChange={(event) => update({ semester: event.target.value })} onBlur={() => touch('semester')} />
              )}
            </Field>
            <Field label="Study group" required error={shown('group')} help="The tutorial group number, for example T7.">
              {(props) => <Input {...props} mono placeholder="T7" value={form.group} onChange={(event) => update({ group: event.target.value.toUpperCase().trim() })} onBlur={() => touch('group')} />}
            </Field>
            <div className="md:col-span-2">
              <Checkbox checked={form.prefill} onChange={(event) => update({ prefill: event.target.checked })}>
                Start with the group's own groups (the tutorial and lab with its number, and the first lecture of each course)
              </Checkbox>
            </div>
          </Card.Body>
        </Card>

        <Card>
          <Card.Header title="How templates work" />
          <Card.Body>
            <ol className="flex flex-col gap-3">
              {STEPS.map((step, index) => (
                <li key={step} className="flex gap-3 text-small text-ink">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-muted font-mono text-overline font-semibold text-ink-strong">{index + 1}</span>
                  {step}
                </li>
              ))}
            </ol>
          </Card.Body>
        </Card>
      </form>
    </>
  )
}
