import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import {
  createGraduationPlan,
  deleteGraduationPlan,
  getGraduationPlanOptions,
  getStudentGraduationPlan,
  submitGraduationPlan,
  updateGraduationPlan,
} from '../../services/graduationPlanService.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'
import { EXIT_EXAM_STATUS, GRADUATION_PLAN_STATUS } from '../../utils/statuses.js'
import ExitExamRequestDialog from './ExitExamRequestDialog.jsx'

function courseProblems(course, term, terms, coursesByCode, assignedTerms) {
  const problems = []
  if (!course.seasons?.includes(term.season)) problems.push(`This course is not offered in ${term.name}.`)
  const termIndex = terms.indexOf(term)
  for (const code of course.prerequisites) {
    const prerequisite = coursesByCode.get(code)
    if (!prerequisite) continue
    const prerequisiteIndex = terms.findIndex(({ key }) => key === assignedTerms.get(prerequisite.courseId))
    if (prerequisiteIndex < 0 || prerequisiteIndex >= termIndex) problems.push(`Place ${code} in an earlier term.`)
  }
  return problems
}

function GraduationPlanEditor({ studentId, plan, options, queryKey }) {
  const client = useQueryClient()
  const [edits, setEdits] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const [exitExamOpen, setExitExamOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const placements = edits ?? plan?.placements ?? []
  const editable = !plan || [GRADUATION_PLAN_STATUS.DRAFT, GRADUATION_PLAN_STATUS.REJECTED].includes(plan.status)
  const terms = editable ? options.terms : plan.terms
  const courses = editable ? options.remainingCourses : [...plan.terms.flatMap((term) => term.courses), ...plan.unplaced]
  const assignedTerms = new Map(placements.map(({ courseId, termKey }) => [courseId, termKey]))
  const coursesByCode = new Map(courses.map((course) => [course.code, course]))
  const unplaced = courses.filter((course) => !terms.some(({ key }) => key === assignedTerms.get(course.courseId)))
  const groups = terms.map((term) => {
    const termCourses = courses.filter((course) => assignedTerms.get(course.courseId) === term.key)
    const hours = termCourses.reduce((total, course) => total + course.creditHours, 0)
    return { term, courses: termCourses, hours, overLimit: hours > term.creditLimit }
  })
  const errors = new Map(groups.flatMap(({ term, courses: termCourses }) => termCourses.map((course) => [
    course.courseId, courseProblems(course, term, terms, coursesByCode, assignedTerms).join(' '),
  ])))
  const invalid = groups.some(({ overLimit }) => overLimit) || [...errors.values()].some(Boolean)
  const coveredByExam = unplaced.length === 1 && unplaced[0].failed && plan?.exitExam?.status === EXIT_EXAM_STATUS.APPROVED
    && plan.exitExam.courseId === unplaced[0].courseId
  const failedCourses = courses.filter((course) => course.failed)
  const examCourse = failedCourses.length === 1 && unplaced.includes(failedCourses[0]) ? failedCourses[0] : null
  const examRequestAvailable = editable && plan && examCourse && (!plan.exitExam || plan.exitExam.status === EXIT_EXAM_STATUS.REJECTED)
  const examCourseFits = examRequestAvailable && groups.some(({ term, hours }) => hours + examCourse.creditHours <= term.creditLimit
    && !courseProblems(examCourse, term, terms, coursesByCode, assignedTerms).length)
  const examDisabled = edits ? 'Save your changes before requesting an exit exam.'
    : invalid ? 'Resolve the placement errors first.'
      : examCourseFits ? 'The failed course can still be placed in the plan.' : undefined
  const saveDisabled = invalid ? 'Resolve the placement errors first.' : plan && !edits ? 'Make a change before saving.' : undefined
  const submitDisabled = !plan || edits ? 'Save the draft before submitting.'
    : invalid || plan.problems.length ? 'Resolve the placement errors first.'
      : unplaced.length && !coveredByExam ? 'Place every remaining course before submitting.' : undefined

  const mutation = useMutation({
    mutationFn: (action) => {
      if (action === 'delete') return deleteGraduationPlan(plan.id)
      if (action === 'submit') return submitGraduationPlan(plan.id)
      return plan ? updateGraduationPlan(plan.id, placements) : createGraduationPlan(studentId, placements)
    },
    onSuccess: (next, action) => {
      client.setQueryData(queryKey, next)
      setEdits(null)
      setConfirmation(null)
      setNotice({ save: 'Draft saved.', delete: 'Draft deleted.', submit: 'Plan submitted for review.' }[action])
    },
  })

  function moveCourse(courseId, termKey) {
    mutation.reset()
    setNotice('')
    const remaining = placements.filter((placement) => placement.courseId !== courseId)
    setEdits(termKey ? [...remaining, { courseId, termKey }] : remaining)
  }

  function startConfirmation(action) {
    mutation.reset()
    setNotice('')
    setConfirmation(action)
  }

  function renderCourse(course) {
    return (
      <li key={course.courseId} className="space-y-2 py-3 first:pt-0 last:pb-0">
        <p className="text-small font-medium text-ink-strong"><span className="font-mono">{course.code}</span> {course.name}</p>
        <p className="text-caption text-ink-muted">{course.creditHours} credit hours{course.failed ? ' · Failed course' : ''}</p>
        {editable ? (
          <Field label={`Term for ${course.code}`} error={errors.get(course.courseId)}>
            {(props) => <Select {...props} size="sm" value={assignedTerms.get(course.courseId) ?? ''} placeholder="Unplaced" options={terms.map(({ key, name }) => ({ value: key, label: name }))} disabled={mutation.isPending} onChange={(event) => moveCourse(course.courseId, event.target.value)} />}
          </Field>
        ) : null}
      </li>
    )
  }

  const deleting = confirmation === 'delete'
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-section font-semibold text-ink-strong">Graduation plan</h2>
        {plan ? <StatusBadge status={plan.status} /> : null}
      </div>
      <p className="text-small text-ink-muted">{editable ? 'Assign the remaining courses to terms. Only you can see your draft until you submit it for review.' : 'This plan is read-only.'}</p>
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      {mutation.error && !confirmation ? <Alert tone="danger" title="Could not save the draft">{mutation.error.message}</Alert> : null}
      {plan?.decision?.note ? <Alert title="Review note">{plan.decision.note}</Alert> : null}
      {plan?.exitExam ? <div className="flex items-center gap-2 text-small">Exit exam{plan.exitExam.course?.code ? ` · ${plan.exitExam.course.code}` : ''} <StatusBadge status={plan.exitExam.status} /></div> : null}
      {!edits && plan?.problems.length ? (
        <Alert tone="warning" title="Placement issues">{plan.problems.map((problem) => problem.message).join(' ')}</Alert>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        {groups.map(({ term, courses: termCourses, hours, overLimit }) => (
          <Card key={term.key}>
            <Card.Header title={term.name} description={`${hours} of ${term.creditLimit} credit hours`} />
            <Card.Body dense className="space-y-3">
              {overLimit ? <Alert tone="danger">Remove {hours - term.creditLimit} credit hours from this term.</Alert> : null}
              {termCourses.length ? <ul className="divide-y divide-line">{termCourses.map(renderCourse)}</ul> : <p className="text-small text-ink-muted">No courses assigned.</p>}
            </Card.Body>
          </Card>
        ))}
      </div>
      {unplaced.length ? (
        <Card>
          <Card.Header title={coveredByExam ? 'Covered by approved exit exam' : 'Unplaced courses'} />
          <Card.Body dense><ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">{unplaced.map(renderCourse)}</ul></Card.Body>
        </Card>
      ) : null}
      {editable ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {examRequestAvailable ? <Button variant="secondary" disabled={mutation.isPending} disabledReason={examDisabled} onClick={() => { setNotice(''); setExitExamOpen(true) }}>Request exit exam</Button> : null}
          {plan ? <Button variant="danger-quiet" disabled={mutation.isPending} onClick={() => startConfirmation('delete')}>Delete draft</Button> : null}
          {edits ? <Button variant="ghost" disabled={mutation.isPending} onClick={() => { setEdits(null); mutation.reset() }}>Cancel changes</Button> : null}
          <Button variant="secondary" loading={mutation.isPending && mutation.variables === 'save'} disabled={mutation.isPending} disabledReason={saveDisabled} onClick={() => { setNotice(''); mutation.mutate('save') }}>Save draft</Button>
          <Button variant="primary" disabled={mutation.isPending} disabledReason={submitDisabled} onClick={() => startConfirmation('submit')}>Submit for review</Button>
        </div>
      ) : null}
      {exitExamOpen && examRequestAvailable ? (
        <ExitExamRequestDialog
          planId={plan.id}
          course={examCourse}
          onClose={() => setExitExamOpen(false)}
          onSuccess={(next) => {
            client.setQueryData(queryKey, next)
            setExitExamOpen(false)
            setNotice('Exit-exam request sent.')
          }}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(confirmation)}
        title={deleting ? 'Delete this draft?' : 'Submit this graduation plan?'}
        description={deleting ? 'The saved draft and its course placements will be removed.' : 'The coordinator will receive the plan for review. It becomes read-only after submission.'}
        confirmLabel={deleting ? 'Delete draft' : 'Submit for review'}
        tone={deleting ? 'danger' : 'default'}
        icon={deleting ? 'trash' : 'check'}
        loading={mutation.isPending}
        error={mutation.error?.message}
        onCancel={() => { if (!mutation.isPending) { setConfirmation(null); mutation.reset() } }}
        onConfirm={() => { if (!mutation.isPending) mutation.mutate(confirmation) }}
      />
    </div>
  )
}

export default function GraduationPlanTab({ student }) {
  const { user } = useAuth()
  const studentId = student?.id
  const permitted = Boolean(studentId && student.studentType === STUDENT_TYPES.ADVISING && user?.role === ROLES.ADVISOR)
  const queryKey = ['student-graduation-plan', studentId, user?.id]
  const planQuery = useQuery({ queryKey, queryFn: () => getStudentGraduationPlan(studentId), enabled: permitted, retry: false })
  const plan = planQuery.data
  const privatePlan = plan && [GRADUATION_PLAN_STATUS.DRAFT, GRADUATION_PLAN_STATUS.REJECTED].includes(plan.status)
  const otherAdvisor = privatePlan && plan.advisor?.id !== String(user?.id)
  const needsOptions = permitted && planQuery.isSuccess && !otherAdvisor && (!plan || privatePlan)
  const optionsQuery = useQuery({
    queryKey: ['graduation-plan-options', studentId, user?.id],
    queryFn: () => getGraduationPlanOptions(studentId),
    enabled: Boolean(needsOptions),
    retry: false,
  })

  if (!permitted) return <EmptyState icon="lock" title="Graduation plan editor is unavailable" description="Open an advising student's plan as an Advisor." />
  if (planQuery.isPending || (needsOptions && optionsQuery.isPending)) return <div aria-busy="true" aria-label="Loading graduation plan"><Skeleton className="h-40 w-full" /></div>
  if (planQuery.error) return <ErrorState title="Couldn't load the graduation plan" error={planQuery.error} onRetry={planQuery.refetch} />
  if (otherAdvisor) return <EmptyState icon="lock" title="No graduation plan available" description="Only the advisor who created a draft can open it." />
  if (needsOptions && optionsQuery.error) return <ErrorState title="Couldn't load planning options" error={optionsQuery.error} onRetry={optionsQuery.refetch} />
  return <GraduationPlanEditor key={`${studentId}:${user.id}`} studentId={studentId} plan={plan} options={optionsQuery.data} queryKey={queryKey} />
}
