import mongoose from 'mongoose';
import Preference from '../models/preferenceModel.js';
import AcademicTerm from '../models/termModel.js';
import LectureScheduleTemplate from '../models/lectureScheduleTemplateModel.js';
import User from '../models/userModel.js';

const PREFERENCE_FIELDS = ['days', 'timeRanges', 'groups', 'note', 'priority'];
const DAY_KEYS = ['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU'];
const DAY_CHOICES = ['PREFER', 'AVOID', 'DAY_OFF'];
const RANGE_KINDS = ['PREFER', 'AVOID'];
// _id is the identifier the server adds to each saved range; it may be sent back.
const RANGE_FIELDS = ['id', 'kind', 'from', 'to', '_id'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const GROUP_NUMBER = /^[1-9]\d*$/;
const MAX_DAYS_OFF = 2;
const MAX_GROUPS = 3;
const NOTE_MAX_LENGTH = 500;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Validates a submitted preferences object (#57). Every field is optional; a
// missing field is stored empty, so each save fully replaces the previous one.
// Returns { error } or { preferences } in the complete stored shape.
function normalizePreferences(input) {
  if (!isPlainObject(input)) return { error: 'preferences must be an object' };
  const unknown = Object.keys(input).filter((key) => !PREFERENCE_FIELDS.includes(key));
  if (unknown.length) return { error: `Unknown preference field: ${unknown.join(', ')}` };

  const days = input.days ?? {};
  if (!isPlainObject(days)) return { error: 'days must be an object' };
  for (const [day, choice] of Object.entries(days)) {
    if (!DAY_KEYS.includes(day)) return { error: `Unknown day: ${day}` };
    if (!DAY_CHOICES.includes(choice)) return { error: `Day ${day} must be one of ${DAY_CHOICES.join(', ')}` };
  }
  if (Object.values(days).filter((choice) => choice === 'DAY_OFF').length > MAX_DAYS_OFF) {
    return { error: `You can ask for at most ${MAX_DAYS_OFF} days off` };
  }

  const ranges = input.timeRanges ?? [];
  if (!Array.isArray(ranges)) return { error: 'timeRanges must be a list' };
  const timeRanges = [];
  for (const range of ranges) {
    if (!isPlainObject(range)) return { error: 'Each time range must be an object' };
    if (Object.keys(range).some((key) => !RANGE_FIELDS.includes(key))) {
      return { error: 'A time range may only contain id, kind, from and to' };
    }
    const { id, kind, from, to } = range;
    if (typeof id !== 'string' || !id.trim()) return { error: 'Each time range needs an id' };
    if (timeRanges.some((saved) => saved.id === id)) return { error: `Time range ${id} is listed twice` };
    if (!RANGE_KINDS.includes(kind)) return { error: `Time range ${id} kind must be one of ${RANGE_KINDS.join(', ')}` };
    if (!TIME.test(from) || !TIME.test(to)) return { error: `Time range ${id} times must use HH:mm` };
    if (to <= from) return { error: `Time range ${id} is invalid: end time must be after start time` };
    timeRanges.push({ id, kind, from, to });
  }

  const groups = input.groups ?? [];
  if (!Array.isArray(groups)) return { error: 'groups must be a list' };
  if (groups.length > MAX_GROUPS) return { error: `You can choose at most ${MAX_GROUPS} preferred groups` };
  if (!groups.every((group) => typeof group === 'string' && GROUP_NUMBER.test(group))) {
    return { error: 'Each preferred group must be a positive group number' };
  }
  if (new Set(groups).size !== groups.length) return { error: 'A preferred group is listed twice' };

  const note = input.note ?? '';
  if (typeof note !== 'string') return { error: 'note must be text' };
  if (note.trim().length > NOTE_MAX_LENGTH) return { error: `The note can be at most ${NOTE_MAX_LENGTH} characters` };

  // Optional; when given, each entry must rank something that was submitted.
  const priority = input.priority ?? [];
  if (!Array.isArray(priority)) return { error: 'priority must be a list' };
  const rankable = new Set([
    ...Object.keys(days).map((day) => `day:${day}`),
    ...timeRanges.map((range) => `time:${range.id}`),
    ...(groups.length ? ['groups'] : []),
  ]);
  for (const entry of priority) {
    if (!rankable.has(entry)) return { error: `Priority entry ${String(entry)} does not match a submitted preference` };
  }
  if (new Set(priority).size !== priority.length) return { error: 'A priority entry is listed twice' };

  return { preferences: { days: { ...days }, timeRanges, groups: [...groups], note: note.trim(), priority: [...priority] } };
}

// False when nothing was submitted or every field is empty. Priority alone
// cannot exist, since each entry must rank a submitted preference.
function hasAnyPreference(preferences) {
  if (!preferences) return false;
  const { days, timeRanges, groups, note } = preferences;
  const dayCount = days instanceof Map ? days.size : Object.keys(days ?? {}).length;
  return dayCount > 0 || (timeRanges?.length ?? 0) > 0 || (groups?.length ?? 0) > 0 || Boolean(note?.trim());
}

// Group numbers of the published generated lecture templates for the student's
// cohort in the given term, ascending.
async function findAvailableGroups(term, student) {
  const groups = await LectureScheduleTemplate.distinct('groupNumber', {
    academicTerm: term._id,
    major: student.major,
    semesterNumber: student.currentSemester,
    publicationStatus: 'published',
  });
  return groups.sort((a, b) => a - b);
}

export async function getMyPreferences(req, res, next) {
  try {
    const userId = req.user._id;

    // 1. Find current active term
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 2. Find student to get major and semester
    const student = await User.findById(userId);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    // 3. Derive available groups from published templates
    const availableGroups = await findAvailableGroups(currentTerm, student);

    // 4. Find or create preferences for this student and term
    let prefDoc = await Preference.findOne({ student: userId, term: currentTerm._id });

    const preferences = prefDoc ? prefDoc.preferences : {
      days: {},
      timeRanges: [],
      groups: [],
      note: '',
      priority: [],
    };

    const updatedAt = prefDoc ? prefDoc.updatedAt : null;

    // 5. Check if editable based on advisingEnd
    const now = new Date();
    const editable = now < currentTerm.advisingEnd;

    return res.json({
      editable,
      advisingDeadline: currentTerm.advisingEnd,
      updatedAt,
      availableGroups,
      preferences,
      hasPreferences: hasAnyPreference(prefDoc?.preferences),
    });
  } catch (error) {
    return next(error);
  }
}

export async function saveMyPreferences(req, res, next) {
  try {
    const userId = req.user._id;

    // 1. Find active term and verify deadline
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    const now = new Date();
    if (now >= currentTerm.advisingEnd) {
      return res.status(403).json({ error: 'The advising deadline has passed; preferences can no longer be changed' });
    }

    // 2. Validate (Req #57). A missing body is refused so saved preferences are never cleared by accident.
    if (req.body?.preferences === undefined) {
      return res.status(400).json({ error: 'preferences is required; send an empty object to clear them' });
    }
    const { error, preferences } = normalizePreferences(req.body.preferences);
    if (error) return res.status(400).json({ error });

    // 3. Upsert preference document; the complete object replaces the previous save
    const prefDoc = await Preference.findOneAndUpdate(
      { student: userId, term: currentTerm._id },
      { preferences },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );

    // 4. Return current state (similar to getMyPreferences)
    const student = await User.findById(userId);
    const availableGroups = await findAvailableGroups(currentTerm, student);

    return res.json({
      editable: true,
      advisingDeadline: currentTerm.advisingEnd,
      updatedAt: prefDoc.updatedAt,
      availableGroups,
      preferences: prefDoc.preferences,
      hasPreferences: hasAnyPreference(prefDoc.preferences),
    });
  } catch (error) {
    return next(error);
  }
}

export async function getStudentPreferences(req, res, next) {
  try {
    const studentId = req.params.studentId;

    // 1. Validate the target user's ID and advising-student role
    if (!mongoose.isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'Invalid student ID' });
    }

    const student = await User.findById(studentId).select('role');
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Target user is not an advising student' });
    }

    // 2. Find active term
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    // 3. Find preferences for the target student
    const prefDoc = await Preference.findOne({ student: studentId, term: currentTerm._id });

    if (!prefDoc) {
      return res.json({
        updatedAt: null,
        advisingDeadline: currentTerm.advisingEnd,
        preferences: {
          days: {},
          timeRanges: [],
          groups: [],
          note: '',
          priority: [],
        },
      });
    }

    return res.json({
      updatedAt: prefDoc.updatedAt,
      advisingDeadline: currentTerm.advisingEnd,
      preferences: prefDoc.preferences,
    });
  } catch (error) {
    return next(error);
  }
}
