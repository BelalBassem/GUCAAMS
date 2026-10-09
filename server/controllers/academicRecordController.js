import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major, { CURRICULUM_LAST_SEMESTER } from '../models/majorModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { deriveTermDetails } from '../config/termDetails.js';
import PDFDocument from 'pdfkit';

// Mandatory-course candidates (#61)
const MANDATORY_PASSING_GRADES = new Set([
  'A+', 'A', 'A-',
  'B+', 'B', 'B-',
  'C+', 'C', 'C-',
  'D+', 'D', 'D-',
]);
const normalizeGrade = (grade) => (typeof grade === 'string' ? grade.trim().toUpperCase() : '');
const isPassingRecord = (record) =>
  record.status === 'completed' && MANDATORY_PASSING_GRADES.has(normalizeGrade(record.grade));
const isMandatoryElective = (course) => String(course.courseType ?? '').trim().toUpperCase() === 'ELECTIVE';
// Distinct failing grades, in record order; a missing grade is shown as "No grade"
const failedGradeLabel = (attempts) =>
  [...new Set(attempts.map((attempt) => normalizeGrade(attempt.grade) || 'No grade'))].join(', ');

// Electives due in semesters strictly before the current one. null when the major's
// requirements are not configured; once configured, a semester with no entry needs 0.
function electivesRequiredBefore(major, currentSemester) {
  const entries = major.requiredElectivesBySemester;
  if (!Array.isArray(entries)) return null;
  let total = 0;
  for (const { semester, count } of entries) {
    // Data written around the schema validators is treated as not configured, never guessed
    if (!Number.isInteger(semester) || semester < 1 || semester > CURRICULUM_LAST_SEMESTER
      || !Number.isInteger(count) || count < 0) return null;
    if (semester < currentSemester) total += count;
  }
  return total;
}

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
    const major = await Major.findById(student.major).select('requiredElectivesBySemester');
    if (!major) {
      return res.status(409).json({ error: 'Student major does not reference an existing major' });
    }
    if (!Number.isInteger(student.currentSemester) || student.currentSemester < 1) {
      return res.status(409).json({ error: 'Student current semester is missing or invalid' });
    }

    // Every course of the major, archived included, so that past elective passes count
    const majorCourses = await Course.find({ majors: student.major })
      .select('_id code name courseType isArchived recommendedSemesters');
    const records = await AcademicRecord.find({
      student: student._id,
      course: { $in: majorCourses.map((course) => course._id) },
    }).select('course status grade');

    const recordsByCourse = new Map();
    for (const record of records) {
      const key = record.course.toString();
      if (!recordsByCourse.has(key)) recordsByCourse.set(key, []);
      recordsByCourse.get(key).push(record);
    }

    // Distinct electives of this major passed at least once: any semester, archived included
    const passedElectives = majorCourses.filter((course) => isMandatoryElective(course)
      && (recordsByCourse.get(course._id.toString()) ?? []).some(isPassingRecord)).length;
    const requiredSoFar = electivesRequiredBefore(major, student.currentSemester);
    const remainingElectives = requiredSoFar === null ? null : Math.max(0, requiredSoFar - passedElectives);

    const failedCourses = [];
    const unattendedCourses = [];
    // Approved-removal filtering awaits the authoritative Sprint 2 data source.
    for (const course of majorCourses) {                                  // each course once
      const id = course._id.toString();
      const courseRecords = recordsByCourse.get(id) ?? [];
      const semester = course.recommendedSemesters
        ?.find((entry) => String(entry.major) === String(student.major))?.semester;

      if (course.isArchived) continue;
      if (!(Number.isInteger(semester) && semester < student.currentSemester)) continue;   // past semesters only
      if (courseRecords.some(isPassingRecord)) continue;                                   // passed at any time
      if (courseRecords.some((record) => record.status === 'in-progress')) continue;       // being taken

      const failedAttempts = courseRecords.filter((record) => record.status === 'completed');
      const candidate = { id, code: course.code, name: course.name };

      if (isMandatoryElective(course)) {
        // Never-taken and unattended-only electives are never listed; failed ones only while needed
        if (!failedAttempts.length || remainingElectives === 0) continue;
        const suffix = remainingElectives === null
          ? ' (Elective, elective requirement not set)'
          : ` (Elective, needs to pass ${remainingElectives} elective(s))`;
        failedCourses.push({ ...candidate, name: `${course.name}${suffix}`, grade: failedGradeLabel(failedAttempts) });
        continue;
      }

      // Failed beats unattended; otherwise unattended records or never taken
      if (failedAttempts.length) failedCourses.push({ ...candidate, grade: failedGradeLabel(failedAttempts) });
      else unattendedCourses.push(candidate);
    }

    return res.json({ failedCourses, unattendedCourses });
  } catch (error) {
    return next(error);
  }
}

