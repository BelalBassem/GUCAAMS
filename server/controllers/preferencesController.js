import mongoose from 'mongoose';
import Preference from '../models/preferenceModel.js';
import AcademicTerm from '../models/termModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import User from '../models/userModel.js';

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
    const templates = await StandardScheduleTemplate.find({
      term: currentTerm._id,
      major: student.major,
      semester: student.currentSemester,
      status: 'published',
    });
    const availableGroups = [...new Set(templates.map((t) => t.studyGroupNumber))].sort((a, b) => a - b);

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
    });
  } catch (error) {
    return next(error);
  }
}

export async function saveMyPreferences(req, res, next) {
  try {
    const userId = req.user._id;
    const { preferences } = req.body;

    // 1. Find active term and verify deadline
    const currentTerm = await AcademicTerm.findOne({ isActive: true });
    if (!currentTerm) return res.status(404).json({ error: 'No active academic term found' });

    const now = new Date();
    if (now >= currentTerm.advisingEnd) {
      return res.status(403).json({ error: 'The advising deadline has passed; preferences can no longer be changed' });
    }

    // 2. Basic validation (as per Req #57 constraints)
    const daysOffCount = Object.values(preferences.days || {}).filter(v => v === 'DAY_OFF').length;
    if (daysOffCount > 2) {
      return res.status(400).json({ error: 'You can ask for at most 2 days off' });
    }

    if ((preferences.groups || []).length > 3) {
      return res.status(400).json({ error: 'You can choose at most 3 preferred groups' });
    }

    for (const range of (preferences.timeRanges || [])) {
      if (range.to <= range.from) {
        return res.status(400).json({ error: `Time range ${range.id} is invalid: end time must be after start time` });
      }
    }

    // 3. Upsert preference document
    const prefDoc = await Preference.findOneAndUpdate(
      { student: userId, term: currentTerm._id },
      { preferences },
      { upsert: true, new: true }
    );

    // 4. Return current state (similar to getMyPreferences)
    const student = await User.findById(userId);
    const templates = await StandardScheduleTemplate.find({
      term: currentTerm._id,
      major: student.major,
      semester: student.currentSemester,
      status: 'published',
    });
    const availableGroups = [...new Set(templates.map((t) => t.studyGroupNumber))].sort((a, b) => a - b);

    return res.json({
      editable: true,
      advisingDeadline: currentTerm.advisingEnd,
      updatedAt: prefDoc.updatedAt,
      availableGroups,
      preferences: prefDoc.preferences,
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
