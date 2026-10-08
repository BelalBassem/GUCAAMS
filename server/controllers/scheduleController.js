import Schedule from '../models/scheduleModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import AcademicTerm from '../models/termModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import User from '../models/userModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import { combineDays } from '../config/generatedTimetable.js';

export async function getMyRegisteredCourses(req, res, next) {
  try {
    const userId = req.user._id;

    // 1. Find the current active term
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 2. Find the student's assigned group linkage
    const studentAssign = await StudentSchedule.findOne({
      student: userId,
      academicTerm: currentTerm._id,
    });

    if (!studentAssign) return res.status(404).json({ error: 'No assigned study group found for the current term' });

    // 3. Resolve the combined schedule
    const lecture = await LectureTemplate.findOne({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
    });

    const tutorials = await TutorialTemplate.find({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
      tutorialNumber: studentAssign.tutorialNumber,
    });

    if (!lecture) return res.status(404).json({ error: 'Lecture template not found for your assigned group' });

    const combinedDays = combineDays([lecture, ...tutorials]);

    // 4. Extract registered courses and credit hours
    const registeredCourses = [];
    let totalCreditHours = 0;

    // We need to map the meetings back to their courses
    const courseIds = new Set();
    for (const day of Object.values(combinedDays)) {
      for (const cell of day) {
        for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
          const meeting = cell[pattern];
          if (meeting?.courseOffering) courseIds.add(meeting.courseOffering);
        }
      }
    }

    for (const offeringId of courseIds) {
      const offering = await CourseOffering.findById(offeringId).populate('course');
      if (!offering || !offering.course) continue;

      const course = offering.course;
      const creditHours = course.lectureHours + course.tutorialHours + course.labHours;
      totalCreditHours += creditHours;

      // Resolve slots for this specific course from the combined schedule
      const details = {};
      for (const dayName of Object.keys(combinedDays)) {
        const daySlots = combinedDays[dayName];
        for (let i = 0; i < daySlots.length; i++) {
          const cell = daySlots[i];
          for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
            const meeting = cell[pattern];
            if (meeting?.courseOffering && String(meeting.courseOffering) === String(offeringId)) {
              const type = meeting.componentType || 'LECTURE';
              if (!details[type]) details[type] = [];
              details[type].push({
                day: dayName,
                slot: i + 1,
                room: meeting.room,
                weekPattern: pattern === 'everyWeek' ? 'EVERY_WEEK' : (pattern === 'oddWeeks' ? 'ODD_WEEKS' : 'EVEN_WEEKS'),
                groupNumber: meeting.groupNumber,
                instructors: meeting.instructor ? [meeting.instructor] : [],
              });
            }
          }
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

    // 2. Get the student's current assignment
    const studentAssign = await StudentSchedule.findOne({
      student: userId,
      academicTerm: currentTerm._id,
    });
    if (!studentAssign) return res.status(404).json({ error: 'No processed schedule found for the current term' });

    // Resolve the current student's course codes
    const studentCourseCodes = new Set();
    const lecture = await LectureTemplate.findOne({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
    });
    const tutorials = await TutorialTemplate.find({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
      tutorialNumber: studentAssign.tutorialNumber,
    });

    const combined = combineDays([lecture, ...tutorials]);
    for (const day of Object.values(combined)) {
      for (const cell of day) {
        for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
          const meeting = cell[pattern];
          if (meeting?.courseOffering) {
            const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
            if (offering?.course) studentCourseCodes.add(offering.course.code);
          }
        }
      }
    }

    // 3. Find all templates in the same term/major/semester
    const otherLectures = await LectureTemplate.find({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
    });

    const eligibleGroups = [];

    for (const otherLecture of otherLectures) {
      // Skip the student's own group
      if (otherLecture.groupNumber === studentAssign.groupNumber) continue;

      // Resolve course codes for this other group
      const otherCourseCodes = new Set();
      const otherTutorials = await TutorialTemplate.find({
        academicTerm: currentTerm._id,
        major: studentAssign.major,
        semesterNumber: studentAssign.semesterNumber,
        groupNumber: otherLecture.groupNumber,
      });

      const allOtherTemplates = [otherLecture, ...otherTutorials];
      const otherCombined = combineDays(allOtherTemplates);

      for (const day of Object.values(otherCombined)) {
        for (const cell of day) {
          for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
            const meeting = cell[pattern];
            if (meeting?.courseOffering) {
              const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
              if (offering?.course) otherCourseCodes.add(offering.course.code);
            }
          }
        }
      }

      // Check for exact match of course codes
      if (otherCourseCodes.size === studentCourseCodes.size) {
        const isMatch = [...studentCourseCodes].every(code => otherCourseCodes.has(code));

        if (isMatch) {
          const fullSchedule = [];
          for (const dayName of Object.keys(otherCombined)) {
            const daySlots = otherCombined[dayName];
            for (let i = 0; i < daySlots.length; i++) {
              const cell = daySlots[i];
              for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
                const meeting = cell[pattern];
                if (meeting?.courseOffering) {
                  const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
                  if (!offering || !offering.course) continue;
                  fullSchedule.push({
                    courseCode: offering.course.code,
                    courseName: offering.course.name,
                    day: dayName,
                    slot: i + 1,
                    type: meeting.componentType || 'LECTURE',
                    room: meeting.room,
                    weekPattern: pattern === 'everyWeek' ? 'EVERY_WEEK' : (pattern === 'oddWeeks' ? 'ODD_WEEKS' : 'EVEN_WEEKS'),
                    groupNumber: meeting.groupNumber,
                    instructors: meeting.instructor ? [meeting.instructor] : [],
                  });
                }
              }
            }
          }

          eligibleGroups.push({
            studyGroupNumber: otherLecture.groupNumber,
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
      allowedStatuses = ['draft', 'Ready for Student Review', 'processed'];
    } else if (viewerRole === 'coordinator' || viewerRole === 'advisor') {
      if (targetStudent.role !== 'advising_student') {
        return res.status(403).json({ error: 'Access denied: this student is not an advising student' });
      }
      allowedStatuses = ['draft', 'Ready for Student Review', 'processed'];
    } else if (viewerRole === 'normal_student' || viewerRole === 'advising_student') {
      if (String(viewerId) !== String(targetStudentId)) {
        return res.status(403).json({ error: 'Access denied: you can only view your own schedule' });
      }

      if (viewerRole === 'normal_student') {
        allowedStatuses = ['processed'];
      } else {
        allowedStatuses = ['Ready for Student Review', 'processed'];
      }
    } else {
      return res.status(403).json({ error: 'Access denied: unauthorized role' });
    }

    // 3. Fetch Schedule (StudentSchedule linkage)
    const studentAssign = await StudentSchedule.findOne({
      student: targetStudentId,
      academicTerm: currentTerm._id,
    });

    if (!studentAssign) return res.status(404).json({ error: 'No viewable schedule found for this student in the current term' });

    // 4. Resolve Combined Timetable
    const lecture = await LectureTemplate.findOne({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
    });
    const tutorials = await TutorialTemplate.find({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
      tutorialNumber: studentAssign.tutorialNumber,
    });

    if (!lecture) return res.status(404).json({ error: 'Template not found' });
    const combined = combineDays([lecture, ...tutorials]);

    const timetable = [];
    for (const dayName of Object.keys(combined)) {
      const daySlots = combined[dayName];
      for (let i = 0; i < daySlots.length; i++) {
        const cell = daySlots[i];
        for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
          const meeting = cell[pattern];
          if (meeting?.courseOffering) {
            const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
            if (!offering || !offering.course) continue;
            timetable.push({
              courseCode: offering.course.code,
              courseName: offering.course.name,
              slots: [{
                type: meeting.componentType || 'LECTURE',
                day: dayName,
                slot: i + 1,
                room: meeting.room,
                weekPattern: pattern === 'everyWeek' ? 'EVERY_WEEK' : (pattern === 'oddWeeks' ? 'ODD_WEEKS' : 'EVEN_WEEKS'),
                groupNumber: meeting.groupNumber,
                instructors: meeting.instructor ? [meeting.instructor] : [],
              }]
            });
          }
        }
      }
    }

    // Group slots by course for frontend consistency
    const groupedTimetable = [];
    const courseMap = new Map();
    for (const item of timetable) {
      if (!courseMap.has(item.courseCode)) {
        courseMap.set(item.courseCode, {
          courseCode: item.courseCode,
          courseName: item.courseName,
          slots: []
        });
        groupedTimetable.push(courseMap.get(item.courseCode));
      }
      courseMap.get(item.courseCode).slots.push(...item.slots);
    }

    return res.json({
      student: {
        fullName: targetStudent.fullName,
        studentId: targetStudent.studentId,
        major: targetStudent.major,
        semester: targetStudent.currentSemester
      },
      timetable: groupedTimetable
    });
  } catch (error) {
    return next(error);
  }
}
 studentAssign.tutorialNumber,
    });

    const combined = combineDays([lecture, ...tutorials]);
    for (const day of Object.values(combined)) {
      for (const cell of day) {
        for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
          const meeting = cell[pattern];
          if (meeting?.courseOffering) {
            const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
            if (offering?.course) studentCourseCodes.add(offering.course.code);
          }
        }
      }
    }

    // 3. Find all templates in the same term/major/semester
    const otherLectures = await LectureTemplate.find({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
    });

    const eligibleGroups = [];

    for (const otherLecture of otherLectures) {
      // Skip the student's own group
      if (otherLecture.groupNumber === studentAssign.groupNumber) continue;

      // Resolve course codes for this other group
      const otherCourseCodes = new Set();
      const otherTutorials = await TutorialTemplate.find({
        academicTerm: currentTerm._id,
        major: studentAssign.major,
        semesterNumber: studentAssign.semesterNumber,
        groupNumber: otherLecture.groupNumber,
        // We assume a swap is eligible if ANY tutorial group in that lecture group matches the courses
        // but usually, a whole-schedule swap means swapping the entire cohort group.
        // For simplicity, we check if the lecture group contains the same courses.
      });

      const allOtherTemplates = [otherLecture, ...otherTutorials];
      const otherCombined = combineDays(allOtherTemplates);

      for (const day of Object.values(otherCombined)) {
        for (const cell of day) {
          for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
            const meeting = cell[pattern];
            if (meeting?.courseOffering) {
              const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
              if (offering?.course) otherCourseCodes.add(offering.course.code);
            }
          }
        }
      }

      // Check for exact match of course codes
      if (otherCourseCodes.size === studentCourseCodes.size) {
        const isMatch = [...studentCourseCodes].every(code => otherCourseCodes.has(code));

        if (isMatch) {
          const fullSchedule = [];
          for (const dayName of Object.keys(otherCombined)) {
            const daySlots = otherCombined[dayName];
            for (let i = 0; i < daySlots.length; i++) {
              const cell = daySlots[i];
              for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
                const meeting = cell[pattern];
                if (meeting?.courseOffering) {
                  const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
                  if (!offering || !offering.course) continue;
                  fullSchedule.push({
                    courseCode: offering.course.code,
                    courseName: offering.course.name,
                    day: dayName,
                    slot: i + 1,
                    type: meeting.componentType || 'LECTURE',
                    room: meeting.room,
                    weekPattern: pattern === 'everyWeek' ? 'EVERY_WEEK' : (pattern === 'oddWeeks' ? 'ODD_WEEKS' : 'EVEN_WEEKS'),
                  });
                }
              }
            }
          }

          eligibleGroups.push({
            studyGroupNumber: otherLecture.groupNumber,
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
      allowedStatuses = ['draft', 'Ready for Student Review', 'processed'];
    } else if (viewerRole === 'coordinator' || viewerRole === 'advisor') {
      if (targetStudent.role !== 'advising_student') {
        return res.status(403).json({ error: 'Access denied: this student is not an advising student' });
      }
      allowedStatuses = ['draft', 'Ready for Student Review', 'processed'];
    } else if (viewerRole === 'normal_student' || viewerRole === 'advising_student') {
      if (String(viewerId) !== String(targetStudentId)) {
        return res.status(403).json({ error: 'Access denied: you can only view your own schedule' });
      }

      if (viewerRole === 'normal_student') {
        allowedStatuses = ['processed'];
      } else {
        allowedStatuses = ['Ready for Student Review', 'processed'];
      }
    } else {
      return res.status(403).json({ error: 'Access denied: unauthorized role' });
    }

    // 3. Fetch Schedule (StudentSchedule linkage)
    const studentAssign = await StudentSchedule.findOne({
      student: targetStudentId,
      academicTerm: currentTerm._id,
    });

    if (!studentAssign) return res.status(404).json({ error: 'No viewable schedule found for this student in the current term' });

    // 4. Resolve Combined Timetable
    const lecture = await LectureTemplate.findOne({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
    });
    const tutorials = await TutorialTemplate.find({
      academicTerm: currentTerm._id,
      major: studentAssign.major,
      semesterNumber: studentAssign.semesterNumber,
      groupNumber: studentAssign.groupNumber,
      tutorialNumber: studentAssign.tutorialNumber,
    });

    if (!lecture) return res.status(404).json({ error: 'Template not found' });
    const combined = combineDays([lecture, ...tutorials]);

    const timetable = [];
    for (const dayName of Object.keys(combined)) {
      const daySlots = combined[dayName];
      for (let i = 0; i < daySlots.length; i++) {
        const cell = daySlots[i];
        for (const pattern of ['everyWeek', 'oddWeeks', 'evenWeeks']) {
          const meeting = cell[pattern];
          if (meeting?.courseOffering) {
            const offering = await CourseOffering.findById(meeting.courseOffering).populate('course');
            if (!offering || !offering.course) continue;
            timetable.push({
              courseCode: offering.course.code,
              courseName: offering.course.name,
              slots: [{
                type: meeting.componentType || 'LECTURE',
                day: dayName,
                slot: i + 1,
                room: meeting.room,
                weekPattern: pattern === 'everyWeek' ? 'EVERY_WEEK' : (pattern === 'oddWeeks' ? 'ODD_WEEKS' : 'EVEN_WEEKS'),
              }]
            });
          }
        }
      }
    }

    // Group slots by course for frontend consistency
    const groupedTimetable = [];
    const courseMap = new Map();
    for (const item of timetable) {
      if (!courseMap.has(item.courseCode)) {
        courseMap.set(item.courseCode, {
          courseCode: item.courseCode,
          courseName: item.courseName,
          slots: []
        });
        groupedTimetable.push(courseMap.get(item.courseCode));
      }
      courseMap.get(item.courseCode).slots.push(...item.slots);
    }

    return res.json({
      student: {
        fullName: targetStudent.fullName,
        studentId: targetStudent.studentId,
        major: targetStudent.major,
        semester: targetStudent.currentSemester
      },
      timetable: groupedTimetable
    });
  } catch (error) {
    return next(error);
  }
}
