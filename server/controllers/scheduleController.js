import Schedule from '../models/scheduleModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';

export async function getMyRegisteredCourses(req, res, next) {
  try {
    const userId = req.user._id;

    // 1. Find the current active term
    const currentTerm = await AcademicTerm.findOne({ isCurrent: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 2. Find the student's schedule for the current term
    const schedule = await Schedule.findOne({
      student: userId,
      term: currentTerm._id,
      status: { $in: ['active', 'processed'] }
    })
    .populate('template');

    if (!schedule) return res.status(404).json({ error: 'No registered schedule found for the current term' });

    const registeredCourses = [];
    let totalCreditHours = 0;

    // 3. Process each course selection in the schedule
    for (const selection of schedule.courses) {
      const offering = await CourseOffering.findById(selection.offeringId).populate('course');
      if (!offering || !offering.course) continue;

      const course = offering.course;

      // Calculate credit hours for this course (Req 32)
      const creditHours = course.lectureHours + course.tutorialHours + course.labHours;
      totalCreditHours += creditHours;

      // Resolve assigned slots for the student's group selections (Req 33)
      const details = {};

      for (const group of offering.groups) {
        if (selection.groupIds.includes(group._id)) {
          details[group.type] = {
            day: group.meetings[0]?.day,
            slot: group.meetings[0]?.slot,
            room: group.meetings[0]?.room,
            weekPattern: group.meetings[0]?.weekPattern,
          };
        }
      }

      registeredCourses.push({
        courseId: course._id,
        code: course.code,
        name: course.name,
        creditHours,
        details,
      });
    }

    return res.json({
      totalCreditHours,
      courses: registeredCourses,
    });
  } catch (error) {
    return next(error);
  }
}
