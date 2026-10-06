import mongoose from 'mongoose';
import { getMyRegisteredCourses } from '../controllers/scheduleController.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import Schedule from '../models/scheduleModel.js';
import { connectDB } from '../config/db.js';

async function runTest() {
  try {
    console.log('🚀 Starting integration test for Req 32 & 33...');
    await connectDB();

    // 1. Setup Data
    console.log('📦 Setting up test data...');

    // Create Term
    const term = await AcademicTerm.findOneAndUpdate(
      { isCurrent: true },
      { isCurrent: true },
      { upsert: true, new: true }
    );

    // Create Major
    const major = await User.init(); // Ensure models are initialized
    const majorDoc = new (mongoose.model('Major'))({ name: 'CS' });
    await majorDoc.save();

    // Create Course
    const course = await Course.create({
      code: 'CSEN 101',
      name: 'Intro to Programming',
      lectureHours: 2,
      tutorialHours: 1,
      labHours: 1,
      courseType: 'core',
      recommendedSemesters: [{ major: majorDoc._id, semester: 1 }],
      majors: [majorDoc._id]
    });

    // Create Offering
    const offering = await CourseOffering.create({
      course: course._id,
      term: term._id,
      instructors: [{ name: 'Dr. Test', email: 'test@guc.edu.eg' }],
      eligibleGroups: [{ major: majorDoc._id, semester: 1 }],
      publicationStatus: 'published',
      groups: [
        {
          type: 'lecture', groupNumber: 1, maximumCapacity: 50,
          meetings: [{ day: 'Sun', slot: 1, room: 'L1', weekPattern: 'EVERY_WEEK' }]
        },
        {
          type: 'tutorial', groupNumber: 1, maximumCapacity: 20,
          meetings: [{ day: 'Mon', slot: 2, room: 'T1', weekPattern: 'EVERY_WEEK' }]
        },
        {
          type: 'lab', groupNumber: 1, maximumCapacity: 20,
          meetings: [{ day: 'Tue', slot: 3, room: 'LB1', weekPattern: 'EVERY_WEEK' }]
        }
      ]
    });

    // Create Template
    const template = await StandardScheduleTemplate.create({
      term: term._id,
      major: majorDoc._id,
      semester: 1,
      studyGroupNumber: 1,
      status: 'published',
      courses: [{ offeringId: offering._id, groupIds: [offering.groups[0]._id, offering.groups[1]._id, offering.groups[2]._id] }],
      createdBy: new mongoose.Types.ObjectId()
    });

    // Create User
    const student = await User.create({
      fullName: 'Test Student',
      email: 'test@student.guc.edu.eg',
      password: 'password123',
      role: 'normal_student',
      major: majorDoc._id,
      currentSemester: 1
    });

    // Create Schedule
    await Schedule.create({
      student: student._id,
      term: term._id,
      template: template._id,
      major: majorDoc._id,
      semester: 1,
      studyGroupNumber: 1,
      status: 'processed',
      courses: template.courses,
      assignedBy: new mongoose.Types.ObjectId()
    });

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

    // Since our mock res.json doesn't throw, we check results in logs.
    console.log('\n✅ Test completed. Please check the response logs above to verify:');
    console.log('1. totalCreditHours should be 4 (2+1+1)');
    console.log('2. courses list should contain CSEN 101');
    console.log('3. details should have lecture (Sun), tutorial (Mon), and lab (Tue)');

  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    await mongoose.connection.close();
    process.exit();
  }
}

runTest();
