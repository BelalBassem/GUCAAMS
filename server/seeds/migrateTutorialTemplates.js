import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';
import { DAY_FIELDS, PATTERN_FIELDS, emptyDays, idOf } from '../config/generatedTimetable.js';

export const TUTORIAL_INDEX = Object.freeze({ academicTerm: 1, major: 1, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 });
const LEGACY_INDEX = { ...TUTORIAL_INDEX, componentType: 1 };
const sameIndex = (first, second) => JSON.stringify(first) === JSON.stringify(second);

// Preflight every subgroup before any template writes. Preserve its existing
// positions and one stable ID; never resolve overlapping meetings by overwriting.
export function consolidateTutorialTemplates(documents) {
  const groups = new Map();
  for (const document of documents) {
    if (!document._id || !document.academicTerm || !document.major
        || !['semesterNumber', 'groupNumber', 'tutorialNumber', 'plannedStudentCount'].every((field) => Number.isInteger(document[field]) && document[field] > 0)) {
      throw new Error('Cannot migrate a tutorial template with incomplete cohort metadata');
    }
    const key = JSON.stringify([idOf(document.academicTerm), idOf(document.major), document.semesterNumber, document.groupNumber, document.tutorialNumber]);
    groups.set(key, [...(groups.get(key) ?? []), document]);
  }
  return [...groups.values()].map((group) => {
    const priority = (document) => document.componentType == null ? 0 : document.componentType === 'TUTORIAL' ? 1 : 2;
    group.sort((a, b) => priority(a) - priority(b) || idOf(a).localeCompare(idOf(b)));
    const keeper = group[0];
    const days = emptyDays();
    const offeringIds = new Map();
    for (const document of group) {
      if (document.plannedStudentCount !== keeper.plannedStudentCount) throw new Error('Cannot merge subgroup templates with different planned student counts');
      if (document.componentType != null && !['TUTORIAL', 'LAB'].includes(document.componentType)) throw new Error('Unknown legacy tutorial component type');
      for (const offeringId of document.offeringIds ?? []) offeringIds.set(idOf(offeringId), offeringId);
      for (const day of DAY_FIELDS) {
        if (!Array.isArray(document[day]) || document[day].length !== 5) throw new Error(`${day} must contain exactly five slots before migration`);
        for (const [index, cell] of document[day].entries()) for (const field of Object.keys(PATTERN_FIELDS)) {
          if (!cell || !Object.hasOwn(cell, field)) throw new Error('Cannot migrate an incomplete timetable cell');
          const meeting = cell[field];
          if (!meeting) continue;
          if (!['TUTORIAL', 'LAB'].includes(meeting.componentType)
              || (document.componentType != null && meeting.componentType !== document.componentType)) throw new Error('Cannot migrate a meeting with an incompatible component type');
          const target = days[day][index];
          if (target[field] || (field === 'everyWeek' ? target.oddWeeks || target.evenWeeks : target.everyWeek)) {
            throw new Error(`Overlapping subgroup meetings on ${day}, slot ${index + 1}; no templates were migrated`);
          }
          target[field] = meeting;
          offeringIds.set(idOf(meeting.courseOffering), meeting.courseOffering);
        }
      }
    }
    const document = { ...keeper, ...days, offeringIds: [...offeringIds.values()] };
    if (group.some((entry) => entry.publicationStatus === 'published')) document.publicationStatus = 'published';
    delete document.componentType;
    const changed = group.length > 1 || Object.hasOwn(keeper, 'componentType');
    if (changed) {
      document.__v = Math.max(...group.map((entry) => entry.__v ?? 0)) + 1;
      const created = group.map((entry) => entry.createdAt).filter(Boolean);
      const updated = group.map((entry) => entry.updatedAt).filter(Boolean);
      if (created.length) document.createdAt = created.reduce((a, b) => new Date(a) < new Date(b) ? a : b);
      if (updated.length) document.updatedAt = updated.reduce((a, b) => new Date(a) > new Date(b) ? a : b);
    }
    return { document, removeIds: group.slice(1).map((entry) => entry._id), changed };
  });
}

export async function migrateTutorialTemplates({ collection = Tutorial.collection, transaction = withCurriculumTransaction } = {}) {
  const result = await transaction(async (session) => {
    const originals = await collection.find({}, { session }).toArray();
    const plans = consolidateTutorialTemplates(originals);
    let deletedComponentTemplates = 0;
    let updatedTemplates = 0;
    for (const plan of plans) {
      if (plan.removeIds.length) {
        const removed = await collection.deleteMany({ _id: { $in: plan.removeIds } }, { session });
        if (removed.deletedCount !== plan.removeIds.length) throw new Error('Tutorial templates changed during migration');
        deletedComponentTemplates += removed.deletedCount;
      }
      if (plan.changed) {
        const updated = await collection.replaceOne({ _id: plan.document._id }, plan.document, { session });
        if (updated.matchedCount !== 1) throw new Error('Tutorial templates changed during migration');
        updatedTemplates += 1;
      }
    }
    return { scannedTemplates: originals.length, subgroupTemplates: plans.length, updatedTemplates, deletedComponentTemplates };
  });
  // MongoDB index operations cannot be included in the data transaction. Build
  // the stricter index before removing the legacy one; reruns are safe.
  await collection.createIndex(TUTORIAL_INDEX, { unique: true });
  for (const index of await collection.indexes()) {
    if (index.unique && sameIndex(index.key, LEGACY_INDEX)) await collection.dropIndex(index.name);
  }
  return result;
}

async function main() {
  dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
  if (!process.env.MONGO_URL) throw new Error('MONGO_URL is required in server/.env');
  try {
    // Run with the API stopped. Do not build the new unique index until the old
    // split documents have been consolidated, and do not auto-create schemas.
    await mongoose.connect(process.env.MONGO_URL, { autoIndex: false, autoCreate: false });
    console.log(`Database: ${mongoose.connection.name}`);
    console.log(await migrateTutorialTemplates());
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`Tutorial migration failed: ${error.message}`); process.exitCode = 1; });
}
