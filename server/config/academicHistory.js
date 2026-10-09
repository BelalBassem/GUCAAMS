import { deriveTermDetails } from './termDetails.js';
import { recommendedSemester } from './studentStanding.js';

export function remainingCurriculumCourses(catalogue, student, passedIds, enrolledIds) {
  return catalogue.filter((course) => {
    const semester = recommendedSemester(course, student.major);
    const id = String(course._id);
    return !course.isArchived && Number.isInteger(semester) && semester > 0
      && semester <= student.currentSemester && !passedIds.has(id) && !enrolledIds.has(id);
  });
}

const SEASON_KEYS = {
  Winter: 'winter', Spring: 'spring', 'Summer Round 1': 'summerRound1',
  'Summer Round 2': 'summerRound2', 'Spring Makeup': 'springMakeup', 'Summer Makeup': 'summerMakeup',
};

// Assessment rows are a presentation of one enrollment, never new GPA records.
export function projectTranscript(records, academicYear) {
  const rows = records.flatMap((record) => {
    const assessments = record.assessmentHistory?.length ? record.assessmentHistory
      : [{ attemptNumber: 0, term: record.term, grade: record.grade }];
    return assessments.map((assessment) => {
      const term = assessment.term?.name ? assessment.term : assessment.attemptNumber === 0 ? record.term : null;
      const details = term?.name ? deriveTermDetails(term.name) : null;
      if (!details || !SEASON_KEYS[details.season]) return null;
      return {
        id: assessment.attemptNumber === 0 ? record._id : `${record._id}:makeup:${assessment.attemptNumber}`,
        ...(record.assessmentHistory?.length ? { recordId: record._id, attemptNumber: assessment.attemptNumber, assessmentTerm: term.name } : {}),
        academicYear: details.academicYear, seasonKey: SEASON_KEYS[details.season],
        code: record.course?.code ?? 'Unknown', name: record.course?.name ?? 'Unknown',
        creditHours: record.course ? record.course.lectureHours + record.course.tutorialHours + record.course.labHours : 0,
        grade: assessment.grade,
        ...(record.courseworkGrade !== undefined ? { courseworkGrade: record.courseworkGrade } : {}),
      };
    }).filter(Boolean);
  });
  const years = [...new Set(rows.map((row) => row.academicYear))].sort().reverse().map((year) => ({ id: year, label: year }));
  const selectedYearResults = Object.fromEntries(Object.values(SEASON_KEYS).map((key) => [key, []]));
  for (const { academicYear: year, seasonKey, ...row } of rows) {
    if (academicYear && year === academicYear) selectedYearResults[seasonKey].push(row);
  }
  return { years, selectedYearResults };
}
