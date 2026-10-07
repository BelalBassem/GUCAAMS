import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { STUDENT_ROLES } from '../models/userModel.js';
import { deriveTermDetails } from '../config/termDetails.js';
import PDFDocument from 'pdfkit';

export async function getMandatoryCourseCandidates(req, res, next) {
  try {
    const studentId = req.params.studentId;

    if (!mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Invalid student ID' });
    }

    const student = await User.findById(studentId)
      .select('role major currentSemester');
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Target user is not an advising student' });
    }
    if (!mongoose.isValidObjectId(student.major)) {
      return res.status(409).json({ error: 'Student major reference is missing or invalid' });
    }
    if (!await Major.exists({ _id: student.major })) {
      return res.status(409).json({ error: 'Student major does not reference an existing major' });
    }
    if (!Number.isInteger(student.currentSemester) || student.currentSemester < 1) {
      return res.status(409).json({ error: 'Student current semester is missing or invalid' });
    }

    const catalogue = await Course.find({
      majors: student.major,
      recommendedSemesters: {
        $elemMatch: {
          major: student.major,
          semester: { $lte: student.currentSemester },
        },
      },
    }).select('_id code name');

    const records = await AcademicRecord.find({
      student: student._id,
      course: { $in: catalogue.map((course) => course._id) },
    }).select('course status grade');

    const passingGrades = new Set([
      'A+', 'A', 'A-',
      'B+', 'B', 'B-',
      'C+', 'C', 'C-',
      'D+', 'D', 'D-',
    ]);
    const evidenceByCourse = new Map();

    for (const record of records) {
      const courseId = record.course.toString();
      if (!evidenceByCourse.has(courseId)) {
        evidenceByCourse.set(courseId, {
          passed: false,
          failed: false,
          unattended: false,
          invalidCompletedGrade: false,
        });
      }

      const evidence = evidenceByCourse.get(courseId);
      const grade = typeof record.grade === 'string'
        ? record.grade.trim().toUpperCase()
        : '';

      if (record.status === 'completed') {
        if (passingGrades.has(grade)) evidence.passed = true;
        if (grade === 'F') evidence.failed = true;
        if (!passingGrades.has(grade) && grade !== 'F' && grade !== 'U') {
          evidence.invalidCompletedGrade = true;
        }
      }
      if (grade === 'U' || record.status === 'unattended') {
        evidence.unattended = true;
      }
    }

    const failedCourses = [];
    const unattendedCourses = [];

    // Approved-removal filtering awaits the authoritative Sprint 2 data source.
    for (const course of catalogue) {
      const id = course._id.toString();
      const evidence = evidenceByCourse.get(id);
      if (evidence?.passed) continue;
      if (evidence?.invalidCompletedGrade) {
        return res.status(409).json({
          error: `Course ${course.code} (${id}) has a completed academic record with a missing or unrecognized grade`,
        });
      }

      const candidate = { id, code: course.code, name: course.name };
      if (evidence?.failed) {
        // Presentation precedence only; no attempt ordering is inferred.
        failedCourses.push({ ...candidate, grade: 'F' });
      } else if (!evidence || evidence.unattended) {
        unattendedCourses.push(candidate);
      }
      // In-progress-only records supply neither failed nor unattended evidence.
    }

    return res.json({ failedCourses, unattendedCourses });
  } catch (error) {
    return next(error);
  }
}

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

