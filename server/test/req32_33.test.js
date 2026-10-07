import mongoose from 'mongoose';
import { getMyRegisteredCourses } from '../controllers/scheduleController.js';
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
    console.log('🚀 Starting integration test for Req 32 & 33...');
    await connectDB();

    // 1. Setup Data
    console.log('📦 Setting up test data...');

    const term = await AcademicTerm.findOneAndUpdate(
      { isActive: true },
      { isActive: true },
      { upsert: true, new: true }
    );

    const facultyDoc = await Faculty.findOneAndUpdate(
      { name: 'Faculty of Engineering' },
      { name: 'Faculty of Engineering' },
      { upsert: true, new: true }
    );

    const majorDoc = await Major.findOneAndUpdate(
      { name: 'Computer Science' },
      { name: 'Computer Science', faculty: facultyDoc._id },
      { upsert: true, new: true }
    );

    const course = await Course.findOneAndUpdate(
      { code: 'CSEN 101' },
      {
        code: 'CSEN 101',
        name: 'Intro to Programming',
        lectureHours: 2,
        tutorialHours: 1,
        labHours: 1,
        courseType: 'core',
        recommendedSemesters: [{ major: majorDoc._id, semester: 1 }],
        majors: [majorDoc._id]
      },
      { upsert: true, new: true }
    );

    const staffRoster = [{ name: 'Dr. Test', email: 'test@guc.edu.eg' }];
    const offering = await CourseOffering.findOneAndUpdate(
      { course: course._id, term: term._id },
      {
        course: course._id,
        term: term._id,
        instructors: staffRoster,
        eligibleGroups: [{ major: majorDoc._id, semester: 1 }],
        publicationStatus: 'published',
        groups: [
          {
            type: 'lecture', groupNumber: 1, maximumCapacity: 50,
            instructors: staffRoster,
            meetings: [{ day: TEACHING_DAYS[0], slot: 1, room: 'L1', weekPattern: 'EVERY_WEEK' }]
          },
          {
            type: 'tutorial', groupNumber: 1, maximumCapacity: 20,
            instructors: staffRoster,
            meetings: [{ day: TEACHING_DAYS[1], slot: 2, room: 'T1', weekPattern: 'EVERY_WEEK' }]
          },
          {
            type: 'lab', groupNumber: 1, maximumCapacity: 20,
            instructors: staffRoster,
            meetings: [{ day: TEACHING_DAYS[2], slot: 3, room: 'LB1', weekPattern: 'EVERY_WEEK' }]
          }
        ]
      },
      { upsert: true, new: true }
    );

    const template = await StandardScheduleTemplate.findOneAndUpdate(
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 1 },
      {
        term: term._id,
        major: majorDoc._id,
        semester: 1,
        studyGroupNumber: 1,
        status: 'published',
        courses: [{ offeringId: offering._id, groupIds: [offering.groups[0]._id, offering.groups[1]._id, offering.groups[2]._id] }],
        createdBy: new mongoose.Types.ObjectId()
      },
      { upsert: true, new: true }
    );

    const student = await User.findOneAndUpdate(
      { email: 'test@student.guc.edu.eg' },
      {
        fullName: 'Test Student',
        email: 'test@student.guc.edu.eg',
        password: 'password123',
        role: 'normal_student',
        major: majorDoc._id,
        currentSemester: 1
      },
      { upsert: true, new: true }
    );

    await Schedule.findOneAndUpdate(
      { student: student._id, term: term._id },
      {
        student: student._id,
        term: term._id,
        template: template._id,
        major: majorDoc._id,
        semester: 1,
        studyGroupNumber: 1,
        status: 'processed',
        courses: template.courses,
        assignedBy: new mongoose.Types.ObjectId()
      },
      { upsert: true, new: true }
    );

    // 2. Mock Request and Response
    const req = {
      user: { _id: student._id },
    };
    const res = {
      status: (code) => ({ json: (data) => {
        console.log(`Response (${code}):`, JSON.stringify(data, null, 2));
        return { data };
      } }),
      json: (data) => {
        console.log(`Response (200):`, JSON.stringify(data, null, 2));
        return { data };
      }
    };
    const next = (err) => console.error('Error caught by next():', err);

    // 3. Execute Controller
    console.log('\n🧪 Executing getMyRegisteredCourses...');
    await getMyRegisteredCourses(req, res, next);

    console.log('\n✅ Test completed. Please check the response logs above to verify:');
    console.log('1. totalCreditHours should be 4 (2+1+1)');
    console.log('2. courses list should contain CSEN 101');
    console.log('3. details should have lecture, tutorial, and lab slots');

  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    await mongoose.connection.close();
    process.exit();
  }
}

runTest();
