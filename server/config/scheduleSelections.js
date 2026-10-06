import CourseOffering from '../models/courseOfferingModel.js';

const conflict = (message) => { throw Object.assign(new Error(message), { status: 409 }); };

export function selectionMap(courses) {
  const selected = new Map();
  const offerings = new Set();
  for (const course of courses) {
    const offeringId = String(course.offeringId);
    if (offerings.has(offeringId)) conflict('A schedule selects the same offering more than once');
    offerings.add(offeringId);
    for (const groupId of course.groupIds) {
      const key = `${offeringId}:${groupId}`;
      if (selected.has(key)) conflict('A schedule selects the same group more than once');
      selected.set(key, { offeringId, groupId: String(groupId) });
    }
  }
  return selected;
}

export function sameSelections(first, second) {
  const before = selectionMap(first); const after = selectionMap(second);
  return before.size === after.size && [...before.keys()].every((key) => after.has(key));
}

// The caller owns the term transaction. Aggregate the entire cohort before
// checking capacity, so students keeping a seat do not reserve it twice.
export async function applySelectionCapacityChanges(changes, termId, session) {
  const deltas = new Map();
  const add = (key, entry, amount) => {
    const current = deltas.get(key) ?? { ...entry, delta: 0 };
    current.delta += amount; deltas.set(key, current);
  };
  for (const { before, after } of changes) {
    const previous = selectionMap(before); const next = selectionMap(after);
    for (const [key, entry] of previous) if (!next.has(key)) add(key, entry, -1);
    for (const [key, entry] of next) if (!previous.has(key)) add(key, entry, 1);
  }
  const changed = [...deltas.values()].filter((entry) => entry.delta !== 0);
  if (!changed.length) return;
  const offerings = await CourseOffering.find({ _id: { $in: [...new Set(changed.map((entry) => entry.offeringId))] } }).session(session);
  const byId = new Map(offerings.map((offering) => [String(offering._id), offering]));
  const checked = changed.map((entry) => {
    const offering = byId.get(entry.offeringId);
    if (!offering || String(offering.term) !== String(termId)) conflict('An assigned offering is missing or belongs to another term');
    const group = offering.groups.id(entry.groupId);
    if (!group || !Number.isSafeInteger(group.assignedStudentCount) || group.assignedStudentCount < 0 ||
        !Number.isSafeInteger(group.maximumCapacity) || group.maximumCapacity < 1) conflict('Existing group capacity counts are inconsistent');
    const nextCount = group.assignedStudentCount + entry.delta;
    if (nextCount < 0) conflict('Existing group capacity counts are inconsistent');
    if (nextCount > group.maximumCapacity) conflict('A selected group has insufficient remaining capacity for the affected students');
    return { ...entry, offering, group };
  });
  // Guarded count-only writes preserve group/meeting IDs and unrelated fields.
  for (const { offering, group, delta } of checked) {
    const result = await CourseOffering.updateOne({ _id: offering._id, term: termId,
      groups: { $elemMatch: { _id: group._id, assignedStudentCount: group.assignedStudentCount, maximumCapacity: group.maximumCapacity } } },
    { $inc: { 'groups.$.assignedStudentCount': delta, __v: 1 } }, { session });
    if (result.matchedCount !== 1) conflict('Group capacity changed; reload and try again');
  }
}
