import mongoose from 'mongoose';
import express from 'express';
import { connectDB } from '../config/db.js';
import preferencesRoutes from '../routes/preferencesRoutes.js';
import studentDataRoutes from '../routes/studentDataRoutes.js';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import Major from '../models/majorModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Preference from '../models/preferenceModel.js';

async function request(method, path, body = null, user = null) {
  return new Promise((resolve, reject) => {
    const app = express();
    app.use(express.json());

    app.use('/api/preferences', (req, res, next) => {
      if (user) {
        req.user = user;
      }
      next();
    }, preferencesRoutes);

    app.use('/api/students', (req, res, next) => {
      if (user) {
        req.user = user;
      }
      next();
    }, studentDataRoutes);

    const server = app.listen(0, '127.0.0.1', async () => {
      const { port } = server.address();
      try {
        const response = await fetch("http://127.0.0.1:" + port + path, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : null,
        });
        const data = await response.json();
        resolve({ status: response.status, body: data });
      } catch (e) {
        reject(e);
      } finally {
        server.close();
      }
    });
  });
}

async function runTest() {
  let originalAdvisingEnd = null;
  let termId = null;

  try {
    await connectDB();
    await Preference.deleteMany({});

    const major = await Major.findOneAndUpdate({ name: 'CS' }, { name: 'CS' }, { upsert: true, new: true });
    const term = await AcademicTerm.findOneAndUpdate(
      { isActive: true },
      {
        isActive: true,
        advisingEnd: new Date(Date.now() + 86400000),
        termStart: new Date(), termEnd: new Date(), teachingStart: new Date(), teachingEnd: new Date(), advisingStart: new Date(), scheduleSwapStart: new Date(), scheduleSwapEnd: new Date()
      },
      { upsert: true, new: true }
    );
    termId = term._id;
    originalAdvisingEnd = term.advisingEnd;

    const student = await User.findOneAndUpdate(
      { email: 'student@student.guc.edu.eg' },
      { fullName: 'Student User', email: 'student@student.guc.edu.eg', role: 'advising_student', major: major._id, currentSemester: 1 },
      { upsert: true, new: true }
    );

    const advisor = await User.findOneAndUpdate(
      { email: 'advisor@guc.edu.eg' },
      { fullName: 'Advisor User', email: 'advisor@guc.edu.eg', role: 'advisor' },
      { upsert: true, new: true }
    );

    const coordinator = await User.findOneAndUpdate(
      { email: 'coord@guc.edu.eg' },
      { fullName: 'Coord User', email: 'coord@guc.edu.eg', role: 'coordinator' },
      { upsert: true, new: true }
    );

    const course = await Course.findOneAndUpdate(
      { code: 'CS101' },
      { code: 'CS101', name: 'Test Course', majors: [major._id], lectureHours: 2, tutorialHours: 1, labHours: 0 },
      { upsert: true, new: true }
    );

    const offering = await CourseOffering.findOneAndUpdate(
      { course: course._id, term: term._id },
      {
        course: course._id,
        term: term._id,
        publicationStatus: 'published',
        groups: [{ type: 'lecture', groupNumber: 101, meetings: [{ day: 'MON', slot: 1, room: 'R1' }] }]
      },
      { upsert: true, new: true }
    );

    await StandardScheduleTemplate.deleteMany({ term: term._id });
    await StandardScheduleTemplate.create({
      term: term._id,
      major: major._id,
      semester: 1,
      studyGroupNumber: 101,
      status: 'published',
      createdBy: advisor._id,
      courses: [{ offeringId: offering._id, groupIds: [offering.groups[0]._id] }]
    });

    console.log('--- Test 1: GET /api/preferences/me for advising student ---');
    const res1 = await request('GET', '/api/preferences/me', null, { _id: student._id, role: 'advising_student' });
    console.log('Status: ' + res1.status);
    if (res1.status !== 200) throw new Error('Expected 200');
    if (!res1.body.availableGroups.includes(101)) throw new Error('Missing available group 101');

    console.log('\n--- Test 2: PUT /api/preferences/me persists ---');
    const prefData = {
      preferences: {
        days: { MON: 'PREFER' },
        timeRanges: [{ id: 't1', kind: 'PREFER', from: '08:00', to: '10:00' }],
        groups: ['101'],
        note: 'Test note',
        priority: ['day:MON']
      }
    };
    const res2 = await request('PUT', '/api/preferences/me', prefData, { _id: student._id, role: 'advising_student' });
    console.log('Status: ' + res2.status);
    if (res2.status !== 200) throw new Error('Expected 200');
    const saved = await Preference.findOne({ student: student._id });
    if (saved.preferences.note !== 'Test note') throw new Error('Persistence failed');

    console.log('\n--- Test 3: Invalid preferences rejected ---');
    const res3a = await request('PUT', '/api/preferences/me', {
      preferences: { days: { MON: 'DAY_OFF', TUE: 'DAY_OFF', WED: 'DAY_OFF' } }
    }, { _id: student._id, role: 'advising_student' });
    console.log('Too many days off: ' + res3a.status);
    if (res3a.status !== 400) throw new Error('Expected 400 for too many days off');

    const res3b = await request('PUT', '/api/preferences/me', {
      preferences: { groups: ['1', '2', '3', '4'] }
    }, { _id: student._id, role: 'advising_student' });
    console.log('Too many groups: ' + res3b.status);
    if (res3b.status !== 400) throw new Error('Expected 400 for too many groups');

    const res3c = await request('PUT', '/api/preferences/me', {
      preferences: { timeRanges: [{ id: 't1', from: '10:00', to: '08:00' }] }
    }, { _id: student._id, role: 'advising_student' });
    console.log('Invalid time range: ' + res3c.status);
    if (res3c.status !== 400) throw new Error('Expected 400 for invalid time range');

    console.log('\n--- Test 4: Saving after advisingEnd returns 403 ---');
    await AcademicTerm.updateOne({ _id: termId }, { advisingEnd: new Date(Date.now() - 86400000) });
    const res4 = await request('PUT', '/api/preferences/me', prefData, { _id: student._id, role: 'advising_student' });
    console.log('Expired deadline: ' + res4.status);
    if (res4.status !== 403) throw new Error('Expected 403 for expired deadline');

    console.log('\n--- Test 5 & 6: Staff access ---');
    const res5 = await request('GET', '/api/students/' + student._id + '/preferences', null, { _id: advisor._id, role: 'advisor' });
    console.log('Advisor access: ' + res5.status);
    if (res5.status !== 200) throw new Error('Expected 200 for advisor');

    const res6 = await request('GET', '/api/students/' + student._id + '/preferences', null, { _id: coordinator._id, role: 'coordinator' });
    console.log('Coordinator access: ' + res6.status);
    if (res6.status !== 200) throw new Error('Expected 200 for coordinator');

    console.log('\n--- Test 7: Student cannot access another student ---');
    const otherStudentId = new mongoose.Types.ObjectId();
    const res7 = await request('GET', '/api/students/' + otherStudentId + '/preferences', null, { _id: student._id, role: 'advising_student' });
    console.log('Student accessing other: ' + res7.status);
    if (res7.status !== 403) throw new Error('Expected 403 for student accessing other');

    console.log('\n✅ All tests passed!');
  } catch (error) {
    console.error('\n❌ Test failed:');
    console.error(error);
    process.exit(1);
  } finally {
    if (termId && originalAdvisingEnd) {
      await AcademicTerm.updateOne({ _id: termId }, { advisingEnd: originalAdvisingEnd });
    }
    await mongoose.connection.close();
  }
}

runTest();
