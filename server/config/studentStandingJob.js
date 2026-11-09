import { runStudentStandingBackfill } from '../seeds/backfillStudentStanding.js';

export function startStudentStandingJob({ enabled = process.env.STANDING_RECALC_ENABLED === 'true',
  run = runStudentStandingBackfill, now = () => new Date(), schedule = setTimeout } = {}) {
  if (!enabled) return () => {};
  let stopped = false; let timer;
  const next = () => {
    const current = now();
    const midnight = new Date(current); midnight.setUTCHours(24, 0, 0, 0);
    timer = schedule(async () => {
      try { await run({ apply: true, asOf: now() }); }
      catch { console.error('Daily standing check failed. Run npm run backfill:advising to inspect calendar/record configuration.'); }
      finally { if (!stopped) next(); }
    }, midnight.getTime() - current.getTime());
    timer.unref?.();
  };
  next();
  return () => { stopped = true; clearTimeout(timer); };
}
