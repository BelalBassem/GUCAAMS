import { majorCode } from '../utils/formatters.js'
import apiClient from './apiClient.js'

// Contract status for every function in this file: agreed with Belal (read
// from server/controllers/courseController.js and majorController.js).
// Both endpoints are for administrators only.

const toMajor = (major) => ({ id: major._id, name: major.name, code: majorCode(major.name) })

// GET /courses
// The course catalogue, archived courses left out (req 18).
// Server:   { courses: [{ _id, code, name, lectureHours, tutorialHours, labHours, courseType,
//             majors: [{ _id, name, faculty }], recommendedSemesters: [{ major (id), semester }], prerequisites }] }
// Returns:  { courses: [{ id, code, name, lectureHours, tutorialHours, labHours, type ('CORE' | 'HUMA' ...),
//             majors: [{ id, name, code }], recommendedSemesters: [{ majorId, major (code), majorName, semester }] }] }
export async function getCatalogueCourses() {
  const { data } = await apiClient.get('/courses')
  const courses = data.courses.map((course) => {
    const majors = course.majors.map(toMajor)
    return {
      id: course._id,
      code: course.code,
      name: course.name,
      lectureHours: course.lectureHours,
      tutorialHours: course.tutorialHours,
      labHours: course.labHours,
      type: course.courseType,
      majors,
      recommendedSemesters: course.recommendedSemesters.map((entry) => {
        const major = majors.find((item) => item.id === entry.major)
        return { majorId: entry.major, major: major?.code ?? '', majorName: major?.name ?? '', semester: entry.semester }
      }),
    }
  })
  return { courses }
}

// GET /majors
// Server:   { majors: [{ _id, name, faculty: { _id, name } }] }
// Returns:  { majors: [{ id, name, code ('CSEN') }] }
export async function getMajors() {
  const { data } = await apiClient.get('/majors')
  return { majors: data.majors.map(toMajor) }
}
