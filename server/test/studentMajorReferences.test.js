import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import User from '../models/userModel.js';
import { createCourse } from '../controllers/courseController.js';
import { planStudentMajorReferences } from '../seedStudentMajorRefs.js';

const csMajor = {
  _id: new mongoose.Types.ObjectId(),
  name: 'Computer Science and Engineering',
};
const dmetMajor = {
  _id: new mongoose.Types.ObjectId(),
  name: 'Digital Media Engineering and Technology',
};

const student = (major) => ({
  _id: new mongoose.Types.ObjectId(),
  role: 'normal_student',
  major,
});

test('maps existing abbreviations and ampersand spellings to unique Major references', () => {
  const users = [
    student('CSEN'),
    student('Computer Science & Engineering'),
    student('Digital Media Engineering & Technology'),
    student('DMET'),
  ];

  const plan = planStudentMajorReferences(users, [csMajor, dmetMajor]);

  assert.equal(plan.issues.length, 0);
  assert.equal(plan.updates.length, 4);
  assert.equal(String(plan.updates[0].majorId), String(csMajor._id));
  assert.equal(String(plan.updates[1].majorId), String(csMajor._id));
  assert.equal(String(plan.updates[2].majorId), String(dmetMajor._id));
  assert.equal(String(plan.updates[3].majorId), String(dmetMajor._id));
});

test('leaves a valid existing ObjectId reference unchanged', () => {
  const plan = planStudentMajorReferences([student(csMajor._id)], [csMajor]);

  assert.equal(plan.updates.length, 0);
  assert.equal(plan.alreadyReferenced, 1);
  assert.equal(plan.issues.length, 0);
});

test('reports unknown, missing, orphaned and ambiguous major values for preflight rejection', () => {
  const unknown = student('Undeclared major');
  const missing = student(undefined);
  const orphaned = student(new mongoose.Types.ObjectId());
  const ambiguous = student('Computer Science and Engineering');
  const duplicateMajor = { ...csMajor, _id: new mongoose.Types.ObjectId() };
  const plan = planStudentMajorReferences(
    [unknown, missing, orphaned, ambiguous],
    [csMajor, duplicateMajor, dmetMajor],
  );

  assert.equal(plan.updates.length, 0);
  assert.equal(plan.issues.length, 4);
  assert.ok(plan.issues.some((issue) => issue.reason === 'Major name does not match the catalogue'));
  assert.ok(plan.issues.some((issue) => issue.reason === 'Student major is missing or is not a string/reference'));
  assert.ok(plan.issues.some((issue) => issue.reason === 'Major reference does not exist'));
  assert.ok(plan.issues.some((issue) => issue.reason === 'Major name is ambiguous'));
});

test('User.major is a Major reference and Course has no offeringSeasons path', () => {
  const majorPath = User.schema.path('major');

  assert.equal(majorPath.instance, 'ObjectId');
  assert.equal(majorPath.options.ref, 'Major');
  assert.equal(Course.schema.path('offeringSeasons'), undefined);
});

test('course creation rejects the removed offeringSeasons field', async () => {
  let response;
  const res = {
    status(status) {
      this.statusCode = status;
      return this;
    },
    json(body) {
      response = { statusCode: this.statusCode, body };
      return response;
    },
  };

  await createCourse({
    body: {
      code: 'TEST101',
      name: 'Test Course',
      lectureHours: 1,
      tutorialHours: 0,
      labHours: 0,
      courseType: 'CORE',
      recommendedSemesters: [{ major: csMajor._id.toString(), semester: 1 }],
      majors: [csMajor._id.toString()],
      prerequisites: [],
      offeringSeasons: ['Spring'],
    },
  }, res, (error) => { throw error; });

  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /offeringSeasons.*not allowed/i);
});
