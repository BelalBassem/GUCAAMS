import { MOCK_COURSES } from '../mocks/courses.js'
import apiClient, { USE_MOCKS, mockResponse } from './apiClient.js'

// Contract status for every function in this file: proposed (Belal).

// GET /courses
// The course catalogue (req 18).
// Response: { courses: [{ code, name, creditHours, type ('CORE' | 'ELECTIVE' | 'HUMA'), recommendedSemesters: [{ major, semester }] }] }
export async function getCatalogueCourses() {
  if (USE_MOCKS) return mockResponse({ courses: MOCK_COURSES })
  const { data } = await apiClient.get('/courses')
  return data
}
