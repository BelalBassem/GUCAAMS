import { useQuery } from '@tanstack/react-query'
import { getMySchedule, getMyRegisteredCourses, getMyCourseTimetable } from '../services/scheduleService.js'

export const myScheduleQuery = { queryKey: ['schedule', 'me'], queryFn: getMySchedule }

// The signed-in student's timetable. My Courses has its own authorized reader.
// const { data: schedule, isPending, error, refetch } = useMySchedule()
export function useMySchedule() {
  return useQuery(myScheduleQuery)
}

export function useMyCourses() {
  return useQuery({ queryKey: ['my-courses', 'me'], queryFn: getMyRegisteredCourses })
}

export function useMyCourseTimetable(course) {
  return useQuery({ queryKey: ['my-courses', 'timetable', course.id], queryFn: () => getMyCourseTimetable(course) })
}
