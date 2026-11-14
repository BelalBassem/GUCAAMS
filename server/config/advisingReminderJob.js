import { runAdvisingReminders } from '../controllers/advisingReminderService.js';

// #121: checks once when the server starts, then every day at midnight UTC, whether an advising-deadline
// reminder is due. On by default; set ADVISING_REMINDERS_ENABLED=false in .env to turn it off.
export function startAdvisingReminderJob({ enabled = process.env.ADVISING_REMINDERS_ENABLED !== 'false',
  run = runAdvisingReminders, now = () => new Date(), schedule = setTimeout } = {}) {
  if (!enabled) return () => {};
  let stopped = false; let timer;
  const check = async () => {
    try { await run({ now: now() }); }
    finally { if (!stopped) next(); }
  };
  const next = () => {
    const current = now();
    const midnight = new Date(current); midnight.setUTCHours(24, 0, 0, 0);
    timer = schedule(check, midnight.getTime() - current.getTime());
    timer?.unref?.();
  };
  // The start-up check catches up after the server was off at midnight.
  timer = schedule(check, 0);
  timer?.unref?.();
  return () => { stopped = true; clearTimeout(timer); };
}
