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
  const changed = apply.error?.code === 'SCHEDULE_CHANGED'

  return (
    <AssistantRunPanel
      id="assistant-schedules"
      title="Schedule options"
      description="The agent decides what matters for this student, asks the scheduling engine for schedules that follow every advising rule, and picks three different ones."
      action={{ label: 'Suggest 3 schedules', again: 'Suggest again', variant: 'primary', disabledReason: startReason }}
      onStart={() => state.start.mutate(interests)}
      state={state}
      emptyText={noDraft ? 'This student has no draft for the active term yet.' : 'No suggestions yet. The agent uses the student\'s preferences, record and the interests above.'}
    >
      {noDraft ? (
        <Alert tone="info" title="A draft is needed" action={<Button size="sm" to={`/students/${student.id}/builder`}>Open Schedule Builder</Button>}>
          Create the student&apos;s draft in Schedule Builder, then come back for suggestions.
        </Alert>
      ) : null}
      {state.run?.result?.outstandingMandatory?.length ? (
        <Alert tone="warning" title="Mandatory courses beyond this term's allowance">
          {state.run.result.outstandingMandatory.map((course) => course.code).join(', ')} stay outstanding. Consider extra hours or a term exemption.
        </Alert>
      ) : null}
      <div className="flex flex-col gap-3">
        {options.map((option, index) => (
          <ScheduleOptionCard key={option.id} option={option} index={index} applied={state.run.applied?.optionId === option.id}
            onApply={setChoice} applyDisabledReason={!draft ? 'The draft is not loaded' : processed ? 'The schedule is processed' : undefined} />
        ))}
      </div>
      <ConfirmDialog
        open={Boolean(choice)}
        tone="default"
        icon="check"
        title={choice ? `Apply "${choice.title}" to the draft?` : ''}
        description="This replaces every course and meeting in the student's draft with this option. The server checks it again before saving, and the draft stays editable in Schedule Builder."
        confirmLabel={changed ? 'Use the latest draft' : 'Apply option'}
        loading={apply.isPending}
        error={apply.error ? (changed ? 'The draft changed since these options were made. Suggest again to use the latest draft.' : apply.error.message) : null}
        onCancel={() => { setChoice(null); apply.reset() }}
        onConfirm={() => (changed ? draftQuery.refetch().then(() => apply.reset()) : apply.mutate(choice))}
      />
    </AssistantRunPanel>
  )
}
