import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import {
  createGraduationPlan,
  deleteGraduationPlan,
  getExitExamEligibility,
  getGraduationPlan,
  getGraduationPlanOptions,
  submitGraduationPlan,
  updateGraduationPlan,
} from '../../services/graduationPlanService.js'
import { cn } from '../../utils/cn.js'
import { plural } from '../../utils/formatters.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'
import { GRADUATION_PLAN_STATUS, exitExamReasonLabel } from '../../utils/statuses.js'
import ExitExamRequestDialog from './ExitExamRequestDialog.jsx'
import GraduationStaircase from './GraduationStaircase.jsx'
import PlanViewSwitch from './PlanViewSwitch.jsx'
import SummerOfferingWarning from './SummerOfferingWarning.jsx'

const isSummer = (term) => ['Summer Round 1', 'Summer Round 2'].includes(term.season)

// Repeat the regular-season and dependency checks before saving.
function courseProblems(course, term, terms, coursesByCode, assignedTerms) {
  const problems = []
  if (!isSummer(term) && course.usualSeason !== term.season) {
    problems.push(course.usualSeason
      ? `Usually offered in ${course.usualSeason}. Choose ${course.usualSeason} or a Summer round.`
      : 'Set a recommended semester in the catalogue to plan this course in Winter or Spring.')
  }
  const termIndex = terms.indexOf(term)
  const placedAt = (code) => terms.findIndex(({ key }) => key === assignedTerms.get(coursesByCode.get(code)?.courseId))
  for (const code of course.prerequisites) {
    if (!coursesByCode.has(code)) continue
    const index = placedAt(code)
    if (index < 0 || index >= termIndex) problems.push(`Place ${code} in an earlier term.`)
  }
  for (const code of course.corequisites ?? []) {
    if (!coursesByCode.has(code)) continue
    const index = placedAt(code)
    if (index < 0 || index > termIndex) problems.push(`Place ${code} in this term or earlier.`)
  }
  return problems
}

