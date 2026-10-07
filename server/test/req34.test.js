import mongoose from 'mongoose';
import { getSwapEligibleGroups } from '../controllers/scheduleController.js';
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
    console.log('🚀 Starting integration test for Req 34 (Swap Eligible Groups)...');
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

    // Create two courses
    const c1 = await Course.findOneAndUpdate(
      { code: 'CSEN 101' },
      { code: 'CSEN 101', name: 'Course 1', lectureHours: 2, tutorialHours: 1, labHours: 1, courseType: 'core', recommendedSemesters: [{ major: majorDoc._id, semester: 1 }], majors: [majorDoc._id] },
      { upsert: true, new: true }
    );
    const c2 = await Course.findOneAndUpdate(
      { code: 'CSEN 102' },
      { code: 'CSEN 102', name: 'Course 2', lectureHours: 2, tutorialHours: 1, labHours: 1, courseType: 'core', recommendedSemesters: [{ major: majorDoc._id, semester: 1 }], majors: [majorDoc._id] },
      { upsert: true, new: true }
    );

    const staffRoster = [{ name: 'Dr. Test', email: 'test@guc.edu.eg' }];

    // Create offerings for both courses
    const o1 = await CourseOffering.findOneAndUpdate(
      { course: c1._id, term: term._id },
      { course: c1._id, term: term._id, instructors: staffRoster, eligibleGroups: [{ major: majorDoc._id, semester: 1 }], publicationStatus: 'published',
        groups: [{ type: 'lecture', groupNumber: 1, maximumCapacity: 50, instructors: staffRoster, meetings: [{ day: TEACHING_DAYS[0], slot: 1, room: 'L1', weekPattern: 'EVERY_WEEK' }] }]
      }, { upsert: true, new: true }
    );
    const o2 = await CourseOffering.findOneAndUpdate(
      { course: c2._id, term: term._id },
      { course: c2._id, term: term._id, instructors: staffRoster, eligibleGroups: [{ major: majorDoc._id, semester: 1 }], publicationStatus: 'published',
        groups: [{ type: 'lecture', groupNumber: 1, maximumCapacity: 50, instructors: staffRoster, meetings: [{ day: TEACHING_DAYS[1], slot: 2, room: 'L2', weekPattern: 'EVERY_WEEK' }] }]
      }, { upsert: true, new: true }
    );

    // Template 1: Exact Match (Course 1 & 2)
    const t1 = await StandardScheduleTemplate.findOneAndUpdate(
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 10 },
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 10, status: 'published',
        courses: [{ offeringId: o1._id, groupIds: [o1.groups[0]._id] }, { offeringId: o2._id, groupIds: [o2.groups[0]._id] }],
        createdBy: new mongoose.Types.ObjectId()
      }, { upsert: true, new: true }
    );

    // Template 2: Mismatch (Only Course 1)
    const t2 = await StandardScheduleTemplate.findOneAndUpdate(
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 20 },
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 20, status: 'published',
        courses: [{ offeringId: o1._id, groupIds: [o1.groups[0]._id] }],
        createdBy: new mongoose.Types.ObjectId()
      }, { upsert: true, new: true }
    );

    // Template 3: Mismatch (Course 1, 2 & 3) - simulated by adding a third course to template
    const c3 = await Course.findOneAndUpdate({ code: 'CSEN 103' }, { code: 'CSEN 103', name: 'Course 3', lectureHours: 2, tutorialHours: 1, labHours: 1, courseType: 'core', recommendedSemesters: [{ major: majorDoc._id, semester: 1 }], majors: [majorDoc._id] }, { upsert: true, new: true });
    const o3 = await CourseOffering.findOneAndUpdate({ course: c3._id, term: term._id }, { course: c3._id, term: term._id, instructors: staffRoster, eligibleGroups: [{ major: majorDoc._id, semester: 1 }], publicationStatus: 'published', groups: [{ type: 'lecture', groupNumber: 1, maximumCapacity: 50, instructors: staffRoster, meetings: [{ day: TEACHING_DAYS[2], slot: 3, room: 'L3', weekPattern: 'EVERY_WEEK' }] }] }, { upsert: true, new: true });

    const t3 = await StandardScheduleTemplate.findOneAndUpdate(
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 30 },
      { term: term._id, major: majorDoc._id, semester: 1, studyGroupNumber: 30, status: 'published',
        courses: [{ offeringId: o1._id, groupIds: [o1.groups[0]._id] }, { offeringId: o2._id, groupIds: [o2.groups[0]._id] }, { offeringId: o3._id, groupIds: [o3.groups[0]._id] }],
        createdBy: new mongoose.Types.ObjectId()
      }, { upsert: true, new: true }
    );

    // Create User and Processed Schedule (Course 1 & 2)
    const student = await User.findOneAndUpdate(
      { email: 'swap@student.guc.edu.eg' },
      { fullName: 'Swap Student', email: 'swap@student.guc.edu.eg', password: 'password123', role: 'normal_student', major: majorDoc._id, currentSemester: 1 },
      { upsert: true, new: true }
    );

    await Schedule.findOneAndUpdate(
      { student: student._id, term: term._id },
      { student: student._id, term: term._id, template: t1._id, major: majorDoc._id, semester: 1, studyGroupNumber: 10, status: 'processed',
        courses: t1.courses, assignedBy: new mongoose.Types.ObjectId() },
      { upsert: true, new: true }
    );

    const req = { user: { _id: student._id } };
    const res = {
      status: (code) => ({ json: (data) => { console.log(`Response (${code}):`, JSON.stringify(data, null, 2)); return { data }; } }),
      json: (data) => { console.log(`Response (200):`, JSON.stringify(data, null, 2)); return { data }; }
    };
    const next = (err) => console.error('Error caught by next():', err);

    console.log('\n🧪 Executing getSwapEligibleGroups...');
    await getSwapEligibleGroups(req, res, next);

    console.log('\n✅ Test completed. Verification Checklist:');
    console.log('1. Should find Study Group 10 (Exact Match)');
    console.log('2. Should NOT find Study Group 20 (Missing course)');
    console.log('3. Should NOT find Study Group 30 (Extra course)');

  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    await mongoose.connection.close();
    process.exit();
  }
}

runTest();
