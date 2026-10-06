import mongoose from 'mongoose';
import { getStudentSchedule } from '../controllers/scheduleController.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import Schedule from '../models/scheduleModel.js';
import Major from '../models/majorModel.js';
import Faculty from '../models/facultyModel.js';
import { connectDB } from '../config/db.js';
import { TEACHING_DAYS } from '../config/teachingTimetable.js';

async function runTest() {
  try {
    console.log('🚀 Starting integration test for Req 31 (Role-Based Schedule Visibility)...');
    await connectDB();

    // --- SETUP DATA ---
    console.log('📦 Setting up test data...');

    const term = await AcademicTerm.findOneAndUpdate(
      { isActive: true }, { isActive: true }, { upsert: true, new: true }
    );

    const facultyDoc = await Faculty.findOneAndUpdate(
      { name: 'Faculty of Engineering' }, { name: 'Faculty of Engineering' }, { upsert: true, new: true }
    );

    const majorDoc = await Major.findOneAndUpdate(
      { name: 'Computer Science' }, { name: 'Computer Science', faculty: facultyDoc._id }, { upsert: true, new: true }
    );

    const course = await Course.findOneAndUpdate(
      { code: 'CSEN 101' },
      { code: 'CSEN 101', name: 'Intro to Programming', lectureHours: 2, tutorialHours: 1, labHours: 1, courseType: 'core', recommendedSemesters: [{ major: majorDoc._id, semester: 1 }], majors: [majorDoc._id] },
      { upsert: true, new: true }
    );

    const staffRoster = [{ name: 'Dr. Test', email: 'test@guc.edu.eg' }];
    const offering = await CourseOffering.findOneAndUpdate(
      { course: course._id, term: term._id },
      { course: course._id, term: term._id, instructors: staffRoster, eligibleGroups: [{ major: majorDoc._id, semester: 1 }], publicationStatus: 'published',
        groups: [{ type: 'lecture', groupNumber: 1, maximumCapacity: 50, instructors: staffRoster, meetings: [{ day: TEACHING_DAYS[0], slot: 1, room: 'L1', weekPattern: 'EVERY_WEEK' }] }]
      }, { upsert: true, new: true }
    );

    const template = await StandardScheduleTemplate.findOneAndUpdate(
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 1 },
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 1, status: 'published',
        courses: [{ offeringId: offering._id, groupIds: [offering.groups[0]._id] }],
        createdBy: new mongoose.Types.ObjectId()
      }, { upsert: true, new: true }
    );

    // 1. Create Normal Student (Processed Schedule)
    const normalStudent = await User.findOneAndUpdate(
      { email: 'normal@student.guc.edu.eg' },
      { fullName: 'Normal Student', email: 'normal@student.guc.edu.eg', password: 'password', role: 'normal_student', major: majorDoc._id, currentSemester: 1 },
      { upsert: true, new: true }
    );
    await Schedule.findOneAndUpdate(
      { student: normalStudent._id, term: term._id },
      { student: normalStudent._id, term: term._id, template: template._id, major: majorDoc._id, semester: 1, studyGroupNumber: 1, status: 'processed', courses: template.courses, assignedBy: new mongoose.Types.ObjectId() },
      { upsert: true, new: true }
    );

    // 2. Create Advising Student (Draft Schedule)
    const advisingStudent = await User.findOneAndUpdate(
      { email: 'advising@student.guc.edu.eg' },
      { fullName: 'Advising Student', email: 'advising@student.guc.edu.eg', password: 'password', role: 'advising_student', major: majorDoc._id, currentSemester: 1 },
      { upsert: true, new: true }
    );
    await Schedule.findOneAndUpdate(
      { student: advisingStudent._id, term: term._id },
      { student: advisingStudent._id, term: term._id, template: template._id, major: majorDoc._id, semester: 1, studyGroupNumber: 1, status: 'draft', courses: template.courses, assignedBy: new mongoose.Types.ObjectId() },
      { upsert: true, new: true }
    );

    // 3. Create Staff
    const advisor = await User.findOneAndUpdate(
      { email: 'advisor@guc.edu.eg' },
      { fullName: 'Advisor User', email: 'advisor@guc.edu.eg', password: 'password', role: 'advisor' },
      { upsert: true, new: true }
    );
    const admin = await User.findOneAndUpdate(
      { email: 'admin@guc.edu.eg' },
      { fullName: 'Admin User', email: 'admin@guc.edu.eg', password: 'password', role: 'administrator' },
      { upsert: true, new: true }
    );

    const mockRes = {
      status: (code) => ({ json: (data) => { console.log(`Response (${code}):`, JSON.stringify(data, null, 2)); return { data }; } }),
      json: (data) => { console.log(`Response (200):`, JSON.stringify(data, null, 2)); return { data }; }
    };
    const next = (err) => console.error('Error caught by next():', err);

    console.log('\n--- Starting Visibility Tests ---');

    // TEST A: Normal Student views own processed schedule -> SUCCESS
    console.log('\nTest A: Normal Student viewing own processed schedule...');
    await getStudentSchedule({ params: { studentId: normalStudent._id }, user: { _id: normalStudent._id, role: 'normal_student' } }, mockRes, next);

    // TEST B: Normal Student views another student -> FORBIDDEN
    console.log('\nTest B: Normal Student viewing another student...');
    await getStudentSchedule({ params: { studentId: advisingStudent._id }, user: { _id: normalStudent._id, role: 'normal_student' } }, mockRes, next);

    // TEST C: Advising Student views own Draft -> HIDDEN (404)
    console.log('\nTest C: Advising Student viewing own Draft...');
    await getStudentSchedule({ params: { studentId: advisingStudent._id }, user: { _id: advisingStudent._id, role: 'advising_student' } }, mockRes, next);

    // TEST D: Advisor views Advising Student's Draft -> SUCCESS
    console.log('\nTest D: Advisor viewing Advising Student Draft...');
    await getStudentSchedule({ params: { studentId: advisingStudent._id }, user: { _id: advisor._id, role: 'advisor' } }, mockRes, next);

    // TEST E: Admin views Normal Student's schedule -> SUCCESS
    console.log('\nTest E: Admin viewing Normal Student...');
    await getStudentSchedule({ params: { studentId: normalStudent._id }, user: { _id: admin._id, role: 'administrator' } }, mockRes, next);

    console.log('\n✅ All visibility scenarios executed. Check the response codes (200 vs 403/404) above.');

  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    await mongoose.connection.close();
    process.exit();
  }
}

runTest();
