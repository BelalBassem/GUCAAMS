import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { useToast } from '../../hooks/useToast.js'
import useAssistantRun, { assistantRunKey } from '../../hooks/useAssistantRun.js'
import { builderKey } from '../../hooks/useAdvisingBuilder.js'
import { getAdvisingSchedule } from '../../services/builderService.js'
import { ASSISTANT_KINDS, applyAssistantOption } from '../../services/advisorAssistantService.js'
import { ADVISING_STATUS } from '../../utils/statuses.js'
import { invalidateWorkflow } from '../../utils/workflow.js'
import AssistantRunPanel from './AssistantRunPanel.jsx'
import ScheduleOptionCard from './ScheduleOptionCard.jsx'

// Section 1 of the AI Assistant tab: the agent proposes three valid schedules
// for the student's active-term draft; the Advisor applies one in a single step.
export default function ScheduleSuggestions({ student, interests }) {
  const client = useQueryClient()
  const toast = useToast()
  const state = useAssistantRun(student.id, ASSISTANT_KINDS.SCHEDULE)
  const draftQuery = useQuery({ queryKey: builderKey(student.id), queryFn: () => getAdvisingSchedule(student.id), retry: false })
  const draft = draftQuery.data
  const [choice, setChoice] = useState(null)
  const apply = useMutation({
    mutationFn: (option) => applyAssistantOption(state.run.id, option.id, draft.revision),
    onSuccess: async (schedule, option) => {
      client.setQueryData(builderKey(student.id), (previous) => (previous ? { ...previous, ...schedule } : schedule))
      setChoice(null)
      toast.success(`${option.title} applied to the draft`, { description: schedule.validation?.valid ? 'The schedule passes every check.' : 'Open Schedule Builder to review it.' })
      await Promise.all([
        ...['builder-options', 'builder-slots', 'schedule', 'student'].map((name) => client.invalidateQueries({ queryKey: [name] })),
        client.invalidateQueries({ queryKey: assistantRunKey(student.id, ASSISTANT_KINDS.SCHEDULE) }),
        invalidateWorkflow(client),
      ])
    },
  })

  const noDraft = draftQuery.isSuccess && !draft
  const processed = draft?.status === ADVISING_STATUS.PROCESSED
  const startReason = draftQuery.isPending ? 'Loading the draft…' : noDraft ? 'Create the draft in Schedule Builder first' : processed ? 'The schedule is processed; reopen it in Schedule Builder to change it' : undefined
  const options = state.run?.result?.options ?? []
  const freeDayRequests = state.run?.result?.freeDayRequests ?? []
  const letterOf = (optionId) => String.fromCharCode(65 + options.findIndex((option) => option.id === optionId))
  const lettersOf = (ids) => { const letters = ids.map(letterOf); return letters.length < 2 ? letters.join('') : `${letters.slice(0, -1).join(', ')} and ${letters[letters.length - 1]}` }
  const changed = apply.error?.code === 'SCHEDULE_CHANGED'

  return (
    <AssistantRunPanel
      id="assistant-schedules"
      title="Schedule options"
      description="Three valid schedules, chosen by the agent."
      action={{ label: 'Suggest 3 schedules', again: 'Suggest again', variant: 'primary', disabledReason: startReason }}
      onStart={() => state.start.mutate(interests)}
      state={state}
      emptyText={noDraft ? 'No draft for the active term yet.' : 'No suggestions yet.'}
    >
      {noDraft ? (
        <Alert tone="info" title="Create the draft in Schedule Builder first." action={<Button size="sm" to={`/students/${student.id}/builder`}>Open Schedule Builder</Button>} />
      ) : null}
      {state.run?.result?.outstandingMandatory?.length ? (
        <Alert tone="warning" title="Over the allowance:">
          {state.run.result.outstandingMandatory.map((course) => course.code).join(', ')} stay outstanding.
        </Alert>
      ) : null}
      {options.length > 0 && state.run.result.interests && !state.run.result.interests.matchedCodes.length ? (
        <Alert tone="info" title={`No elective covers ${state.run.result.interests.terms.join(' ')}.`}>Electives were chosen by grades instead.</Alert>
      ) : null}
      {freeDayRequests.filter((request) => !request.possible).map((request) => (
        <Alert key={request.day} tone="warning" title={`${request.label} can't be kept off.`}>{request.detail}</Alert>
      ))}
      {freeDayRequests.filter((request) => request.possible && request.optionIds.length && request.optionIds.length < options.length).map((request) => (
        <Alert key={request.day} tone="success" title={`${request.label} off: option ${lettersOf(request.optionIds)} only.`} />
      ))}
      <div className="flex flex-col gap-3">
        {options.map((option, index) => (
          <ScheduleOptionCard key={option.id} option={option} index={index} applied={state.run.applied?.optionId === option.id}
            requestedFreeDays={freeDayRequests}
            onApply={setChoice} applyDisabledReason={!draft ? 'The draft is not loaded' : processed ? 'The schedule is processed' : undefined} />
        ))}
      </div>
      <ConfirmDialog
        open={Boolean(choice)}
        tone="default"
        icon="check"
        title={choice ? `Apply "${choice.title}" to the draft?` : ''}
        description="Replaces the draft's courses and meetings. It stays editable in Schedule Builder."
        confirmLabel={changed ? 'Use the latest draft' : 'Apply option'}
        loading={apply.isPending}
        error={apply.error ? (changed ? 'The draft changed since these options were made. Suggest again to use the latest draft.' : apply.error.message) : null}
        onCancel={() => { setChoice(null); apply.reset() }}
        onConfirm={() => (changed ? draftQuery.refetch().then(() => apply.reset()) : apply.mutate(choice))}
      />
    </AssistantRunPanel>
  )
}
