// Fixture for services/courseService.js: a slice of the course catalogue.

const both = (semester) => [
  { major: 'CS', semester },
  { major: 'DMET', semester },
]
const cs = (semester) => [{ major: 'CS', semester }]
const dmet = (semester) => [{ major: 'DMET', semester }]

const course = (code, name, creditHours, type, recommendedSemesters) => ({ code, name, creditHours, type, recommendedSemesters })

export const MOCK_COURSES = [
  course('CSEN 301', 'Data Structures and Algorithms', 4, 'CORE', cs(3)),
  course('CSEN 401', 'Computer Programming Lab', 4, 'CORE', both(4)),
  course('CSEN 501', 'Database I', 4, 'CORE', cs(5)),
  course('CSEN 502', 'Theory of Computation', 4, 'CORE', cs(5)),
  course('CSEN 503', 'Computer Networks', 4, 'CORE', cs(5)),
  course('CSEN 601', 'Computer System Architecture', 4, 'CORE', both(6)),
  course('CSEN 603', 'Software Engineering', 4, 'CORE', cs(6)),
  course('DMET 501', 'Introduction to Media Engineering', 4, 'CORE', dmet(5)),
  course('DMET 502', 'Computer Graphics', 4, 'ELECTIVE', both(5)),
  course('HUMA 501', 'Communication and Presentation Skills', 2, 'HUMA', both(5)),
  course('MATH 301', 'Mathematics III', 4, 'CORE', both(3)),
  course('MATH 501', 'Numerical Analysis', 4, 'CORE', both(5)),
]
