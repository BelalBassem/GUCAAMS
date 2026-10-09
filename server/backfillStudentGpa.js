import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStudentStandingBackfill, standingCommand, reportStandingError } from './backfillStudentStanding.js';

// Compatibility command: GPA and advising reasons now share one calculation.
export const runStudentGpaBackfill = runStudentStandingBackfill;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) standingCommand().catch(reportStandingError);
