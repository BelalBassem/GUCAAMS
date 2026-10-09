import { majorCode } from '../utils/formatters.js'
import apiClient, { ApiError } from './apiClient.js'

// Contract status for every function in this file: agreed with Belal (read
// from server/controllers/courseController.js and majorController.js).
// The import contract is from Belal's handoff of 6 Oct 2026.
// Every endpoint is for administrators only.

const toMajor = (major) => ({ id: major._id, name: major.name, code: majorCode(major.name), faculty: major.faculty?.name ?? '', requiredElectivesBySemester: major.requiredElectivesBySemester ?? null })

// The course as the pages use it. A deleted (archived) course is left out of
// the prerequisites: it is no longer in the catalogue.
function toCourse(course) {
  const majors = course.majors.map(toMajor)
  return {
    id: course._id,
    code: course.code,
    name: course.name,
    lectureHours: course.lectureHours,
    tutorialHours: course.tutorialHours,
    labHours: course.labHours,
    type: String(course.courseType).toUpperCase(),
    majors,
    recommendedSemesters: course.recommendedSemesters.map((entry) => {
      const major = majors.find((item) => item.id === entry.major)
      return { majorId: entry.major, major: major?.code ?? '', majorName: major?.name ?? '', faculty: major?.faculty ?? '', semester: entry.semester }
    }),
    prerequisites: (course.prerequisites ?? []).filter((prerequisite) => !prerequisite.isArchived).map(({ _id, code, name }) => ({ id: _id, code, name })),
  }
}

// The server keeps the majors and their recommended semesters in two lists
// that must name the same majors.
const toServerCourse = (values) => ({
  code: values.code,
  name: values.name,
  lectureHours: values.lectureHours,
  tutorialHours: values.tutorialHours,
  labHours: values.labHours,
  courseType: values.type,
  majors: values.recommendedSemesters.map((entry) => entry.majorId),
  recommendedSemesters: values.recommendedSemesters.map((entry) => ({ major: entry.majorId, semester: entry.semester })),
  prerequisites: values.prerequisiteIds,
})

// A deleted course is archived and keeps its code, so the code can be taken by
// a course the catalogue no longer shows.
const DUPLICATE_CODE = 'A course with this code already exists, or was deleted and still holds the code. Use a different code.'

function withFieldErrors(error) {
  if (error.status === 409) return new ApiError({ message: DUPLICATE_CODE, status: 409, fieldErrors: { code: DUPLICATE_CODE }, cause: error })
  // "Course validation failed: lectureHours: At least one course hour must be greater than zero"
  const match = /validation failed: \w+: (.+)$/.exec(error.message)
  return match ? new ApiError({ message: match[1], status: error.status, cause: error }) : error
}

async function send(request) {
  try {
    const { data } = await request()
    return { course: toCourse(data.course) }
  } catch (error) {
    throw withFieldErrors(error)
  }
}

// GET /courses
// The course catalogue, archived courses left out (req 19).
// Server:   { courses: [{ _id, code, name, lectureHours, tutorialHours, labHours, courseType,
//             majors: [{ _id, name, faculty: { _id, name } }], recommendedSemesters: [{ major (id), semester }],
//             prerequisites: [{ _id, code, name, isArchived }] }] }, sorted by code
// Returns:  { courses: [{ id, code, name, lectureHours, tutorialHours, labHours, type ('CORE' | 'ELECTIVE' | 'HUMA'),
//             majors: [{ id, name, code, faculty }],
//             recommendedSemesters: [{ majorId, major (code), majorName, faculty, semester }],
//             prerequisites: [{ id, code, name }] }] }
export async function getCatalogueCourses() {
  const { data } = await apiClient.get('/courses')
  return { courses: data.courses.map(toCourse) }
}

// POST /courses
// Adds a course to the catalogue (req 18).
// Takes:    { code, name, lectureHours, tutorialHours, labHours, type,
//             recommendedSemesters: [{ majorId, semester }], prerequisiteIds }
// Request:  { code, name, lectureHours, tutorialHours, labHours, courseType, majors: [majorId],
//             recommendedSemesters: [{ major: majorId, semester }], prerequisites: [courseId] }
// Server:   201 { course }
// Returns:  { course }, in the shape of getCatalogueCourses
// Errors:   400 with the reason; 409 the code is taken (fieldErrors.code)
export function createCourse(values) {
  return send(() => apiClient.post('/courses', toServerCourse(values)))
}

// PATCH /courses/:id
// Updates a course (req 20). Same request, response and errors as createCourse,
// plus 400 "A course cannot be its own prerequisite" and 404 when it was deleted.
export function updateCourse(id, values) {
  return send(() => apiClient.patch(`/courses/${id}`, toServerCourse(values)))
}

// DELETE /courses/:id
// Deletes a course (req 21). The server archives it: it leaves the catalogue,
// and offerings and records that use it are kept.
// Server:   204
// Errors:   404 it was already deleted
export async function deleteCourse(id) {
  await apiClient.delete(`/courses/${id}`)
}

// POST /courses/import
// Imports a CSV of courses (req 128). Every row is checked first; one invalid
// row and nothing is imported. An existing code is updated, never duplicated.
// Takes:    the File (UTF-8 CSV, 2 MB at most)
// Request:  multipart/form-data, field "file"
// Server:   200 { created, updated }
// Returns:  { created, updated }
// Errors:   400 { error, rowErrors: [{ row, message }] }, kept on the error as rowErrors;
//           413 the file is larger than 2 MB
export async function importCourses(file) {
  const body = new FormData()
  body.append('file', file)
  try {
    const { data } = await apiClient.post('/courses/import', body)
    return { created: data.created, updated: data.updated }
  } catch (error) {
    const message = error.status === 413 ? 'The file is larger than 2 MB. Split it into smaller files.' : error.message
    const failure = new ApiError({ message, status: error.status, cause: error.cause })
    failure.rowErrors = error.cause?.response?.data?.rowErrors ?? []
    throw failure
  }
}

// GET /majors
// Server:   { majors: [{ _id, name, faculty: { _id, name } }] }
// Returns:  { majors: [{ id, name, code ('CSEN'), faculty ('MET') }] }
export async function getMajors() {
  const { data } = await apiClient.get('/majors')
  return { majors: data.majors.map(toMajor) }
}

export async function updateElectiveRequirements(id, requiredElectivesBySemester) {
  const { data } = await apiClient.patch(`/majors/${id}/elective-requirements`, { requiredElectivesBySemester })
  return toMajor(data.major)
}
