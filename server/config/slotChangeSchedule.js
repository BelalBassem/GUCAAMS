// The only place the slot-change requests (#40-48) read an advising student's schedule.
//
// BLOCKED - dependency: the advising draft schedule is Belal's Sprint 2 work (#62, #74, #80) and
// does not exist yet. Until it is delivered, read() returns null ("no schedule"), so every request
// is refused with NOT_IN_REVIEW. When Belal's model is available, replace the body of read() with
// a read of his model, mapped to the shape below. Nothing else changes.
//
// Returned shape (null when the student has no schedule in the term):
//   { id, status,                     status as Belal stores it, e.g. 'READY_FOR_STUDENT_REVIEW'
//     courses: [{ courseId, code, name,
//                 components: { LECTURE?: group | null, TUTORIAL?: group | null, LAB?: group | null } }] }
//   group: { groupId, groupNumber, meetings: [{ day, slot, room, weekPattern }] }
//   A component the course does not have is absent; one without an assigned slot is null.

export const READY_FOR_STUDENT_REVIEW = 'READY_FOR_STUDENT_REVIEW';

// An object, so tests can replace read() with a fake schedule.
export const advisingScheduleReader = {
  // eslint-disable-next-line no-unused-vars
  async read(studentId, academicTermId, session = null) {
    return null;
  },
};
