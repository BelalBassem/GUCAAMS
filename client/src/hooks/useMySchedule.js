import { useQuery } from '@tanstack/react-query'
import { getMySchedule } from '../services/scheduleService.js'

// The signed-in student's schedule and registered courses, shared by
// My Schedule and My Courses so the second page opens from the cache.
// const { data: schedule, isPending, error, refetch } = useMySchedule()
export function useMySchedule() {
  return useQuery({ queryKey: ['schedule', 'me'], queryFn: getMySchedule })
}
