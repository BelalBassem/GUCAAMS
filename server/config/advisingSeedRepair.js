import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { calculateStudentStanding, expectedTermName, recommendedSemester, dependencyBlocks, idOf } from './studentStanding.js';
import { MAKEUP_GRADES, PASSING_GRADES } from './studentGpa.js';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const stableId = (key) => new mongoose.Types.ObjectId(hash(`advising-seed:${key}`).slice(0, 24));
const keyOf = (row) => [row.student, row.course, row.term].map(idOf).join(':');
const hours = (course) => course.lectureHours + course.tutorialHours + course.labHours;
const isPass = (row) => row.status === 'completed' && PASSING_GRADES.includes(row.grade);
const fail = (message) => { throw new Error(message); };

export function recordFingerprint(row) {
  return hash(JSON.stringify({ student: idOf(row.student), course: idOf(row.course), term: idOf(row.term),
    originTerm: row.originTerm ? idOf(row.originTerm) : null, status: row.status, grade: row.grade ?? null,
    courseworkGrade: row.courseworkGrade ?? null,
    assessments: (row.assessmentHistory ?? []).map((item) => [item.attemptNumber, idOf(item.term), item.grade, new Date(item.recordedAt).toISOString()]),
    corrections: row.gradeCorrections ?? [],
  }));
}