// Academic history (#54): a completed course is passed only with one of these grades.
const HISTORY_PASSING_GRADES = new Set([
  'A+', 'A', 'A-',
  'B+', 'B', 'B-',
  'C+', 'C', 'C-',
  'D+', 'D', 'D-',
]);

// Elective courses (#54). No elective choice is stored anywhere yet, so every
// available elective is listed as an option rather than as a required course.
const ELECTIVE_OPTION_LABEL = ' (If chosen as elective)';
const isElective = (course) => String(course.courseType ?? '').trim().toUpperCase() === 'ELECTIVE';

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

  if (!mongoose.isValidObjectId(targetStudentId)) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }

  try {
    // 2. Fetch Student Info
    const student = await User.findById(targetStudentId);
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }

    // Only advising students have an academic history to view (#54)
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Target user is not an advising student' });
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
    // Prerequisites are loaded as their course codes so they can be shown (#54)
    const catalogue = await Course.find({ majors: majorId }).populate('prerequisites', 'code');

    // 5. Categorize courses
    const completedRecords = [];
    const inProgressRecords = [];
    const passedCourseIds = new Set();
    const inProgressCourseIds = new Set();

    // Only the listed grades are passes; F, U, W, I, missing, non-text and unknown
    // grades are not. Grades are compared trimmed and uppercased.
    const isPassingGrade = (grade) =>
      typeof grade === 'string' && HISTORY_PASSING_GRADES.has(grade.trim().toUpperCase());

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

    // Archived (deleted) courses are never remaining. A passed archived course
    // still counts toward completed hours, which use the full catalogue below.
    const remainingCatalogue = catalogue.filter((course) =>
      !course.isArchived
      && !passedCourseIds.has(course._id.toString())
      && !inProgressCourseIds.has(course._id.toString()));

    // Fetch all offerings for these remaining courses in one go
    const offerings = await CourseOffering.find({
      course: { $in: remainingCatalogue.map((course) => course._id) },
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

    const remainingCourses = remainingCatalogue
      .map((course) => {
        const courseId = course._id.toString();
        const seasons = courseSeasonsMap[courseId]
          ? Array.from(courseSeasonsMap[courseId])
          : [];

        return {
          code: course.code,
          // The label is added to the response only; the stored course name is unchanged
          name: isElective(course) ? `${course.name}${ELECTIVE_OPTION_LABEL}` : course.name,
          creditHours: course.lectureHours + course.tutorialHours + course.labHours,
          // Codes only; a reference to a course that no longer exists is left out
          prerequisites: course.prerequisites.map((prerequisite) => prerequisite?.code).filter(Boolean),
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

    // Elective options are not required courses, so they add no remaining hours.
    // Known limitation: elective slots the student still has to fill are not
    // stored anywhere yet, so remainingCreditHours can be lower than the hours
    // the student actually still needs.
    let remainingHours = 0;
    for (const course of remainingCatalogue) {
      if (!isElective(course)) remainingHours += course.lectureHours + course.tutorialHours + course.labHours;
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
        gpa: student.gpa ?? null,
        advisingReasons: student.advisingReasons ?? [],
        advisingEvidence: student.advisingEvidence ?? [],
        standingConfigurationIssues: student.standingConfigurationIssues ?? [],
      },
      history: {
        completed: completedRecords.map(r => ({
          code: r.course ? r.course.code : 'Unknown',
          name: r.course ? r.course.name : 'Unknown',
          term: r.term ? r.term.name : 'Unknown',
          grade: r.grade,
          ...(r.courseworkGrade !== undefined ? { courseworkGrade: r.courseworkGrade } : {}),
          ...(r.assessmentHistory?.length ? { assessmentHistory: r.assessmentHistory } : {}),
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

  if (!mongoose.isValidObjectId(targetStudentId)) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }

  try {
    // Only an existing advising student has a transcript to view (#55)
    const student = await User.findById(targetStudentId).select('role');
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Target user is not an advising student' });
    }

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
          ...(r.courseworkGrade !== undefined ? { courseworkGrade: r.courseworkGrade } : {}),
          ...(r.assessmentHistory?.length ? { assessmentHistory: r.assessmentHistory } : {}),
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

// Transcript table columns; together they span the page between its 50pt margins.
const TRANSCRIPT_COLUMNS = [
  { x: 50, width: 90 }, // course code
  { x: 145, width: 280 }, // course name
  { x: 430, width: 60, align: 'right' }, // credit hours
  { x: 495, width: 67, align: 'right' }, // grade
];
const TRANSCRIPT_HEADINGS = ['Course Code', 'Course Name', 'Credits', 'Grade'];
const TRANSCRIPT_ROW_GAP = 4;

const pageBottom = (doc) => doc.page.height - doc.page.margins.bottom;

// Vertical space a row takes: its tallest cell (long text wraps inside its
// column) plus the gap below it.
function transcriptRowSpace(doc, texts, header = false) {
  doc.font(header ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
  const height = Math.max(...TRANSCRIPT_COLUMNS.map((column, index) =>
    doc.heightOfString(String(texts[index]), { width: column.width })));
  return height + TRANSCRIPT_ROW_GAP;
}

// Draws one table row with every cell starting on the same line, then moves
// below it by exactly the space transcriptRowSpace reports.
function drawTranscriptRow(doc, texts, header = false) {
  const space = transcriptRowSpace(doc, texts, header);
  const y = doc.y;
  TRANSCRIPT_COLUMNS.forEach((column, index) => {
    doc.text(String(texts[index]), column.x, y, { width: column.width, align: column.align ?? 'left' });
  });
  doc.font('Helvetica');
  doc.x = doc.page.margins.left;
  doc.y = y + space;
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

    // The student stores a Major reference; print its name, not its ID
    const major = mongoose.isValidObjectId(student.major)
      ? await Major.findById(student.major).select('name')
      : null;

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
    doc.text(`Major: ${major?.name ?? '—'}`);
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

      const rows = results.map(r => {
        const course = r.course;
        return [
          course ? course.code : 'Unknown',
          course ? course.name : 'Unknown',
          course ? (course.lectureHours + course.tutorialHours + course.labHours) : 0,
          r.grade || '—',
        ];
      });

      // Keep the season heading with its column headings and first course:
      // heading + half-line gap + header row (with its gap) + first row (with its gap).
      doc.font('Helvetica').fontSize(14);
      const headingSpace = doc.heightOfString(season.label) + doc.currentLineHeight(true) * 0.5;
      const openingSpace = headingSpace
        + transcriptRowSpace(doc, TRANSCRIPT_HEADINGS, true)
        + transcriptRowSpace(doc, rows[0]);
      if (doc.y + openingSpace > pageBottom(doc)) doc.addPage();

      doc.font('Helvetica').fontSize(14).text(season.label, doc.page.margins.left, doc.y, { underline: true });
      doc.moveDown(0.5);
      drawTranscriptRow(doc, TRANSCRIPT_HEADINGS, true);

      rows.forEach(row => {
        // A row that would not fit, with its gap, continues on a new page with the column headings repeated
        if (doc.y + transcriptRowSpace(doc, row) > pageBottom(doc)) {
          doc.addPage();
          drawTranscriptRow(doc, TRANSCRIPT_HEADINGS, true);
        }
        drawTranscriptRow(doc, row);
      });
      doc.moveDown();
    });

    doc.end();

  } catch (error) {
    console.error('PDF Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error generating PDF' });
    }
  }
}
