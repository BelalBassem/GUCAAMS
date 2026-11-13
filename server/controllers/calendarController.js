import Joi from 'joi';
import jwt from 'jsonwebtoken';
import CalendarConnection from '../models/calendarConnectionModel.js';
import AcademicTerm from '../models/termModel.js';
import { readAssignedSchedule, canExportSchedule } from './generatedScheduleReadService.js';
import { advisingStudentView, advisingPdfSchedule } from './scheduleController.js';
import { calendarEvents } from '../config/calendarEvents.js';
import {
  accessToken, authorizationUrl, calendarError, decryptToken, deleteEvent, encryptToken, exchangeCode, insertEvent,
  isConfigured, revokeToken,
} from '../config/googleCalendar.js';

const STATE_AUDIENCE = 'calendar-oauth';
// A sync that has not finished after this long is treated as abandoned
const SYNC_LOCK_MS = 5 * 60 * 1000;
const callbackSchema = Joi.object({
  code: Joi.string().trim().max(4096).required(),
  state: Joi.string().trim().max(4096).required(),
}).unknown(true);

// Errors of this feature carry a code for the frontend: { error, code }
async function respond(res, work) {
  try {
    const body = await work();
    return res.json(body);
  } catch (err) {
    if (err.status && err.code) return res.status(err.status).json({ error: err.message, code: err.code });
    throw err;
  }
}

// #116 - The student's processed schedule, the same one they can download (#49, #81), as calendar sessions.
// A normal student's assigned schedule is their processed schedule; an advising student's must be Processed.
export const calendarSchedule = {
  async read(student) {
    try {
      if (student.role === 'advising_student') {
        const view = await advisingStudentView(student, student);
        if (!view.processed) throw calendarError(409, 'SCHEDULE_NOT_PROCESSED', 'Your schedule can be added to a calendar once it is processed');
        const term = await AcademicTerm.findById(view.term.id).lean();
        return { term, sessions: advisingPdfSchedule(view).sessions };
      }
      const schedule = await readAssignedSchedule(student._id);
      if (!canExportSchedule(student, schedule.assignment)) throw calendarError(409, 'SCHEDULE_NOT_PROCESSED', 'You do not have a processed schedule yet');
      return { term: schedule.term, sessions: schedule.sessions };
    } catch (err) {
      // "No schedule" and similar read errors mean there is nothing to sync yet
      if (err.status && !err.code) throw calendarError(409, 'SCHEDULE_NOT_PROCESSED', err.message);
      throw err;
    }
  },
};

const toCalendarSession = (session) => ({
  courseCode: session.courseCode, courseName: session.courseName, type: session.type, day: session.day, slot: session.slot,
  weekPattern: session.weekPattern, room: session.room?.roomLocation ?? null, instructors: session.instructors ?? [],
  groupNumber: session.groupNumber ?? null, tutorialNumber: session.tutorialNumber ?? null,
});

async function calendarStatus(student, connection) {
  let available = isConfigured();
  let unavailableReason = available ? null : 'Calendar sync is not configured on the server';
  if (available) {
    try {
      await calendarSchedule.read(student);
    } catch (err) {
      if (!err.code) throw err;
      available = false;
      unavailableReason = err.message;
    }
  }
  return {
    provider: 'GOOGLE', connected: Boolean(connection), accountEmail: connection?.accountEmail ?? null,
    lastSyncedAt: connection?.lastSyncedAt ?? null, eventsCreated: connection?.eventIds?.length ?? 0, available, unavailableReason,
  };
}

// #116 - Whether calendar sync is available and connected for me
export function getCalendarStatus(req, res) {
  return respond(res, async () => calendarStatus(req.user, await CalendarConnection.findOne({ user: req.user._id }).lean()));
}

// #116 - Google's consent page for me. The state ties Google's answer to this student and expires after 10 minutes.
export function getGoogleAuthUrl(req, res) {
  return respond(res, async () => {
    if (!isConfigured()) throw calendarError(503, 'CALENDAR_NOT_CONFIGURED', 'Calendar sync is not configured on the server');
    await calendarSchedule.read(req.user);
    const state = jwt.sign({ sub: String(req.user._id) }, process.env.JWT_SECRET, { audience: STATE_AUDIENCE, expiresIn: '10m' });
    return { url: authorizationUrl(state) };
  });
}