function GraduationPlanEditor({ studentId, plan, options, eligibility, eligibilityError, retryEligibility, planKey, refresh }) {
  const client = useQueryClient()
  const [edits, setEdits] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const [exitExamOpen, setExitExamOpen] = useState(false)
  const [notice, setNotice] = useState('')
  // Idea 9: the staircase view, where a course is chosen (from the tray or a
  // step) and then put on a step. The list view is the original, with a term
  // picker per course; Simple view shows only the list.
  const simple = useSimpleView()
  const [view, setView] = useState('stairs')
  const [chosenId, setChosenId] = useState(null)
  const stairs = !simple && view === 'stairs'
  const placements = edits ?? plan?.placements ?? []
  const editable = !plan || plan.status === GRADUATION_PLAN_STATUS.DRAFT
  // A saved plan keeps the terms it was created with; a new one plans from the active term.
  const terms = plan ? plan.terms : options.terms
  const failedIds = new Set(eligibility?.failedCourseIds ?? [])
  const courses = editable
    ? [...options.requiredCourses, ...options.electiveOptions].map((course) => ({ ...course, failed: failedIds.has(course.courseId) }))
    : [...plan.terms.flatMap((term) => term.courses), ...plan.unplaced]
  const assignedTerms = new Map(placements.map(({ courseId, termKey }) => [courseId, termKey]))
  const coursesByCode = new Map(courses.map((course) => [course.code, course]))
  const isPlaced = (course) => terms.some(({ key }) => key === assignedTerms.get(course.courseId))
  const examCoveredId = options?.exitExamCourse?.courseId ?? null
  const unplacedRequired = courses.filter((course) => !course.elective && !isPlaced(course))
  const covered = unplacedRequired.filter((course) => course.courseId === examCoveredId)
  const unplaced = unplacedRequired.filter((course) => course.courseId !== examCoveredId)
  const electiveOptions = courses.filter((course) => course.elective && !isPlaced(course))
  const electiveSlots = editable ? options.electiveSlots : plan.electives?.required ?? 0
  const electivesPlanned = courses.filter((course) => course.elective && isPlaced(course)).length
  const groups = terms.map((term) => {
    const termCourses = courses.filter((course) => assignedTerms.get(course.courseId) === term.key)
      .map((course) => editable && isSummer(term)
        ? { ...course, summerOfferingConfirmed: course.confirmedSummerTerms.includes(term.name) }
        : course)
    const hours = termCourses.reduce((total, course) => total + course.creditHours, 0)
    return { term, courses: termCourses, hours, overLimit: hours > term.creditLimit, extra: Math.max(0, hours - term.standardLimit) }
  })
  const errors = new Map(editable ? groups.flatMap(({ term, courses: termCourses }) => termCourses.map((course) => [
    course.courseId, courseProblems(course, term, terms, coursesByCode, assignedTerms).join(' '),
  ])) : [])
  const tooManyElectives = electivesPlanned > electiveSlots
  const invalid = groups.some(({ overLimit }) => overLimit) || [...errors.values()].some(Boolean) || tooManyElectives
  const examCourse = eligibility?.eligible ? unplaced.find((course) => course.courseId === eligibility.course?.courseId) ?? null : null
  const examCourseFits = examCourse && groups.some(({ term, hours }) => hours + examCourse.creditHours <= term.creditLimit
    && !courseProblems(examCourse, term, terms, coursesByCode, assignedTerms).length)
  const examDisabled = !eligibility?.eligible || !eligibility.course ? eligibility?.reason ?? 'Exit-exam eligibility is unavailable.'
    : !examCourse ? `Leave ${eligibility.course.code} unplaced in the draft to request its exit exam.`
      : !plan || edits ? 'Save the draft before requesting an exit exam.'
        : invalid ? 'Resolve the placement errors first.'
          : examCourseFits ? `${examCourse.code} can still fit in a term in this plan.` : undefined
  const saveDisabled = invalid ? 'Resolve the placement errors first.' : plan && !edits ? 'Make a change before saving.' : undefined
  const electivesShort = Math.max(0, electiveSlots - electivesPlanned)
  const submitDisabled = !plan || edits ? 'Save the draft before submitting.'
    : invalid || plan.problems.length ? 'Resolve the placement errors first.'
      : unplaced.length ? 'Place every remaining required course before submitting.'
        : electivesShort ? `Plan ${plural(electivesShort, 'more elective')} before submitting.` : undefined

  const mutation = useMutation({
    mutationFn: (action) => {
      if (action === 'delete') return deleteGraduationPlan(plan.id)
      if (action === 'submit') return submitGraduationPlan(plan.id)
      return plan ? updateGraduationPlan(plan.id, placements) : createGraduationPlan(studentId, placements)
    },
    onSuccess: async (next, action) => {
      client.setQueryData(planKey, next)
      // The options say whether the student has a plan and which one; keep the edits on
      // screen until they arrive, so a new plan never flashes empty.
      if (action !== 'save' || !plan) await refresh()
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

  function place(termKey) {
    if (!chosenId) return
    moveCourse(chosenId, termKey)
    setChosenId(null)
  }

  const steps = groups.map(({ term, courses: termCourses, hours, overLimit, extra }) => ({
    key: term.key,
    name: term.name,
    hours,
    limit: term.creditLimit,
    courses: termCourses.map((course) => ({ ...course, problem: errors.get(course.courseId) || undefined })),
    warning: !overLimit && extra ? `${plural(extra, 'hour')} above the standard ${term.standardLimit}: request extra hours for this term.` : undefined,
  }))
  const allPlaced = !unplaced.length && !electivesShort
  const chosen = courses.find((course) => course.courseId === chosenId) ?? null
  const chosenPlaced = chosen ? isPlaced(chosen) : false
  const canMove = editable && !mutation.isPending

  // A course still to place, in the staircase's tray.
  function trayChip(course) {
    const picked = course.courseId === chosenId
    return (
      <li key={course.courseId}>
        <button
          type="button"
          aria-pressed={picked}
          disabled={!canMove}
          onClick={() => setChosenId(picked ? null : course.courseId)}
          className={cn(
            'flex min-w-40 flex-col rounded-md border px-2.5 py-1.5 text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60',
            picked ? 'border-ember-600 bg-ember-600 text-white' : 'border-line-strong bg-surface text-ink-strong hover:border-ember-600',
          )}
        >
          <span className="flex items-baseline justify-between gap-3">
            <span className="font-mono text-small font-semibold">{course.code}</span>
            <span className={cn('font-mono text-caption', picked ? 'text-white' : 'text-ink-muted')}>{course.creditHours} h</span>
          </span>
          <span className={cn('text-caption', picked ? 'text-white' : 'text-ink-muted')}>
            {course.name}
            {course.failed ? ' · Failed course' : ''}
          </span>
          {course.usualSeason ? <span className={cn('text-overline', picked ? 'text-white' : 'text-ink-muted')}>Usually offered in {course.usualSeason}</span> : null}
        </button>
      </li>
    )
  }

  function startConfirmation(action) {
    mutation.reset()
    setNotice('')
    setConfirmation(action)
  }

  // layout 'list': stacked in a term column with dividers; 'grid': a cell of a
  // multi-column list, spaced by the grid's gap (padding there would misalign rows).
  function renderCourse(course, layout = 'grid') {
    return (
      <li key={course.courseId} className={cn('space-y-2', layout === 'list' && 'py-3 first:pt-0 last:pb-0')}>
        <p className="text-small font-medium text-ink-strong"><span className="font-mono">{course.code}</span> {course.name}</p>
        <p className="text-caption text-ink-muted">
          {plural(course.creditHours, 'credit hour')}{course.elective ? ' · Elective' : ''}{course.failed ? ' · Failed course' : ''}
          {editable && course.usualSeason ? ` · Usually offered in ${course.usualSeason}` : ''}
        </p>
        <SummerOfferingWarning course={course} />
        {editable ? (
          <Field error={errors.get(course.courseId)}>
            {(props) => <Select {...props} aria-label={`Term for ${course.code}`} size="sm" value={assignedTerms.get(course.courseId) ?? ''} placeholder="Unplaced" options={terms.map(({ key, name }) => ({ value: key, label: name }))} disabled={mutation.isPending} onChange={(event) => moveCourse(course.courseId, event.target.value)} />}
          </Field>
        ) : null}
      </li>
    )
  }

  const deleting = confirmation === 'delete'
  const saveError = mutation.error && !confirmation ? mutation.error : null
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-section font-semibold text-ink-strong">Graduation plan</h2>
        {plan ? <StatusBadge status={plan.status} /> : null}
        {simple ? null : <span className="ml-auto"><PlanViewSwitch view={view} onChange={(next) => { setView(next); setChosenId(null) }} /></span>}
      </div>
      <p className="text-small text-ink-muted">
        {editable
          ? 'Place every remaining course in a term. Hours above a term’s standard allowance need extra hours. Only you see this draft until you submit it.'
          : plan.status === GRADUATION_PLAN_STATUS.SUBMITTED ? 'This plan is with the coordinator and is read-only.' : 'This plan is read-only.'}
      </p>
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      {saveError ? (
        <Alert tone="danger" title="Could not save the draft">
          {saveError.details?.problems?.length ? saveError.details.problems.map((problem) => problem.message).join(' ') : saveError.message}
        </Alert>
      ) : null}
      {plan?.returned ? (
        <Alert tone="warning" title="Returned by the coordinator">{plan.decision.note}</Alert>
      ) : plan?.decision?.note ? (
        <Alert title={plan.decision.decision === 'REJECTED' ? 'Note from when the plan was returned' : "Coordinator's note"}>{plan.decision.note}</Alert>
      ) : null}
      {editable ? (
        <Card aria-label="Exit exam">
          <Card.Header title="Exit exam" actions={plan?.exitExam ? <StatusBadge status={plan.exitExam.status} /> : null} />
          <Card.Body dense>
            {eligibilityError ? (
              <ErrorState compact title="Couldn’t check exit-exam eligibility" error={eligibilityError} onRetry={retryEligibility} />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-small text-ink-muted">
                  {examDisabled ?? `${examCourse.code} has no valid placement in this draft.`}
                </p>
                <Button variant="secondary" disabled={mutation.isPending} disabledReason={examDisabled} onClick={() => { setNotice(''); setExitExamOpen(true) }}>
                  Request exit exam
                </Button>
              </div>
            )}
          </Card.Body>
        </Card>
      ) : plan?.exitExam ? (
        <div className="flex flex-wrap items-center gap-2 text-small">
          Exit exam{plan.exitExam.course?.code ? ` · ${plan.exitExam.course.code}` : ''}{plan.exitExam.reasonType ? ` · ${exitExamReasonLabel(plan.exitExam.reasonType)}` : ''} <StatusBadge status={plan.exitExam.status} />
          {plan.exitExam.response?.note ? <span className="text-ink-muted">· {plan.exitExam.response.note}</span> : null}
        </div>
      ) : null}
      {!edits && plan?.problems.length ? (
        <Alert tone="warning" title="Placement issues">{plan.problems.map((problem) => problem.message).join(' ')}</Alert>
      ) : null}
      {stairs ? (
        <>
          <Card>
            <Card.Body>
              <GraduationStaircase
                steps={steps}
                selectedId={chosenId}
                selectedCode={chosen?.code}
                onSelect={canMove ? setChosenId : undefined}
                onPlace={canMove ? place : undefined}
                done={editable && allPlaced}
                label={`Graduation staircase for ${plural(terms.length, 'term')}`}
              />
            </Card.Body>
          </Card>
          {editable ? (
            <Card>
              <Card.Header
                title="To place"
                description={
                  chosen
                    ? `${chosen.code} is chosen: choose a step for it${chosenPlaced ? ', or take it off the plan' : ''}.`
                    : 'Choose a course, then the step (term) to put it on. A course on a step can be chosen again to move it.'
                }
                actions={
                  chosen ? (
                    <span className="flex gap-2">
                      {chosenPlaced ? <Button size="sm" variant="secondary" disabled={!canMove} onClick={() => place('')}>Take off the plan</Button> : null}
                      <Button size="sm" variant="ghost" onClick={() => setChosenId(null)}>Cancel</Button>
                    </span>
                  ) : null
                }
              />
              <Card.Body dense className="flex flex-col gap-4">
                {unplaced.length ? (
                  <section aria-label="Required courses to place" className="flex flex-col gap-2">
                    <h3 className="text-small font-semibold text-ink-strong">Required · {plural(unplaced.length, 'course')} left</h3>
                    <ul className="flex flex-wrap gap-2">{unplaced.map(trayChip)}</ul>
                  </section>
                ) : null}
                {electiveSlots || electivesPlanned ? (
                  <section aria-label="Electives to place" className="flex flex-col gap-2">
                    <h3 className="text-small font-semibold text-ink-strong">Electives · {electivesPlanned} of {electiveSlots} planned</h3>
                    {tooManyElectives ? <Alert tone="danger">Remove {plural(electivesPlanned - electiveSlots, 'elective')}: the student needs {electiveSlots}.</Alert> : null}
                    {electiveOptions.length ? <ul className="flex flex-wrap gap-2">{electiveOptions.map(trayChip)}</ul> : null}
                  </section>
                ) : null}
                {allPlaced ? <p className="flex items-center gap-2 text-small text-ink"><Icon name="check" size={14} className="text-moss-600" />Every course is placed.</p> : null}
              </Card.Body>
            </Card>
          ) : null}
        </>
      ) : (
        <>
      {/* One card for the plan's terms; the 1px gap over a line-coloured background draws the dividers at every breakpoint. */}
      <Card flush>
        <div className="grid gap-px bg-line sm:grid-cols-2 xl:grid-cols-4">
          {groups.map(({ term, courses: termCourses, hours, overLimit, extra }) => (
            <section key={term.key} aria-label={term.name} className="space-y-3 bg-surface p-4">
              <div>
                <h3 className="text-section font-semibold text-ink-strong">{term.name}</h3>
                <p className="text-small text-ink-muted">{hours} of {term.creditLimit} credit hours</p>
              </div>
              {overLimit ? <Alert tone="danger">Remove {hours - term.creditLimit} credit hours from this term.</Alert> : null}
              {!overLimit && extra ? <p className="text-caption text-ink-muted">{plural(extra, 'hour')} above the standard {term.standardLimit}: request extra hours for this term.</p> : null}
              {termCourses.length ? <ul className="divide-y divide-line">{termCourses.map((course) => renderCourse(course, 'list'))}</ul> : <p className="text-small text-ink-muted">No courses assigned.</p>}
            </section>
          ))}
        </div>
      </Card>
      {unplaced.length ? (
        <Card>
          <Card.Header title="Unplaced required courses" description={plural(unplaced.length, 'course')} />
          <Card.Body dense><ul className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">{unplaced.map((course) => renderCourse(course))}</ul></Card.Body>
        </Card>
      ) : null}
      {electiveSlots || electivesPlanned ? (
        <Card>
          <Card.Header
            title="Electives"
            description={`${electivesPlanned} of ${electiveSlots} planned${editable && electiveOptions.length ? '. Any elective below fills a slot.' : ''}`}
          />
          {tooManyElectives ? <Card.Body dense><Alert tone="danger">Remove {plural(electivesPlanned - electiveSlots, 'elective')}: the student needs {electiveSlots}.</Alert></Card.Body> : null}
          {editable && electiveOptions.length ? (
            <Card.Body dense><ul className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">{electiveOptions.map((course) => renderCourse(course))}</ul></Card.Body>
          ) : null}
        </Card>
      ) : null}
        </>
      )}
      {covered.length ? (
        <Card>
          <Card.Header title="Covered by approved exit exam" />
          <Card.Body dense><ul className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">{covered.map((course) => renderCourse({ ...course, usualSeason: null }))}</ul></Card.Body>
        </Card>
      ) : null}
      {editable ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {plan ? <Button variant="danger-quiet" disabled={mutation.isPending} onClick={() => startConfirmation('delete')}>Delete draft</Button> : null}
          {edits ? <Button variant="ghost" disabled={mutation.isPending} onClick={() => { setEdits(null); mutation.reset() }}>Cancel changes</Button> : null}
          <Button variant="secondary" loading={mutation.isPending && mutation.variables === 'save'} disabled={mutation.isPending} disabledReason={saveDisabled} onClick={() => { setNotice(''); mutation.mutate('save') }}>Save draft</Button>
          <Button variant="primary" disabled={mutation.isPending} disabledReason={submitDisabled} onClick={() => startConfirmation('submit')}>Submit for review</Button>
        </div>
      ) : null}
      {exitExamOpen && editable && !examDisabled && !eligibilityError ? (
        <ExitExamRequestDialog
          studentId={studentId}
          course={examCourse}
          reasonTypes={eligibility.reasonTypes}
          onClose={() => setExitExamOpen(false)}
          onSuccess={async () => {
            setExitExamOpen(false)
            setNotice('Exit-exam request sent to the coordinators.')
            await refresh()
          }}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(confirmation)}
        title={deleting ? 'Delete this draft?' : 'Submit this graduation plan?'}
        description={deleting ? 'The saved draft and its course placements will be removed.' : 'The coordinators will receive the plan for review. It becomes read-only after submission.'}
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

// Reqs 103-108: the student's assigned Advisor creates, edits, deletes and submits the plan,
// and requests an exit exam. The options say whether a plan exists and whose it is.
export default function GraduationPlanTab({ student }) {
  const { user } = useAuth()
  const client = useQueryClient()
  const studentId = student?.id
  const permitted = Boolean(studentId && student.studentType === STUDENT_TYPES.ADVISING && user?.role === ROLES.ADVISOR)
  const optionsKey = ['graduation-plan-options', studentId, user?.id]
  const planKey = ['student-graduation-plan', studentId, user?.id]
  const eligibilityKey = ['exit-exam-eligibility', studentId, user?.id]
  const optionsQuery = useQuery({ queryKey: optionsKey, queryFn: () => getGraduationPlanOptions(studentId), enabled: permitted, retry: false })
  const existing = optionsQuery.data?.existingPlan ?? null
  const planId = existing?.createdByMe ? existing.id : null
  const planQuery = useQuery({ queryKey: planKey, queryFn: () => getGraduationPlan(planId), enabled: Boolean(planId), retry: false })
  const eligibilityQuery = useQuery({ queryKey: eligibilityKey, queryFn: () => getExitExamEligibility(studentId), enabled: permitted && optionsQuery.isSuccess, retry: false })
  const refresh = () => Promise.all([optionsKey, planKey, eligibilityKey].map((queryKey) => client.invalidateQueries({ queryKey })))

  if (!permitted) return <EmptyState icon="lock" title="Graduation plan editor is unavailable" description="Open an advising student's plan as an Advisor." />
  const loading = <div aria-busy="true" aria-label="Loading graduation plan"><Skeleton className="h-40 w-full" /></div>
  if (optionsQuery.isPending) return loading
  if (optionsQuery.error) return <ErrorState title="Couldn't load planning options" error={optionsQuery.error} onRetry={optionsQuery.refetch} />
  if ((planId && planQuery.isPending) || eligibilityQuery.isPending) return loading
  if (planQuery.error) return <ErrorState title="Couldn't load the graduation plan" error={planQuery.error} onRetry={planQuery.refetch} />
  if (existing && !existing.createdByMe) {
    return (
      <EmptyState
        icon="lock"
        title="Another advisor created this student's plan"
        description={existing.status === GRADUATION_PLAN_STATUS.DRAFT ? 'Only the advisor who created a draft can open it.' : 'The plan is with the coordinators; only the advisor who created it can open it here.'}
      />
    )
  }
  return (
    <GraduationPlanEditor
      key={`${studentId}:${user.id}`}
      studentId={studentId}
      plan={planId ? planQuery.data : null}
      options={optionsQuery.data}
      eligibility={eligibilityQuery.data}
      eligibilityError={eligibilityQuery.error}
      retryEligibility={eligibilityQuery.refetch}
      planKey={planKey}
      refresh={refresh}
    />
  )
}
