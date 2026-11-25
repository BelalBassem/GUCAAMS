import { randomUUID } from 'node:crypto';
import Joi from 'joi';
import OfferingDuplication from '../models/offeringDuplicationModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Elective from '../models/electiveScheduleModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { copyDuplicationLayouts, reviewDuplication } from '../config/offeringDuplication.js';
import { idOf, DAY_FIELDS, CAPACITIES, INSTRUCTOR_CATEGORY } from '../config/generatedTimetable.js';
import { TEACHING_SLOTS, WEEK_PATTERNS } from '../config/teachingTimetable.js';
import { termState } from './generatedScheduleTemplateService.js';
import { handleOfferingError } from './courseOfferingController.js';

const objectId = Joi.string().hex().length(24).lowercase().required();
const season = Joi.string().valid('Winter', 'Spring', 'Summer Round 1', 'Summer Round 2').required();
const revision = Joi.number().integer().min(0).required();
const key = Joi.string().max(100).required();
const number = Joi.number().integer().min(1).required();
const meetingFields = {
  day: Joi.string().valid(...DAY_FIELDS).required(),
  slot: Joi.number().integer().min(1).max(5).required(),
  weekPattern: Joi.string().valid(...WEEK_PATTERNS).required(),
  room: objectId,
  instructorId: objectId,
};
const changeSchema = Joi.object({
  expectedRevision: revision,
  change: Joi.alternatives().try(
    Joi.object({ type: Joi.valid('EDIT_MEETING').required(), meetingId: key, ...meetingFields }),
    Joi.object({ type: Joi.valid('ADD_MEETING').required(), groupId: key, courseOffering: objectId,
      componentType: Joi.string().valid(...Object.keys(CAPACITIES)).required(), ...meetingFields }),
    Joi.object({ type: Joi.valid('REMOVE_MEETING').required(), meetingId: key }),
    Joi.object({ type: Joi.valid('ADD_GROUP').required(), major: objectId, semesterNumber: number,
      groupNumber: number, tutorialNumber: number.optional() }),
    Joi.object({ type: Joi.valid('REMOVE_GROUP').required(), groupId: key }),
  ).required(),
});
const queueSchema = Joi.object({
  sourceAcademicYear: Joi.string().pattern(/^\d{4}\/\d{4}$/).required(),
  sourceSeason: season,
  targetTermId: objectId,
}).required();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function check(schema, raw) {
  const { error, value } = schema.validate(raw);
  if (error) fail(400, error.details[0].message);
  return value;
}

function validateTerms(source, target) {
  if (!source) fail(404, 'Source term not found');
  if (season.validate(deriveTermDetails(source.name)?.season).error) fail(409, 'Choose a previous teaching term');
  if (!target) fail(404, 'Target term not found');
  if (target.isArchived || !deriveTermDetails(target.name)) fail(409, 'Choose a valid, non-archived target term');
  if (idOf(source) === idOf(target) || !(new Date(source.termEnd) < new Date(target.termStart))) {
    fail(409, 'The source term must end before the target term starts');
  }
}

async function readSource(id, session) {
  const lectures = await Lecture.find({ academicTerm: id }).session(session).lean();
  const tutorials = await Tutorial.find({ academicTerm: id }).session(session).lean();
  const electives = await Elective.find({ academicTerm: id }).session(session).lean();
  const offerings = await CourseOffering.find({ term: id }).populate('course').session(session).lean();
  return { lectures, tutorials, electives, offerings };
}

