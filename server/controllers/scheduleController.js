import Schedule from '../models/scheduleModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import AcademicTerm from '../models/termModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import User from '../models/userModel.js';

export async function getMyRegisteredCourses(req, res, next) {
  try {
    const userId = req.user._id;

    // 1. Find the current active term
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 2. Find the student's schedule for the current term
    const schedule = await Schedule.findOne({
      student: userId,
      term: currentTerm._id,
      status: 'processed'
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

export async function getSwapEligibleGroups(req, res, next) {
  try {
    const userId = req.user._id;

    // 1. Find current term
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 2. Get the student's current courses
    const schedule = await Schedule.findOne({ student: userId, term: currentTerm._id, status: 'processed' });
    if (!schedule) return res.status(404).json({ error: 'No processed schedule found for the current term' });

    // Resolve the current student's course codes
    const studentCourseCodes = new Set();
    for (const selection of schedule.courses) {
      const offering = await CourseOffering.findById(selection.offeringId).populate('course');
      if (offering && offering.course) {
        studentCourseCodes.add(offering.course.code);
      }
    }

    // 3. Find all templates in the same term
    const templates = await StandardScheduleTemplate.find({ term: currentTerm._id, status: 'published' });

    const eligibleGroups = [];

    for (const template of templates) {
      // Resolve the course codes for this template
      const templateCourseCodes = new Set();
      for (const selection of template.courses) {
        const offering = await CourseOffering.findById(selection.offeringId).populate('course');
        if (offering && offering.course) {
          templateCourseCodes.add(offering.course.code);
        }
      }

      // Check for exact match (same size and same elements)
      if (templateCourseCodes.size === studentCourseCodes.size) {
        const isMatch = [...studentCourseCodes].every(code => templateCourseCodes.has(code));

        if (isMatch) {
          // Resolve the full weekly schedule for this template
          const fullSchedule = [];
          for (const selection of template.courses) {
            const offering = await CourseOffering.findById(selection.offeringId).populate('course');
            if (!offering || !offering.course) continue;

            const courseSlots = [];
            for (const group of offering.groups) {
              // Only include groups that are actually part of this template's selection
              if (selection.groupIds.includes(group._id)) {
                courseSlots.push({
                  type: group.type,
                  day: group.meetings[0]?.day,
                  slot: group.meetings[0]?.slot,
                  room: group.meetings[0]?.room,
                  weekPattern: group.meetings[0]?.weekPattern,
                });
              }
            }

            fullSchedule.push({
              courseCode: offering.course.code,
              courseName: offering.course.name,
              slots: courseSlots
            });
          }

          eligibleGroups.push({
            studyGroupNumber: template.studyGroupNumber,
            schedule: fullSchedule
          });
        }
      }
    }

    return res.json({ eligibleGroups });
  } catch (error) {
    return next(error);
  }
}

export async function getStudentSchedule(req, res, next) {
  try {
    const viewerId = req.user._id;
    const viewerRole = req.user.role;
    const targetStudentId = req.params.studentId;

    // 1. Find current term
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 2. Role-Based Access & Visibility Logic
    const targetStudent = await User.findById(targetStudentId);
    if (!targetStudent) return res.status(404).json({ error: 'Student not found' });

    let allowedStatuses = [];

    if (viewerRole === 'administrator') {
      // Admin sees everything
      allowedStatuses = ['draft', 'Ready for Student Review', 'processed'];
    } else if (viewerRole === 'coordinator' || viewerRole === 'advisor') {
      // Staff see all advising student schedules
      if (targetStudent.role !== 'advising_student') {
        return res.status(403).json({ error: 'Access denied: this student is not an advising student' });
      }
      allowedStatuses = ['draft', 'Ready for Student Review', 'processed'];
    } else if (viewerRole === 'normal_student' || viewerRole === 'advising_student') {
      // Students see only their own
      if (String(viewerId) !== String(targetStudentId)) {
        return res.status(403).json({ error: 'Access denied: you can only view your own schedule' });
      }

      if (viewerRole === 'normal_student') {
        allowedStatuses = ['processed'];
      } else {
        // Advising students see processed or Review-Ready
        allowedStatuses = ['Ready for Student Review', 'processed'];
      }
    } else {
      return res.status(403).json({ error: 'Access denied: unauthorized role' });
    }

    // 3. Fetch Schedule
    const schedule = await Schedule.findOne({
      student: targetStudentId,
      term: currentTerm._id,
      status: { $in: allowedStatuses }
    }).populate('template');

    if (!schedule) return res.status(404).json({ error: 'No viewable schedule found for this student in the current term' });

    // 4. Resolve Timetable
    const timetable = [];
    for (const selection of schedule.courses) {
      const offering = await CourseOffering.findById(selection.offeringId).populate('course');
      if (!offering || !offering.course) continue;

      const courseSlots = [];
      for (const group of offering.groups) {
        if (selection.groupIds.includes(group._id)) {
          courseSlots.push({
            type: group.type,
            day: group.meetings[0]?.day,
            slot: group.meetings[0]?.slot,
            room: group.meetings[0]?.room,
            weekPattern: group.meetings[0]?.weekPattern,
          });
        }
      }

      timetable.push({
        courseCode: offering.course.code,
        courseName: offering.course.name,
        slots: courseSlots
      });
    }

    return res.json({
      student: {
        fullName: targetStudent.fullName,
        studentId: targetStudent.studentId,
        major: targetStudent.major,
        semester: targetStudent.currentSemester
      },
      status: schedule.status,
      timetable
    });
  } catch (error) {
    return next(error);
  }
}
