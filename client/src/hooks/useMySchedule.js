import { useQuery } from '@tanstack/react-query'
import { getMySchedule, getMyRegisteredCourses } from '../services/scheduleService.js'

// The signed-in student's timetable. My Courses has its own authorized reader.
// const { data: schedule, isPending, error, refetch } = useMySchedule()
export function useMySchedule() {
  return useQuery({ queryKey: ['schedule', 'me'], queryFn: getMySchedule })
}

export function useMyCourses() {
  return useQuery({ queryKey: ['my-courses', 'me'], queryFn: getMyRegisteredCourses })
}