async function review(batch, session) {
  const state = await termState(batch.target, session);
  const requested = new Set(batch.created.map((entry) => idOf(entry.offeringId)));
  const relatedOfferings = state.offerings.filter((row) => requested.has(idOf(row)) || row.publicationStatus === 'published');
  const userIds = [...new Set(relatedOfferings.flatMap((row) => row.instructors.map((entry) => entry.userId).filter(Boolean)).map(idOf))];
  const cohorts = [...new Map(batch.groups.map((row) => [`${row.major}:${row.semesterNumber}`,
    { major: row.major, currentSemester: row.semesterNumber }])).values()];
  const lookups = [{ _id: { $in: userIds } }];
  if (cohorts.length) lookups.push({ role: { $in: STUDENT_ROLES }, isActive: true, $or: cohorts });
  const users = await User.find({ $or: lookups }).select('role isActive major currentSemester teachingMajor fullName email').session(session).lean();
  const assignments = await StudentSchedule.find({ academicTerm: batch.target }).select('academicTerm major semesterNumber').session(session).lean();
  const result = reviewDuplication(batch, state, users, assignments);
  const existingOfferingIds = [...new Set(batch.meetings.map((row) => row.courseOffering).filter((id) => !requested.has(id)))];
  // Refuse to reuse a cohort with dangling advising references too.
  if (existingOfferingIds.length && await DraftSchedule.exists({ academicTerm: batch.target,
    'selectedMeetings.offeringId': { $in: existingOfferingIds } }).session(session)) {
    result.issues.push({ kind: 'COHORT', message: 'An advising draft already references a target offering in the copied layout' });
  }
  return { ...result, state, relatedOfferings };
}

const summary = (batch) => ({
  id: idOf(batch), sourceName: batch.sourceName, targetName: batch.targetName, status: batch.status, revision: batch.revision,
  created: batch.created, skipped: batch.skipped,
});
function detail(batch, result) {
  return { ...summary(batch), groups: batch.groups, meetings: batch.meetings.map((row) => ({
    ...row, remainingCapacity: row.maximumCapacity,
  })), issues: result?.issues ?? [], slots: TEACHING_SLOTS, days: DAY_FIELDS,
  majors: result?.state.majors.map(({ _id, name }) => ({ id: idOf(_id), name })) ?? [],
  rooms: result?.state.rooms.map(({ _id, roomLocation, roomType }) => ({ id: idOf(_id), name: roomLocation, type: roomType })) ?? [],
  offerings: result?.relatedOfferings.filter((row) => row.course).map((row) => ({
    id: idOf(row), code: row.course.code, name: row.course.name, electiveBlock: row.electiveBlock, instructors: row.instructors,
  })) ?? [] };
}

async function withBatch(rawId, work, { readSourceTerm = false } = {}) {
  const id = check(objectId, rawId);
  const initial = await OfferingDuplication.findById(id).lean();
  if (!initial) fail(404, 'Duplication batch not found');
  return withOfferingTermTransaction(initial.target, async (session) => {
    const batch = await OfferingDuplication.findById(id).session(session);
    if (!batch) fail(404, 'Duplication batch not found');
    const target = await AcademicTerm.findById(batch.target).session(session);
    if (!target || target.isArchived || !deriveTermDetails(target.name)) fail(409, 'The target term is unavailable');
    return work(batch, session, target);
  }, { lockCurriculum: true, additionalTermIds: readSourceTerm ? [initial.source] : [] });
}

