# Calendar sync — #116

Backend by Menna, 13 November 2026. Frontend: Omar (`calendarService.js`, the `/schedule` card and `/calendar/callback`). The backend follows the contract already proposed in `client/src/services/calendarService.js`, so that file only needs its mock branches removed.

## How it works

1. The student opens My Schedule. The card reads `GET /api/calendar/status`.
2. **Connect Google Calendar** calls `GET /api/calendar/google/auth-url` and sends the browser to the returned `url`. The student signs in on Google's own page, so the platform never sees or stores the calendar password.
3. Google returns the browser to `<frontend>/calendar/callback?code=...&state=...`. That page posts `{ code, state }` to `POST /api/calendar/google/callback`, then calls `POST /api/calendar/sync`.
4. The sync creates one recurring Google Calendar event per meeting of the student's **processed** schedule, for the term's teaching period, in the Africa/Cairo timezone. **Sync again** replaces the previous events instead of duplicating them.
5. **Disconnect** (`DELETE /api/calendar`) revokes Google access and deletes the stored token. Events already created stay in the calendar.

"Processed schedule" means the same schedule the student can download (#49, #81):
- for a normal student, their assigned schedule;
- for an advising student, their schedule once it is **Processed**.

## API

All endpoints are under `/api/calendar`, with `Authorization: Bearer <token>`, for `normal_student` and `advising_student` only (others get 403). Errors are `{ error, code }`.

| Method and path | Request | Response | Error codes |
| --- | --- | --- | --- |
| GET `/status` | - | calendarStatus | - |
| GET `/google/auth-url` | - | `{ url }` | 409 `SCHEDULE_NOT_PROCESSED`, 503 `CALENDAR_NOT_CONFIGURED` |
| POST `/google/callback` | `{ code, state }` | calendarStatus (connected) | 400 `INVALID_STATE` (expired, forged or another student's link), `ACCESS_DENIED` (no code, or calendar permission unticked), `INVALID_CODE` |
| POST `/sync` | - | `{ eventsCreated, lastSyncedAt, term }` | 409 `NOT_CONNECTED` (never connected, or access revoked in Google; the connection is then removed), `SCHEDULE_NOT_PROCESSED`, `SYNC_IN_PROGRESS`; 502 `CALENDAR_UNAVAILABLE` |
| DELETE `/` | - | calendarStatus (disconnected) | - |

calendarStatus:
```json
{ "provider": "GOOGLE", "connected": true, "accountEmail": "student@gmail.com", "lastSyncedAt": "2026-11-13T10:00:00.000Z",
  "eventsCreated": 18, "available": true, "unavailableReason": null }
```
`available` is false, with a reason, until the schedule is processed or while the server has no Google settings.

## Events

- **Title:** `CSEN102 Introduction to Computer Science (Lecture)`.
- **Location:** the room.
- **Description:** the course code and name, slot type, time and slot number, room, instructor (when announced), group/tutorial, odd/even weeks, and the term.
- **Timing:** the start and end are the slot's Cairo times (`timeZone: Africa/Cairo`), on the meeting's first date in the teaching period.
- **Recurrence:**
  - Every-week meetings use `RRULE:FREQ=WEEKLY`. Odd-week and even-week meetings use `INTERVAL=2`.
  - Both use `UNTIL` = the last teaching day.
  - Week 1 is the Saturday–Thursday week containing `teachingStart`. Odd-week meetings start in week 1 and even-week meetings in week 2.

## Server setup (`server/.env`, never committed)

```
GOOGLE_CLIENT_ID=<OAuth client ID>
GOOGLE_CLIENT_SECRET=<OAuth client secret>
GOOGLE_REDIRECT_URI=http://localhost:5173/calendar/callback
CALENDAR_TOKEN_KEY=<64 hex characters: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
```

- `GOOGLE_REDIRECT_URI` must exactly match an authorized redirect URI of the Google OAuth client, and it must point to the frontend's `/calendar/callback` page.
- `CALENDAR_TOKEN_KEY` encrypts the stored refresh tokens (AES-256-GCM). If it changes, students have to connect again.
- While the Google project is in **Testing** mode, only the Google accounts listed as test users can connect, and their connections expire after 7 days.

## Storage

The collection is `CalendarConnections`, with one document per student. It holds:
- the provider and Google account email;
- the **encrypted** refresh token;
- the IDs of the events created by the last sync;
- the term and the last sync time.

It never stores a password or an access token.

## Tests

`node --import ./test/noDatabase.js --test test/calendarSync.test.js` covers:
- event dates and recurrences;
- encryption;
- the OAuth state checks;
- the refused scope;
- replacing events on sync;
- recovery from a failed sync;
- revoked access;
- disconnecting.

It runs with the database disabled and with Google mocked.