// The v1 plan is reconstructed solely to verify old seed contents. The repair
// does not trust a deterministic ID without checking its original contents.
export function buildAdvisingRepairPlan(source, legacy, { asOf = new Date(), seedTermValues } = {}) {
  const plan = { ...legacy, plannedRecords: [], newRecords: [], recordUpdates: [], recordDeletes: [], standings: [], conflicts: [] };
  const terms = [...legacy.terms];
  const winter = terms.find((term) => term.name === 'Winter 2026' && term.isActive);
  if (!winter || new Date(winter.termStart) > asOf || new Date(winter.termEnd) < asOf) fail('Repair requires the active Winter 2026 term to contain the preview date');
  plan.newApprovals = legacy.newApprovals.map((row) => ({ ...row, approvedAt: winter.advisingStart }));
  const termByName = new Map(terms.map((term) => [term.name, term]));
  const termById = new Map(terms.map((term) => [idOf(term), term]));
  const ensure = (name) => {
    let term = termByName.get(name);
    if (!term) {
      term = { _id: stableId(name), ...seedTermValues(name, winter) };
      terms.push(term); plan.newTerms.push(term); termByName.set(name, term); termById.set(idOf(term), term);
    }
    if (term.isArchived) fail(`Required term is archived: ${name}`);
    return term;
  };
  const legacyByKey = new Map(legacy.plannedRecords.map((row) => [keyOf(row), row]));
  const existingByKey = new Map(source.records.map((row) => [keyOf(row), row]));
  const managed = new Set();
  for (const row of source.records.filter((record) => legacy.students.some((student) => idOf(student) === idOf(record.student)))) {
    const original = legacyByKey.get(keyOf(row));
    const knownId = idOf(row) === idOf(stableId(keyOf(row))) || idOf(row) === idOf(stableId(`${idOf(row.student)}:advanced`));
    if (row.seedProvenance?.source === 'advising-records') {
      if (row.seedProvenance.version === 2 && row.seedProvenance.fingerprint === recordFingerprint(row)) managed.add(idOf(row));
      else plan.conflicts.push({ recordId: idOf(row), message: 'Seed record has been modified since its last seed; preserve administrator changes.' });
    } else if (knownId && original && !row.gradeCorrections?.length && recordFingerprint(row) === recordFingerprint(original)) managed.add(idOf(row));
    else if (knownId) plan.conflicts.push({ recordId: idOf(row), message: 'Legacy seed contents differ from the expected original; ownership cannot be verified.' });
  }
  const currentSemester = (course, student) => recommendedSemester(course, student.major);
  for (const student of legacy.students) {
    const existing = source.records.filter((row) => idOf(row.student) === idOf(student));
    const catalogue = source.courses.filter((course) => !course.isArchived && ['CORE', 'HUMA'].includes(String(course.courseType).toUpperCase())
      && currentSemester(course, student) > 0 && currentSemester(course, student) <= Math.min(10, student.currentSemester))
      .sort((a, b) => currentSemester(a, student) - currentSemester(b, student) || a.code.localeCompare(b.code));
    const previous = legacy.standings.find((row) => idOf(row.student) === idOf(student));
    const profiles = [...new Set(existing.filter((row) => managed.has(idOf(row))).map((row) => row.seedProvenance?.profile).filter(Boolean))];
    if (profiles.length > 1) fail(`Seed profiles disagree: ${student.studentId}`);
    const profile = profiles[0] ?? (student.studentId === '49-5939' ? 'EXTENDED_STUDY'
      : student.studentId === '58-1916' ? 'MISSED_FIRST_TERM' : previous.scenario);
    const rows = [];
    const roots = new Set(); const missing = new Set();
    const legacyRows = legacy.plannedRecords.filter((row) => idOf(row.student) === idOf(student));
    const origin = (course) => ensure(expectedTermName(student, currentSemester(course, student)));
    const mature = catalogue.filter((course) => terms.some((term) => term.makeupAttemptNumber === 2
      && term.makeupForTerms?.some((id) => idOf(id) === idOf(origin(course))) && new Date(term.termEnd) < asOf));
    const byCode = (code) => catalogue.find((course) => course.code === code);
    let missedSemester = null;
    if (profile === 'EXTENDED_STUDY') {
      const selected = ['AS102', 'CHEMP102', 'CHEMT102', 'DE202'].map(byCode);
      if (selected.some((course) => !course)) fail(`Extended-study sample courses are missing: ${student.studentId}`);
      selected.forEach((course) => roots.add(idOf(course)));
    } else if (profile === 'MISSED_FIRST_TERM' || profile === 'MISSED_SEMESTER') {
      missedSemester = profile === 'MISSED_FIRST_TERM' ? 1 : [...new Set(mature.map((course) => currentSemester(course, student)))].find((semester) =>
        catalogue.filter((course) => currentSemester(course, student) === semester).every((course) => !legacyRows.some((row) => idOf(row.course) === idOf(course)))) ?? 1;
      const missed = catalogue.filter((course) => currentSemester(course, student) === missedSemester);
      const selected = profile === 'MISSED_FIRST_TERM' ? ['AS102', 'CHEMP102', 'MATH103'].map(byCode).filter(Boolean)
        : [...missed].sort((a, b) => Number(Boolean(b.prerequisites?.length)) - Number(Boolean(a.prerequisites?.length)) || a.code.localeCompare(b.code)).slice(0, 3);
      selected.forEach((course) => { roots.add(idOf(course)); missing.add(idOf(course)); });
    } else if (profile === 'FAILED_COURSES' || profile === 'MIXED_BACKLOG' || profile === 'PREREQUISITE_BLOCKED' || profile === 'PROBATION_WITH_APPROVAL') {
      legacyRows.filter((row) => row.status === 'completed' && !isPass(row)).forEach((row) => roots.add(idOf(row.course)));
      if (profile === 'MIXED_BACKLOG') {
        mature.filter((course) => !legacyRows.some((row) => idOf(row.course) === idOf(course))).slice(0, 2)
          .forEach((course) => { roots.add(idOf(course)); missing.add(idOf(course)); });
      }
      if (!roots.size && !profile.startsWith('PROBATION')) mature.slice(0, profile === 'PREREQUISITE_BLOCKED' ? 1 : 3).forEach((course) => roots.add(idOf(course)));
    }
    const approvals = [...source.approvals.filter((row) => idOf(row.student) === idOf(student)),
      ...plan.newApprovals.filter((row) => idOf(row.student) === idOf(student))];
    function rowFor(course, term, grade, originTerm = origin(course)) {
      const completed = new Date(term.termEnd) < asOf;
      const key = [student, course, term].map(idOf).join(':');
      return { _id: existingByKey.get(key)?._id ?? stableId(key), student: student._id, course: course._id, term: term._id,
        ...(idOf(originTerm) !== idOf(term) ? { originTerm: originTerm._id } : {}), status: completed ? 'completed' : 'in-progress',
        ...(completed ? { grade, courseworkGrade: PASSING_GRADES.includes(grade) ? grade : 'D',
          assessmentHistory: [{ attemptNumber: 0, term: term._id, grade, recordedAt: term.termEnd }] } : {}) };
    }
    function finalGrade(course) {
      const old = legacyRows.find((row) => idOf(row.course) === idOf(course));
      if (roots.has(idOf(course))) {
        if (profile === 'EXTENDED_STUDY') return course.code === 'AS102' ? 'FC' : course.code === 'CHEMP102' ? 'ABS' : 'F';
        return old?.assessmentHistory?.[0]?.grade ?? 'F';
      }
      if (profile.startsWith('PROBATION')) {
        const smallest = catalogue.filter((row) => currentSemester(row, student) === currentSemester(course, student) && !roots.has(idOf(row)))
          .sort((a, b) => hours(a) - hours(b) || a.code.localeCompare(b.code));
        const allowance = smallest.reduce((sum, row) => sum + hours(row) * 0.3, 0);
        const firstDiscount = hours(smallest[0]) * 0.3;
        return idOf(smallest[0]) === idOf(course) && firstDiscount < allowance ? 'D+'
          : idOf(smallest[1]) === idOf(course) && firstDiscount + hours(smallest[1]) * 0.7 < allowance ? 'C-' : 'D';
      }
      if (profile === 'SPRING_INTAKE' && old?.grade && isPass(old)) return old.grade;
      return ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C'][parseInt(hash(`${student.studentId}:${course.code}`).slice(0, 8), 16) % 8];
    }
    for (const course of catalogue) {
      if (missing.has(idOf(course))) continue;
      let term = origin(course);
      if (missedSemester === currentSemester(course, student)) term = ensure(`${term.name.split(' ')[0]} ${Number(term.name.split(' ').at(-1)) + 1}`);
      if (new Date(term.termStart) > asOf) continue;
      const row = rowFor(course, term, finalGrade(course));
      if (profile === 'SPRING_INTAKE') {
        const old = legacyRows.find((record) => keyOf(record) === keyOf(row));
        if (old) Object.assign(row, old);
      }
      if (row.status === 'completed' && MAKEUP_GRADES.includes(row.grade)) {
        for (const attemptNumber of [1, 2]) {
          const makeup = terms.find((term) => term.makeupAttemptNumber === attemptNumber && term.makeupForTerms?.some((id) => idOf(id) === idOf(row.term)));
          if (makeup && new Date(makeup.termEnd) < asOf) {
            row.grade = attemptNumber === 2 ? 'FF' : row.grade;
            row.assessmentHistory.push({ attemptNumber, term: makeup._id, grade: row.grade, recordedAt: makeup.termEnd });
          }
        }
      }
      rows.push(row);
    }
    if (profile === 'EXTENDED_STUDY') {
      const repeat = byCode('CHEMP102'); const term = ensure('Summer Round 2 2025');
      if (term.makeupAttemptNumber) fail('Summer Round 2 2025 must be a regular repetition term');
      rows.push(rowFor(repeat, term, 'C+'));
    }
    // Move delayed follow-on courses to the next valid same-season enrollment.
    // Drop blocked registrations when no eligible historical/current term exists.
    for (let cycle = 0; cycle < 40; cycle++) {
      let changed = false;
      for (const row of [...rows]) {
        const course = catalogue.find((course) => idOf(course) === idOf(row.course));
        let term = termById.get(idOf(row.term));
        if (!dependencyBlocks(course, term, rows, approvals, termById).length) continue;
        const season = term.name.startsWith('Winter') ? 'Winter' : 'Spring';
        const candidates = terms.filter((candidate) => candidate.name.startsWith(`${season} `) && !candidate.makeupAttemptNumber
          && new Date(candidate.termStart) > new Date(term.termStart) && new Date(candidate.termStart) <= asOf)
          .sort((a, b) => new Date(a.termStart) - new Date(b.termStart));
        term = candidates.find((candidate) => !dependencyBlocks(course, candidate, rows, approvals, termById).length);
        const index = rows.indexOf(row);
        if (term) rows[index] = rowFor(course, term, finalGrade(course)); else rows.splice(index, 1);
        changed = true;
      }
      if (!changed) break;
      if (cycle === 39) fail(`Cannot resolve history dependencies: ${student.studentId}`);
    }
    if (profile === 'ADVANCED_COURSES') {
      const advanced = legacyRows.find((row) => currentSemester(source.courses.find((course) => idOf(course) === idOf(row.course)), student) > student.currentSemester);
      if (!advanced) fail(`No supported advanced-course registration: ${student.studentId}`);
      rows.push({ ...advanced });
    }
    // Current backlog registrations keep the original expected/enrollment origin.
    for (const course of catalogue) {
      if (rows.some((row) => idOf(row.course) === idOf(course) && (isPass(row) || idOf(row.term) === idOf(winter)))) continue;
      if (new Date(origin(course).termStart) > asOf || dependencyBlocks(course, winter, rows, approvals, termById).length) continue;
      rows.push(rowFor(course, winter, undefined));
    }
    const success = rows.find((row) => isPass(row) && !row.assessmentHistory.some((item) => item.attemptNumber > 0)
      && terms.some((term) => term.makeupAttemptNumber === 1 && term.makeupForTerms?.some((id) => idOf(id) === idOf(row.term)) && new Date(term.termEnd) < asOf
        && !rows.some((other) => source.courses.find((course) => idOf(course) === idOf(other.course))?.prerequisites?.some((id) => idOf(id) === idOf(row.course))
          && new Date(termById.get(idOf(other.term)).termStart) <= new Date(term.termEnd))));
    if (success && !rows.some((row) => row.assessmentHistory?.some((item) => item.attemptNumber === 1 && PASSING_GRADES.includes(item.grade)))) {
      const makeup = terms.find((term) => term.makeupAttemptNumber === 1 && term.makeupForTerms?.some((id) => idOf(id) === idOf(success.term)));
      success.assessmentHistory[0].grade = 'F';
      success.assessmentHistory.push({ attemptNumber: 1, term: makeup._id, grade: success.grade, recordedAt: makeup.termEnd });
    }
    const standing = calculateStudentStanding({ student, majors: source.majors, courses: source.courses, terms, records: rows, approvals, asOf });
    if (standing.standingConfigurationIssues.length || !standing.advisingReasons.length) fail(`Invalid repaired standing: ${student.studentId}: ${standing.standingConfigurationIssues.join('; ')}`);
    if (profile.startsWith('PROBATION') && !standing.advisingReasons.includes('PROBATION')) fail(`Probation history is below 3.7: ${student.studentId}`);
    for (const row of rows) {
      const course = source.courses.find((course) => idOf(course) === idOf(row.course)); const term = termById.get(idOf(row.term));
      if (dependencyBlocks(course, term, rows, approvals, termById).length) fail(`Invalid prerequisite history: ${student.studentId}/${course.code}`);
      if (row.status === 'completed' && new Date(term.termEnd) >= asOf) fail('Completed future assessment in repair');
      const assessments = row.assessmentHistory ?? [];
      if (assessments.length && (assessments[0].attemptNumber !== 0 || idOf(assessments[0].term) !== idOf(row.term)
        || assessments.at(-1).grade !== row.grade)) fail(`Invalid effective assessment: ${student.studentId}/${course.code}`);
      for (let index = 0; index < assessments.length; index++) {
        const assessment = assessments[index]; const assessmentTerm = termById.get(idOf(assessment.term));
        if (!assessmentTerm || ![0, 1, 2].includes(assessment.attemptNumber) || ![...PASSING_GRADES, 'F', 'FF', 'FA', 'FX', 'FC', 'ABS'].includes(assessment.grade)
          || new Date(assessmentTerm.termEnd) > asOf || new Date(assessment.recordedAt) > asOf) fail(`Invalid assessment date/grade: ${student.studentId}/${course.code}`);
        if (index) {
          const previous = assessments[index - 1]; const previousTerm = termById.get(idOf(previous.term));
          if (assessment.attemptNumber <= previous.attemptNumber || !MAKEUP_GRADES.includes(previous.grade)
            || assessmentTerm.makeupAttemptNumber !== assessment.attemptNumber
            || !assessmentTerm.makeupForTerms?.some((id) => idOf(id) === idOf(row.term))
            || new Date(previousTerm.termEnd) >= new Date(assessmentTerm.termStart)) fail(`Invalid makeup sequence: ${student.studentId}/${course.code}`);
        }
      }
      row.seedProvenance = { source: 'advising-records', version: 2, profile, fingerprint: recordFingerprint(row) };
    }
    if (new Set(rows.map(keyOf)).size !== rows.length) fail(`Duplicate enrollment in repair: ${student.studentId}`);
    plan.plannedRecords.push(...rows); plan.standings.push({ student, scenario: profile, standing });
  }
  const wanted = new Map(plan.plannedRecords.map((row) => [keyOf(row), row]));
  for (const row of plan.plannedRecords) {
    const existing = existingByKey.get(keyOf(row));
    if (!existing) plan.newRecords.push(row);
    else if (!managed.has(idOf(existing))) {
      if (recordFingerprint(existing) !== recordFingerprint(row)) plan.conflicts.push({ recordId: idOf(existing), message: 'Repair would change a protected academic record.' });
    } else if (recordFingerprint(existing) !== recordFingerprint(row) || JSON.stringify(existing.seedProvenance) !== JSON.stringify(row.seedProvenance)) {
      plan.recordUpdates.push({ before: existing, after: row });
    }
  }
  for (const row of source.records.filter((row) => legacy.students.some((student) => idOf(student) === idOf(row.student)))) {
    if (wanted.has(keyOf(row))) continue;
    if (managed.has(idOf(row))) plan.recordDeletes.push(row);
    else plan.conflicts.push({ recordId: idOf(row), message: 'Repair would remove a protected enrollment; no changes allowed.' });
  }
  plan.terms = terms;
  return plan;
}