export async function listDuplicationSources(req, res, next) {
  try {
    const rows = await AcademicTerm.find({}).select('name termEnd').lean();
    const terms = rows.flatMap((row) => {
      const details = deriveTermDetails(row.name);
      return details && !season.validate(details.season).error
        ? [{ id: idOf(row), name: row.name, termEnd: row.termEnd, ...details }] : [];
    }).sort((a, b) => new Date(b.termEnd) - new Date(a.termEnd));
    res.json({ terms });
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function listDuplications(req, res, next) {
  try {
    const target = check(objectId, req.query.targetTermId);
    const batches = await OfferingDuplication.find({ target }).sort({ createdAt: -1 }).lean();
    res.json({ batches: batches.map(summary) });
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function queueDuplication(req, res, next) {
  try {
    const input = check(queueSchema, req.body);
    const [year] = input.sourceAcademicYear.split('/').map(Number);
    const name = `${input.sourceSeason} ${input.sourceSeason === 'Winter' ? year : year + 1}`;
    if (deriveTermDetails(name)?.academicYear !== input.sourceAcademicYear) fail(400, 'Choose a valid academic year');
    const result = await withOfferingTermTransaction(input.targetTermId, async (session) => {
      const source = await AcademicTerm.findOne({ name }).session(session);
      const target = await AcademicTerm.findById(input.targetTermId).session(session);
      validateTerms(source, target);
      const existing = await OfferingDuplication.findOne({ source: source._id, target: target._id,
        status: { $in: ['QUEUED', 'REVIEW'] } }).session(session);
      if (existing) return { status: 200, batch: existing };
      const batch = new OfferingDuplication({ source: source._id, target: target._id, sourceName: source.name, targetName: target.name });
      await batch.save({ session });
      return { status: 201, batch };
    }, { lockCurriculum: true });
    res.status(result.status).json({ batch: summary(result.batch) });
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function getDuplication(req, res, next) {
  try {
    const batch = await OfferingDuplication.findById(check(objectId, req.params.id)).lean();
    if (!batch) fail(404, 'Duplication batch not found');
    res.json({ batch: detail(batch, batch.status === 'REVIEW' ? await review(batch, null) : null) });
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function processDuplication(req, res, next) {
  try {
    await CourseOffering.init();
    const result = await withBatch(req.params.id, async (batch, session, target) => {
      if (batch.status !== 'QUEUED') return summary(batch);
      const source = await AcademicTerm.findById(batch.source).session(session);
      validateTerms(source, target);
      batch.sourceName = source.name;
      batch.targetName = target.name;
      const sourceState = await readSource(batch.source, session);
      const existing = new Set((await CourseOffering.find({ term: batch.target }).select('course').session(session).lean()).map((row) => idOf(row.course)));
      const mapping = new Map();
      for (const row of sourceState.offerings) {
        const code = row.course?.code ?? idOf(row);
        if (!row.course || row.course.isArchived || existing.has(idOf(row.course)) || !row.instructors?.length
          || row.instructors.some((entry) => !entry.userId || !entry.name || !Object.values(INSTRUCTOR_CATEGORY).includes(entry.instructorType))) {
          const reason = row.course && existing.has(idOf(row.course)) ? 'Already offered in the target term'
            : !row.course || row.course.isArchived ? 'Catalogue course is unavailable' : 'The source instructor roster is incomplete';
          batch.skipped.push({ code, reason });
          continue;
        }
        const offering = new CourseOffering({ course: row.course._id, term: batch.target, instructors: row.instructors.map((entry) => ({
          userId: entry.userId, name: entry.name, email: entry.email, instructorType: entry.instructorType,
        })), ...(row.electiveBlock == null ? {} : { electiveBlock: row.electiveBlock }), duplicationBatch: batch._id, publicationStatus: 'draft' });
        await offering.save({ session });
        mapping.set(idOf(row), idOf(offering));
        batch.created.push({ offeringId: idOf(offering), code });
      }
      const layouts = copyDuplicationLayouts(sourceState, mapping);
      batch.groups = layouts.groups;
      batch.meetings = layouts.meetings;
      batch.created = batch.created.map((row) => ({ ...row, layoutCohorts: [...(layouts.layoutCohorts.get(row.offeringId) ?? [])] }));
      batch.status = batch.created.length ? 'REVIEW' : 'EMPTY';
      batch.revision += 1;
      await batch.save({ session });
      return summary(batch);
    }, { readSourceTerm: true });
    res.json({ batch: result });
  } catch (error) { return handleOfferingError(error, res, next); }
}

function assertRevision(batch, expectedRevision) {
  if (batch.status !== 'REVIEW') fail(409, 'This batch is no longer in review');
  if (batch.revision !== expectedRevision) fail(409, 'The review changed. Reload the batch and try again.');
}

async function applyEdit(batch, change, session) {
  const { type, ...fields } = change;
  if (type === 'ADD_GROUP') {
    const id = [fields.major, fields.semesterNumber, fields.groupNumber, fields.tutorialNumber ?? ''].join(':');
    if (batch.groups.some((row) => row.id === id)) fail(409, 'This group already exists in the copy');
    if (fields.tutorialNumber && !batch.groups.some((row) => row.id === [fields.major, fields.semesterNumber, fields.groupNumber, ''].join(':'))) {
      fail(409, 'Add the parent lecture group first');
    }
    batch.groups.push({ id, ...fields });
    return;
  }
  if (type === 'REMOVE_GROUP') {
    const group = batch.groups.find((row) => row.id === fields.groupId);
    if (!group) fail(404, 'Copied group not found');
    if (!group.tutorialNumber && batch.groups.some((row) => row.tutorialNumber && row.id.startsWith(group.id))) {
      fail(409, 'Remove the tutorial groups before removing their lecture group');
    }
    batch.groups = batch.groups.filter((row) => row.id !== group.id);
    batch.meetings = batch.meetings.filter((row) => row.groupId !== group.id);
    return;
  }
  if (type === 'ADD_MEETING') {
    if (!batch.groups.some((row) => row.id === fields.groupId)) fail(404, 'Copied group not found');
    const offering = await CourseOffering.findOne({ _id: fields.courseOffering, term: batch.target,
      $or: [{ duplicationBatch: batch._id }, { publicationStatus: 'published' }] }).session(session);
    if (!offering) fail(409, 'Choose a copied or published target offering');
    const newMeeting = { ...fields, maximumCapacity: CAPACITIES[fields.componentType], id: randomUUID() };
    if (offering.electiveBlock != null) {
      const sibling = batch.meetings.find((row) => row.groupId === fields.groupId && row.blockNumber === offering.electiveBlock
        && row.componentType === fields.componentType);
      Object.assign(newMeeting, { blockNumber: offering.electiveBlock, weekPattern: 'EVERY_WEEK',
        ...(sibling ? { day: sibling.day, slot: sibling.slot } : {}) });
    }
    batch.meetings.push(newMeeting);
    return;
  }
  const { meetingId, ...updates } = fields;
  const meeting = batch.meetings.find((row) => row.id === meetingId);
  if (!meeting) fail(404, 'Copied meeting not found');
  if (type === 'REMOVE_MEETING') {
    batch.meetings = batch.meetings.filter((row) => row.id !== meetingId);
    return;
  }
  batch.meetings = batch.meetings.map((row) => {
    if (row.id === meetingId) return { ...row, ...updates, instructorName: null,
      ...(meeting.blockNumber == null ? {} : { weekPattern: 'EVERY_WEEK' }) };
    if (meeting.blockNumber != null && row.groupId === meeting.groupId && row.blockNumber === meeting.blockNumber
      && row.componentType === meeting.componentType) return { ...row, day: updates.day, slot: updates.slot };
    return row;
  });
}

export async function editDuplication(req, res, next) {
  try {
    const input = check(changeSchema, req.body);
    const result = await withBatch(req.params.id, async (batch, session) => {
      assertRevision(batch, input.expectedRevision);
      await applyEdit(batch, input.change, session);
      batch.revision += 1;
      await batch.save({ session });
      return detail(batch, await review(batch, session));
    });
    res.json({ batch: result });
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function publishDuplication(req, res, next) {
  try {
    const input = check(Joi.object({ expectedRevision: revision }).required(), req.body);
    const result = await withBatch(req.params.id, async (batch, session) => {
      if (batch.status === 'PUBLISHED') return { batch: summary(batch) };
      assertRevision(batch, input.expectedRevision);
      const current = await review(batch, session);
      if (current.issues.length) return { error: 'Resolve the issues before publishing', batch: detail(batch, current) };
      for (const row of batch.created) {
        const offering = await CourseOffering.findOne({ _id: row.offeringId, term: batch.target, duplicationBatch: batch._id,
          publicationStatus: 'draft' }).session(session);
        if (!offering) fail(409, 'A copied offering changed. Reload the batch.');
        offering.publicationStatus = 'published';
        offering.duplicationBatch = undefined;
        await offering.save({ session });
      }
      for (const row of current.core) {
        const Model = row.tutorialNumber == null ? Lecture : Tutorial;
        await new Model(row).save({ session });
      }
      for (const row of current.electives) await new Elective(row).save({ session });
      batch.status = 'PUBLISHED';
      batch.revision += 1;
      await batch.save({ session });
      return { batch: summary(batch) };
    });
    res.status(result.error ? 409 : 200).json(result);
  } catch (error) { return handleOfferingError(error, res, next); }
}
