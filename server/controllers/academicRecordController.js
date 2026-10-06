import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { STUDENT_ROLES } from '../models/userModel.js';
import { deriveTermDetails } from '../config/termDetails.js';

export async function getAcademicHistory(req, res) {
  const targetStudentId = req.params.studentId;
  const requestUser = req.user;

  // 1. Authorization
  if (requestUser.role === 'advising_student') {
    if (targetStudentId !== requestUser._id.toString()) {
      return res.status(403).json({ error: 'You can only view your own academic history' });
    }
  } else if (requestUser.role !== 'advisor' && requestUser.role !== 'coordinator') {
    return res.status(403).json({ error: 'You do not have permission to view academic history' });
  }

  try {
    // 2. Fetch Student Info
    const student = await User.findById(targetStudentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    // Check if target is actually a student
    if (!STUDENT_ROLES.includes(student.role)) {
      return res.status(400).json({ error: 'Target user is not a student' });
    }

    // Populate Advisor for summary
    await student.populate('assignedAdvisor', 'fullName email');

    // 3. Resolve Student's Major to ObjectId
    let majorId = student.major;
    if (majorId && !mongoose.Types.ObjectId.isValid(majorId)) {
      // Normalize the major name: case-insensitive, whitespace, and & vs and
      const normalizedMajorName = student.major
        .toLowerCase()
        .replace(/\s*&\s*/g, ' and ')
        .trim();

      // Find a major that matches when normalized
      const majors = await Major.find({});
      const matchedMajor = majors.find(m =>
        m.name.toLowerCase().replace(/\s*&\s*/g, ' and ').trim() === normalizedMajorName
      );

      if (!matchedMajor) {
        return res.status(404).json({ error: `Major '${student.major}' not found in catalogue` });
      }
      majorId = matchedMajor._id;
    }

    // 4. Fetch Academic Records and Course Catalogue
    const records = await AcademicRecord.find({ student: student._id }).populate('course term');
    const catalogue = await Course.find({ majors: majorId });

    // 5. Categorize courses
    const completedRecords = [];
    const inProgressRecords = [];
    const passedCourseIds = new Set();
    const inProgressCourseIds = new Set();

    // Passing grades are non-F and non-U
    const isPassingGrade = (grade) => grade && !['F', 'U'].includes(grade.toUpperCase());

    for (const record of records) {
      if (record.status === 'completed') {
        completedRecords.push(record);
        if (isPassingGrade(record.grade)) {
          passedCourseIds.add(record.course._id.toString());
        }
      } else if (record.status === 'in-progress') {
        inProgressRecords.push(record);
        inProgressCourseIds.add(record.course._id.toString());
      }
    }

    const remainingCourseIds = catalogue
      .filter((course) => !passedCourseIds.has(course._id.toString()) && !inProgressCourseIds.has(course._id.toString()))
      .map((course) => course._id);

    // Fetch all offerings for these remaining courses in one go
    const offerings = await CourseOffering.find({
      course: { $in: remainingCourseIds },
    }).populate('term');

    // Map offerings to courses for efficient lookup: { courseId: [seasons] }
    const courseSeasonsMap = {};
    for (const offering of offerings) {
      if (offering.term && offering.term.name) {
        const season = deriveTermDetails(offering.term.name)?.season;
        if (!season) continue;
        const courseId = offering.course.toString();
        if (!courseSeasonsMap[courseId]) {
          courseSeasonsMap[courseId] = new Set();
        }
        courseSeasonsMap[courseId].add(season);
      }
    }

    const remainingCourses = catalogue
      .filter((course) => !passedCourseIds.has(course._id.toString()) && !inProgressCourseIds.has(course._id.toString()))
      .map((course) => {
        const courseId = course._id.toString();
        const seasons = courseSeasonsMap[courseId]
          ? Array.from(courseSeasonsMap[courseId])
          : [];

        return {
          code: course.code,
          name: course.name,
          creditHours: course.lectureHours + course.tutorialHours + course.labHours,
          prerequisites: course.prerequisites,
          offeringSeasons: seasons,
        };
      });

    // 6. Calculate Summary Stats
    let completedHours = 0;
    for (const courseId of passedCourseIds) {
      const course = catalogue.find(c => c._id.toString() === courseId);
      if (course) {
        completedHours += (course.lectureHours + course.tutorialHours + course.labHours);
      }
    }

    let remainingHours = 0;
    for (const course of remainingCourses) {
      remainingHours += course.creditHours;
    }

    // 7. Build Response
    const response = {
      student: {
        fullName: student.fullName,
        studentId: student.studentId,
        major: student.major,
        currentSemester: student.currentSemester,
        assignedAdvisor: student.assignedAdvisor ? {
          fullName: student.assignedAdvisor.fullName,
          email: student.assignedAdvisor.email,
        } : null,
        completedHours,
        remainingCreditHours: remainingHours,
        gpa: null, // BLOCKED: No grading scale found in project
      },
      history: {
        completed: completedRecords.map(r => ({
          code: r.course ? r.course.code : 'Unknown',
          name: r.course ? r.course.name : 'Unknown',
          term: r.term ? r.term.name : 'Unknown',
          grade: r.grade,
          status: r.status,
        })),
        inProgress: inProgressRecords.map(r => ({
          code: r.course ? r.course.code : 'Unknown',
          name: r.course ? r.course.name : 'Unknown',
          term: r.term ? r.term.name : 'Unknown',
          status: r.status,
        })),
        remaining: remainingCourses,
      },
    };

    res.json(response);
  } catch (error) {
    console.error('Academic History Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getTranscript(req, res) {
  const targetStudentId = req.params.studentId;
  const requestUser = req.user;
  const { academicYear } = req.query;

  // 1. Authorization
  if (requestUser.role === 'advising_student') {
    if (targetStudentId !== requestUser._id.toString()) {
      return res.status(403).json({ error: 'You can only view your own transcript' });
    }
  } else if (requestUser.role !== 'advisor' && requestUser.role !== 'coordinator') {
    return res.status(403).json({ error: 'You do not have permission to view transcripts' });
  }

  try {
    const records = await AcademicRecord.find({ student: new mongoose.Types.ObjectId(targetStudentId) }).populate('course term');

    // Extract attended academic years
    const academicYears = [...new Set(
      records
        .filter(r => r.term && r.term.name)
        .map(r => deriveTermDetails(r.term.name)?.academicYear)
        .filter(Boolean)
    )].sort().reverse();

    const selectedYearResults = {
      winter: [],
      spring: [],
      summerRound1: [],
      summerRound2: [],
      springMakeup: [],
      summerMakeup: [],
    };

    const seasonToKey = {
      'Winter': 'winter',
      'Spring': 'spring',
      'Summer Round 1': 'summerRound1',
      'Summer Round 2': 'summerRound2',
      'Spring Makeup': 'springMakeup',
      'Summer Makeup': 'summerMakeup',
    };

    if (academicYear) {
      records.forEach(r => {
        const details = r.term ? deriveTermDetails(r.term.name) : null;
        if (!details || details.academicYear !== academicYear) return;

        const seasonKey = seasonToKey[details.season];
        if (!seasonKey) return;

        const recordData = {
          id: r._id,
          code: r.course ? r.course.code : 'Unknown',
          name: r.course ? r.course.name : 'Unknown',
          creditHours: r.course ? (r.course.lectureHours + r.course.tutorialHours + r.course.labHours) : 0,
          grade: r.grade,
        };

        selectedYearResults[seasonKey].push(recordData);
      });
    }

    res.json({
      studentId: targetStudentId,
      years: academicYears.map(y => ({ id: y, label: y })),
      selectedYearResults,
    });
  } catch (error) {
    console.error('Transcript Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
