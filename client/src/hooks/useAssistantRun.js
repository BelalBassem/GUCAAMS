import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getAssistantRun, getLatestAssistantRun, startAssistantRun } from '../services/advisorAssistantService.js'
import { ASSISTANT_RUN_STATUS } from '../utils/statuses.js'

const OPEN = [ASSISTANT_RUN_STATUS.QUEUED, ASSISTANT_RUN_STATUS.RUNNING]
export const assistantRunKey = (studentId, kind) => ['assistant-run', studentId, kind]

// The latest assistant run of one kind for a student, polled every second while
// the server is still working on it, and a mutation that starts a new one.
export default function useAssistantRun(studentId, kind, enabled = true) {
  const client = useQueryClient()
  const key = assistantRunKey(studentId, kind)
  const run = useQuery({
    queryKey: key,
    enabled: Boolean(studentId && enabled),
    retry: false,
    queryFn: async ({ queryKey }) => {
      const current = client.getQueryData(queryKey)
      return current?.id ? getAssistantRun(current.id) : getLatestAssistantRun(studentId, kind)
    },
    refetchInterval: (query) => (OPEN.includes(query.state.data?.status) ? 1000 : false),
  })
  const start = useMutation({
    mutationFn: (interests) => startAssistantRun({ studentId, kind, interests }),
    onSuccess: (started) => client.setQueryData(key, started),
  })
  return { run: run.data ?? null, query: run, start, working: OPEN.includes(run.data?.status) }
}
