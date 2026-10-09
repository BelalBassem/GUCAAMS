import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import { isElective } from './electiveProgress.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { idOf, scheduleError } from './generatedTimetable.js';

export async function generatedOfferingReferenceBlocker(offering, session) {
  const filter = { academicTerm: offering.term, offeringIds: offering._id };
  if (await Lecture.exists(filter).session(session) || await Tutorial.exists(filter).session(session)) {
    return 'A generated lecture/tutorial/lab schedule references this offering';
  }
  if (await ElectiveSchedule.exists(filter).session(session)
    || await ElectiveDeclaration.exists({ academicTerm: offering.term, 'selections.courseOffering': offering._id }).session(session)) return 'An elective schedule or declaration references this offering';
  return null;
}

// Adding a newly published curriculum offering would make existing complete
// schedules incomplete, so publication must precede generation for that cohort.
export async function generatedCohortBlocker(offering, course, session) {
  if (isElective(course)) {
    if (await ElectiveSchedule.exists({ academicTerm: offering.term, major: { $in: course.majors } }).session(session)) return 'Elective schedules already exist; publish all elective options before generating them';
    return null;
  }
  const cohorts = (course?.recommendedSemesters ?? []).map((entry) => ({ major: entry.major, semesterNumber: entry.semester }));
  if (cohorts.length && await Lecture.exists({ academicTerm: offering.term, $or: cohorts }).session(session)) {
    return 'Lecture schedules already exist for this offering cohort; publish all curriculum offerings before generating schedules';
  }
  return null;
}

function curriculumSignature(course) {
  return JSON.stringify({
    courseType: String(course.courseType).trim().toUpperCase(), lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours,
    isArchived: Boolean(course.isArchived),
    majors: (course.majors ?? []).map(idOf).sort(),
    recommendedSemesters: (course.recommendedSemesters ?? []).map((entry) => `${idOf(entry.major)}:${entry.semester}`).sort(),
  });
}

export async function assertScheduledCourseChangeAllowed(course, changes, session) {
  const before = course.toObject ? course.toObject() : course;
  const after = { ...before, ...changes };
  if (curriculumSignature(before) === curriculumSignature(after)) return;
  const offerings = await CourseOffering.find({ course: course._id }).select('_id term').session(session);
  if (!offerings.length) return;
  const offeringIds = offerings.map((offering) => offering._id);
  const directFilter = { offeringIds: { $in: offeringIds } };
  const cohorts = [...(before.recommendedSemesters ?? []), ...(after.recommendedSemesters ?? [])]
    .map((entry) => ({ major: entry.major, semesterNumber: entry.semester }));
  const cohortFilter = { academicTerm: { $in: offerings.map((offering) => offering.term) }, $or: cohorts };
  const lectureFilter = { $or: [directFilter, ...(cohorts.length ? [cohortFilter] : [])] };
  if (await Lecture.exists(lectureFilter).session(session) || await Tutorial.exists(directFilter).session(session) || await ElectiveSchedule.exists(directFilter).session(session)) {
    throw scheduleError('Course hours, major/semester curriculum and archive status cannot change while generated schedules depend on them', 'COURSE_SCHEDULE_REFERENCED');
  }
}