// #116 - Finish connecting with the code Google sent back to /calendar/callback. Only the refresh token is kept, encrypted.
export function completeGoogleCallback(req, res) {
  return respond(res, async () => {
    const { error, value } = callbackSchema.validate(req.body ?? {});
    if (error) {
      throw req.body?.state && !req.body?.code
        ? calendarError(400, 'ACCESS_DENIED', 'Google did not grant access to your calendar')
        : calendarError(400, 'INVALID_STATE', 'This sign-in link is invalid; start connecting again from My Schedule');
    }
    let state;
    try {
      state = jwt.verify(value.state, process.env.JWT_SECRET, { audience: STATE_AUDIENCE });
    } catch {
      state = null;
    }
    if (state?.sub !== String(req.user._id)) {
      throw calendarError(400, 'INVALID_STATE', 'This sign-in link expired; start connecting again from My Schedule');
    }

    const { refreshToken, accountEmail } = await exchangeCode(value.code);
    const previous = await CalendarConnection.findOne({ user: req.user._id }).select('accountEmail').lean();
    // Events created in a different Google account are not that account's to replace
    const sameAccount = previous && previous.accountEmail === accountEmail;
    const connection = await CalendarConnection.findOneAndUpdate({ user: req.user._id }, {
      $set: { provider: 'GOOGLE', accountEmail, refreshToken: encryptToken(refreshToken), connectedAt: new Date(),
        ...(sameAccount ? {} : { eventIds: [], academicTerm: null, lastSyncedAt: null }) },
    }, { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }).lean();
    return calendarStatus(req.user, connection);
  });
}

// #116 - Put my processed schedule in my Google Calendar as recurring events for the teaching period.
// The events of the previous sync are replaced, not duplicated.
export function syncCalendar(req, res) {
  return respond(res, async () => {
    const claimed = await CalendarConnection.findOneAndUpdate(
      { user: req.user._id, $or: [{ syncStartedAt: null }, { syncStartedAt: { $lt: new Date(Date.now() - SYNC_LOCK_MS) } }] },
      { $set: { syncStartedAt: new Date() } }, { returnDocument: 'after' },
    ).select('+refreshToken');
    if (!claimed) {
      throw await CalendarConnection.exists({ user: req.user._id })
        ? calendarError(409, 'SYNC_IN_PROGRESS', 'Your calendar is already being synchronized')
        : calendarError(409, 'NOT_CONNECTED', 'Connect your Google Calendar first');
    }

    let remaining = [...claimed.eventIds];
    const created = [];
    try {
      const { term, sessions } = await calendarSchedule.read(req.user);
      const events = calendarEvents(sessions.map(toCalendarSession), term);
      const token = await accessToken(decryptToken(claimed.refreshToken));
      for (const eventId of claimed.eventIds) {
        await deleteEvent(token, eventId);
        remaining = remaining.filter((id) => id !== eventId);
      }
      for (const event of events) created.push(await insertEvent(token, event));
      const lastSyncedAt = new Date();
      await CalendarConnection.updateOne({ _id: claimed._id },
        { $set: { eventIds: created, academicTerm: term._id, lastSyncedAt, syncStartedAt: null } });
      return { eventsCreated: created.length, lastSyncedAt, term: term.name };
    } catch (err) {
      if (err.code === 'NOT_CONNECTED') {
        // Access was revoked in the Google account: forget the connection so the student can connect again
        await CalendarConnection.deleteOne({ _id: claimed._id });
      } else {
        // Remember every event that may still be in the calendar, so the next sync removes it
        await CalendarConnection.updateOne({ _id: claimed._id }, { $set: { eventIds: [...remaining, ...created], syncStartedAt: null } });
      }
      throw err;
    }
  });
}

// #116 - Disconnect: Google access is revoked and the token forgotten. Events already created stay in the calendar.
export function disconnectCalendar(req, res) {
  return respond(res, async () => {
    const connection = await CalendarConnection.findOneAndDelete({ user: req.user._id }).select('+refreshToken');
    if (connection) {
      try {
        await revokeToken(decryptToken(connection.refreshToken));
      } catch {
        // The token is already forgotten here; Google also drops unused grants
      }
    }
    return calendarStatus(req.user, null);
  });
}
