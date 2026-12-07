import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Meter from '../../components/ui/Meter.jsx'
import { useToast } from '../../hooks/useToast.js'
import useAssistantRun, { assistantRunKey } from '../../hooks/useAssistantRun.js'
import { ASSISTANT_KINDS } from '../../services/advisorAssistantService.js'
import { createGraduationPlan, updateGraduationPlan } from '../../services/graduationPlanService.js'
import { GRADUATION_PLAN_STATUS } from '../../utils/statuses.js'
import AssistantRunPanel from './AssistantRunPanel.jsx'

// Section 3 of the AI Assistant tab: every remaining course placed over the
// plan's four terms, checked with the plan editor's own rules. Applying saves
// it as the Advisor's private draft plan through the existing plan API.
export default function GraduationPlanProposal({ student, interests }) {
  const client = useQueryClient()
  const toast = useToast()
  const state = useAssistantRun(student.id, ASSISTANT_KINDS.GRADUATION_PLAN)
  const [confirming, setConfirming] = useState(false)
  const result = state.run?.result
  const plan = result?.plan
  const existing = result?.existingPlan
  const save = useMutation({
    mutationFn: () => {
      const placements = plan.entries.map((entry) => ({ courseId: entry.courseId, termKey: entry.term }))
      return existing?.status === GRADUATION_PLAN_STATUS.DRAFT ? updateGraduationPlan(existing.id, placements) : createGraduationPlan(student.id, placements)
    },
    onSuccess: async () => {
      setConfirming(false)
      toast.success('Proposal saved as the draft graduation plan', { description: 'Review and submit it from the Graduation Plan tab.' })
      await Promise.all([
        client.invalidateQueries({ queryKey: ['graduation-plan-options'] }),
        client.invalidateQueries({ queryKey: ['student-graduation-plan'] }),
        client.invalidateQueries({ queryKey: assistantRunKey(student.id, ASSISTANT_KINDS.GRADUATION_PLAN) }),
      ])
    },
  })
  const submitted = existing && existing.status !== GRADUATION_PLAN_STATUS.DRAFT
  return (
    <AssistantRunPanel
      id="assistant-plan"
      title="Graduation plan proposal"
      description="Places every remaining course in the four planning terms by season, prerequisites and credit limits, preferring terms that need no extra hours."
      action={{ label: 'Propose a plan', again: 'Propose again' }}
      onStart={() => state.start.mutate(interests)}
      state={state}
      emptyText="No proposal yet. Electives are chosen from the ranking, so the interests above count here too."
    >
      {plan ? (
        <>
          <p className="text-body text-ink">{result.summary}</p>
          {result.risks?.length ? (
            <Alert tone="warning" title="Check before applying">
              {result.risks.map((risk) => <span key={risk} className="mt-1 block">{risk}</span>)}
            </Alert>
          ) : null}
          <ol className="flex flex-col divide-y divide-line rounded-md border border-line">
            {plan.terms.map((term) => (
              <li key={term.name} className="flex flex-col gap-2 px-3 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-body font-medium text-ink-strong">{term.name}</span>
                  {term.semester ? <span className="text-caption text-ink-muted">Semester {term.semester}</span> : null}
                  {term.extraHoursNeeded ? <Badge tone="warning">{term.extraHoursNeeded} extra hours</Badge> : null}
                  <span className="ml-auto flex items-center gap-2">
                    <Meter value={term.plannedHours} max={term.creditLimit || 1} label={`Hours planned in ${term.name}`} className="w-24" />
                    <span className="font-mono text-caption text-ink-strong">{term.plannedHours} / {term.standardLimit} h</span>
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {term.courses.length
                    ? term.courses.map((code) => <span key={code} className="rounded-sm bg-surface-sunken px-1.5 py-0.5 font-mono text-caption text-ink-strong ring-1 ring-inset ring-line">{code}</span>)
                    : <span className="text-caption text-ink-muted">Nothing planned</span>}
                </div>
              </li>
            ))}
          </ol>
          {plan.problems?.length ? (
            <Alert tone="danger" title="The plan editor would refuse this">{plan.problems.map((problem) => problem.message).join(' ')}</Alert>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {existing ? <span className="text-small text-ink-muted">{submitted ? 'A plan is already submitted for this student.' : 'Applying replaces the placements of your current draft plan.'}</span> : null}
            <Button variant="secondary" to={`/students/${student.id}/graduation-plan`}>Open Graduation Plan</Button>
            <Button variant="dark" icon="check" onClick={() => setConfirming(true)}
              disabledReason={submitted ? 'A submitted plan cannot be changed' : plan.problems?.length ? 'Fix the problems first' : !plan.entries.length ? 'Nothing to place' : undefined}>
              Save as draft plan
            </Button>
          </div>
          <ConfirmDialog
            open={confirming}
            tone="default"
            icon="check"
            title="Save this proposal as the draft graduation plan?"
            description={existing ? 'Every placement in your current draft is replaced by this proposal. It stays a private draft until you submit it.' : 'A private draft plan is created with these placements. Nothing is sent to the Coordinator until you submit it.'}
            confirmLabel="Save draft plan"
            loading={save.isPending}
            error={save.error?.message ?? null}
            onCancel={() => { setConfirming(false); save.reset() }}
            onConfirm={() => save.mutate()}
          />
        </>
      ) : null}
    </AssistantRunPanel>
  )
}