export async function downloadTranscriptPdf(req, res) {
  const targetStudentId = req.params.studentId;
  const requestUser = req.user;
  const { academicYear } = req.query;

  // 1. Authorization (Reuse Req #55 logic)
  if (requestUser.role === 'advising_student') {
    if (targetStudentId !== requestUser._id.toString()) {
      return res.status(403).json({ error: 'You can only download your own transcript' });
    }
  } else if (requestUser.role !== 'advisor' && requestUser.role !== 'coordinator') {
    return res.status(403).json({ error: 'You do not have permission to download transcripts' });
  }

  try {
    // 2. Data Retrieval (Reuse Req #55 semantics)
    const records = await AcademicRecord.find({ student: new mongoose.Types.ObjectId(targetStudentId) }).populate('course term');
    const student = await User.findById(targetStudentId);

    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    // Verify academic year
    const academicYears = [...new Set(
      records
        .filter(r => r.term && r.term.name)
        .map(r => deriveTermDetails(r.term.name)?.academicYear)
        .filter(Boolean)
    )].sort().reverse();

    if (!academicYear) {
      return res.status(400).json({ error: 'Academic year is required for PDF download' });
    }

    if (!academicYears.includes(academicYear)) {
      return res.status(400).json({ error: `Student has no records for academic year ${academicYear}` });
    }

    // 3. PDF Generation
    const doc = new PDFDocument({ margin: 50 });

    // Set headers for PDF streaming
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="transcript_${targetStudentId}_${academicYear.replace('/', '_')}.pdf"`);

    doc.pipe(res);

    // Header
    doc.fontSize(20).text('Academic Transcript', { align: 'center' });
    doc.moveDown();

    // Student Info
    doc.fontSize(12).text(`Student Name: ${student.fullName}`);
    doc.text(`Student ID: ${student.studentId || '—'}`);
    doc.text(`Major: ${student.major || '—'}`);
    doc.text(`Academic Year: ${academicYear}`);
    doc.moveDown();

    // Results Grouping (Reuse Req #55 buckets)
    const selectedYearResults = {
      winter: [], spring: [], summerRound1: [], summerRound2: [], springMakeup: [], summerMakeup: [],
    };

    const seasonToKey = {
      'Winter': 'winter',
      'Spring': 'spring',
      'Summer Round 1': 'summerRound1',
      'Summer Round 2': 'summerRound2',
      'Spring Makeup': 'springMakeup',
      'Summer Makeup': 'summerMakeup',
    };

    records.forEach(r => {
      const details = r.term ? deriveTermDetails(r.term.name) : null;
      if (details && details.academicYear === academicYear) {
        const key = seasonToKey[details.season];
        if (key) selectedYearResults[key].push(r);
      }
    });

    // Render tables for each season
    const seasons = [
      { key: 'winter', label: 'Winter' },
      { key: 'spring', label: 'Spring' },
      { key: 'summerRound1', label: 'Summer Round 1' },
      { key: 'summerRound2', label: 'Summer Round 2' },
      { key: 'springMakeup', label: 'Spring Makeup' },
      { key: 'summerMakeup', label: 'Summer Makeup' },
    ];

    seasons.forEach(season => {
      const results = selectedYearResults[season.key];
      if (results.length === 0) return;

      doc.fontSize(14).text(season.label, { underline: true });
      doc.moveDown(0.5);

      // Table Header
      doc.fontSize(10).text('Course Code', 50, doc.y, { bold: true });
      doc.text('Course Name', 150, doc.y, { bold: true });
      doc.text('Credits', 400, doc.y, { bold: true, align: 'right' });
      doc.text('Grade', 450, doc.y, { bold: true, align: 'right' });
      doc.moveDown(0.5);

      results.forEach(r => {
        const course = r.course;
        const code = course ? course.code : 'Unknown';
        const name = course ? course.name : 'Unknown';
        const credits = course ? (course.lectureHours + course.tutorialHours + course.labHours) : 0;

        doc.fontSize(10).text(code, 50, doc.y);
        doc.text(name, 150, doc.y);
        doc.text(String(credits), 400, doc.y, { align: 'right' });
        doc.text(r.grade || '—', 450, doc.y, { align: 'right' });
        doc.moveDown(0.5);
      });
      doc.moveDown();
    });

    doc.pipe(res);
    doc.end();

  } catch (error) {
    console.error('PDF Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error generating PDF' });
    }
  }
}
