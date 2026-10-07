import express from 'express';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';
import { assertScheduledCourseChangeAllowed } from '../config/generatedScheduleReferences.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const REQUIRED_COLUMNS = [
  'Semester',
  'Major',
  'Name',
  'Code',
  'LectureHours',
  'TutorialHours',
  'LabHours',
  'Type',
];
const OPTIONAL_COLUMNS = ['Prerequisite1', 'Prerequisite2', 'Prerequisite3'];
const COURSE_TYPES = new Set(['CORE', 'ELECTIVE', 'HUMA']);

const csvError = (row, message) => ({ row, message });
const normalizeHeader = (value) => value.replace(/^\uFEFF/, '').trim().toLowerCase();
const normalizeMajorName = (value) => value.toLowerCase().replace(/\s+/gu, '');
const normalizeCode = (value) => value.trim().toUpperCase();
const isWholeNumber = (value) => /^\d+$/.test(value);

function consumeNewline(text, index) {
  return text[index] === '\r' && text[index + 1] === '\n' ? index + 2 : index + 1;
}

function parseCsvRows(text) {
  const rows = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let afterQuote = false;
  let line = 1;
  let rowLine = 1;

  const finishCell = () => {
    cells.push(cell);
    cell = '';
    afterQuote = false;
  };
  const finishRow = () => {
    finishCell();
    if (cells.some((value) => value.trim() !== '')) rows.push({ row: rowLine, cells });
    cells = [];
    rowLine = line;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
        afterQuote = true;
      } else if (character === '\r' || character === '\n') {
        const nextIndex = consumeNewline(text, index);
        cell += '\n';
        if (nextIndex === index + 2) index += 1;
        line += 1;
      } else {
        cell += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ',') {
        finishCell();
      } else if (character === '\r' || character === '\n') {
        finishRow();
        if (character === '\r' && text[index + 1] === '\n') index += 1;
        line += 1;
        rowLine = line;
      } else if (character === ' ' || character === '\t') {
        // Whitespace between a closing quote and the next delimiter is ignored.
      } else {
        return {
          rows,
          rowErrors: [csvError(rowLine, 'Unexpected character after a quoted CSV value.')],
        };
      }
      continue;
    }

    if (character === '"') {
      if (cell.trim() !== '') {
        return { rows, rowErrors: [csvError(rowLine, 'Unexpected quote in an unquoted CSV value.')] };
      }
      cell = '';
      quoted = true;
    } else if (character === ',') {
      finishCell();
    } else if (character === '\r' || character === '\n') {
      finishRow();
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
      rowLine = line;
    } else {
      cell += character;
    }
  }

  if (quoted) return { rows, rowErrors: [csvError(rowLine, 'A quoted CSV value is not closed.')] };
  if (cell !== '' || cells.length > 0 || afterQuote) finishRow();
  return { rows, rowErrors: [] };
}

export function parseNormalizedCourseCsv(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    return { rows: [], columns: null, rowErrors: [csvError(1, 'The CSV file is empty.')] };
  }

  const parsed = parseCsvRows(text);
  if (parsed.rowErrors.length) return { rows: [], columns: null, rowErrors: parsed.rowErrors };
  if (parsed.rows.length === 0) {
    return { rows: [], columns: null, rowErrors: [csvError(1, 'The CSV file is empty.')] };
  }

  const headerRow = parsed.rows[0];
  const headerIndexes = new Map();
  const duplicateHeaders = new Set();
  headerRow.cells.forEach((header, index) => {
    const key = normalizeHeader(header);
    if (!key) return;
    if (headerIndexes.has(key)) duplicateHeaders.add(header.trim());
    else headerIndexes.set(key, index);
  });

  const rowErrors = [];
  if (duplicateHeaders.size) {
    rowErrors.push(csvError(1, `Duplicate column${duplicateHeaders.size > 1 ? 's' : ''}: ${[...duplicateHeaders].join(', ')}.`));
  }
  const missing = REQUIRED_COLUMNS.filter((column) => !headerIndexes.has(normalizeHeader(column)));
  if (missing.length) {
    rowErrors.push(csvError(1, `Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`));
  }

  const dataRows = parsed.rows.slice(1);
  if (!dataRows.length) rowErrors.push(csvError(1, 'The CSV must contain at least one course row.'));
  for (const row of dataRows) {
    if (row.cells.length > headerRow.cells.length) {
      rowErrors.push(csvError(row.row, 'This row has more values than the header row.'));
    }
  }

  return {
    rows: dataRows,
    columns: headerIndexes,
    rowErrors,
  };
}

function fieldValue(parsed, row, column) {
  const index = parsed.columns.get(normalizeHeader(column));
  return index === undefined ? '' : (row.cells[index] ?? '').trim();
}

export function validateCourseImportRows(parsed, majorDocuments, existingCourses) {
  const rowErrors = [...parsed.rowErrors];
  if (rowErrors.length) return { rows: [], rowErrors };

  const majorsByName = new Map();
  for (const major of majorDocuments) {
    const normalizedName = normalizeMajorName(major.name ?? '');
    if (!normalizedName) continue;
    const matches = majorsByName.get(normalizedName) ?? [];
    matches.push(major);
    majorsByName.set(normalizedName, matches);
  }

  const existingCodes = new Set(existingCourses.map((course) => normalizeCode(course.code ?? '')));
  const fileCodes = new Set();
  const validatedRows = [];

  for (const sourceRow of parsed.rows) {
    const errors = [];
    const code = normalizeCode(fieldValue(parsed, sourceRow, 'Code'));
    const name = fieldValue(parsed, sourceRow, 'Name');
    const type = fieldValue(parsed, sourceRow, 'Type').toUpperCase();
    const hourColumns = ['LectureHours', 'TutorialHours', 'LabHours'];
    const hourValues = Object.fromEntries(hourColumns.map((column) => [column, fieldValue(parsed, sourceRow, column)]));

    if (!code) errors.push('Code is empty.');
    else if (fileCodes.has(code)) errors.push(`Code ${code} appears more than once in the file.`);
    fileCodes.add(code);

    if (!name) errors.push('Name is empty.');
    for (const [column, value] of Object.entries(hourValues)) {
      if (!isWholeNumber(value)) errors.push(`${column} must be a whole number greater than or equal to 0.`);
    }
    if (Object.values(hourValues).every((value) => isWholeNumber(value) && Number(value) === 0)) {
      errors.push('At least one course hour must be greater than 0.');
    }
    if (!COURSE_TYPES.has(type)) errors.push(`Type must be one of ${[...COURSE_TYPES].join(', ')}.`);

    const rawMajor = fieldValue(parsed, sourceRow, 'Major');
    const rawSemester = fieldValue(parsed, sourceRow, 'Semester');
    const majorNames = rawMajor ? rawMajor.split('/').map((value) => value.trim()) : [];
    const semesterValues = rawSemester ? rawSemester.split('/').map((value) => value.trim()) : [];
    const majorIds = [];
    const recommendedSemesters = [];

    if (!majorNames.length) errors.push('Major is empty.');
    if (majorNames.some((value) => !value)) errors.push('Major entries cannot be empty.');
    if (!semesterValues.length) errors.push('Semester is empty.');
    if (semesterValues.some((value) => !isWholeNumber(value) || Number(value) < 1)) {
      errors.push('Each semester must be a positive whole number.');
    }
    if (majorNames.length !== semesterValues.length) {
      errors.push(`Give one semester per major: ${majorNames.length} major(s) but ${semesterValues.length} semester(s).`);
    }

    const rowMajorIds = new Set();
    majorNames.forEach((majorName, index) => {
      if (!majorName) return;
      const matches = majorsByName.get(normalizeMajorName(majorName)) ?? [];
      if (matches.length === 0) {
        errors.push(`Major "${majorName}" was not found. Use its full name from the Major collection.`);
        return;
      }
      if (matches.length > 1) {
        errors.push(`Major "${majorName}" matches more than one record in the Major collection.`);
        return;
      }

      const majorId = String(matches[0]._id);
      if (rowMajorIds.has(majorId)) {
        errors.push(`Major "${majorName}" appears more than once in this row.`);
        return;
      }
      rowMajorIds.add(majorId);
      majorIds.push(majorId);
      if (isWholeNumber(semesterValues[index]) && Number(semesterValues[index]) > 0) {
        recommendedSemesters.push({ major: majorId, semester: Number(semesterValues[index]) });
      }
    });

    const prerequisiteCodes = [];
    for (const column of OPTIONAL_COLUMNS) {
      const prerequisite = fieldValue(parsed, sourceRow, column);
      if (prerequisite) prerequisiteCodes.push(normalizeCode(prerequisite));
    }
    const uniquePrerequisites = new Set();
    for (const prerequisite of prerequisiteCodes) {
      if (prerequisite === code) errors.push('A course cannot be its own prerequisite.');
      if (uniquePrerequisites.has(prerequisite)) errors.push(`Prerequisite ${prerequisite} appears more than once in this row.`);
      uniquePrerequisites.add(prerequisite);
      if (!existingCodes.has(prerequisite) && !fileCodes.has(prerequisite) &&
        !parsed.rows.some((candidate) => normalizeCode(fieldValue(parsed, candidate, 'Code')) === prerequisite)) {
        errors.push(`Prerequisite ${prerequisite} is not in the catalogue or in this file.`);
      }
    }

    if (errors.length) {
      for (const message of errors) rowErrors.push(csvError(sourceRow.row, message));
    }

    validatedRows.push({
      row: sourceRow.row,
      code,
      name,
      lectureHours: Number(hourValues.LectureHours),
      tutorialHours: Number(hourValues.TutorialHours),
      labHours: Number(hourValues.LabHours),
      courseType: type,
      majors: majorIds,
      recommendedSemesters,
      prerequisiteCodes,
    });
  }

  return { rows: validatedRows, rowErrors };
}

function getMultipartBoundary(contentType = '') {
  const match = contentType.match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  return match?.[1] ?? match?.[2] ?? null;
}

export function extractCourseCsvFile(body, contentType) {
  if (!Buffer.isBuffer(body)) throw new Error('Upload a CSV as multipart/form-data in the "file" field.');
  const boundary = getMultipartBoundary(contentType);
  if (!boundary) throw new Error('The multipart boundary is missing.');

  const marker = Buffer.from(`--${boundary}`);
  const nextMarker = Buffer.from(`\r\n--${boundary}`);
  if (!body.subarray(0, marker.length).equals(marker)) throw new Error('The multipart body is malformed.');

  let cursor = marker.length;
  let file = null;
  let fileCount = 0;

  while (cursor < body.length) {
    if (body.subarray(cursor, cursor + 2).equals(Buffer.from('--'))) break;
    if (!body.subarray(cursor, cursor + 2).equals(Buffer.from('\r\n'))) {
      throw new Error('The multipart body is malformed.');
    }
    cursor += 2;

    const headersEnd = body.indexOf(Buffer.from('\r\n\r\n'), cursor);
    if (headersEnd < 0) throw new Error('The multipart part headers are malformed.');
    const headers = body.subarray(cursor, headersEnd).toString('latin1');
    const disposition = headers.match(/^content-disposition\s*:\s*form-data\s*;([^\r\n]+)$/im)?.[1] ?? '';
    const fieldName = disposition.match(/(?:^|;)\s*name="([^"]*)"/i)?.[1];
    const filename = disposition.match(/(?:^|;)\s*filename="([^"]*)"/i)?.[1];
    const valueStart = headersEnd + 4;
    const valueEnd = body.indexOf(nextMarker, valueStart);
    if (valueEnd < 0) throw new Error('The multipart body is incomplete.');
    const value = body.subarray(valueStart, valueEnd);

    if (filename !== undefined) {
      fileCount += 1;
      if (fieldName !== 'file') throw new Error('The CSV file must be uploaded in the "file" field.');
      if (fileCount > 1) throw new Error('Upload one CSV file at a time.');
      file = value;
    }

    cursor = valueEnd + 2 + marker.length;
  }

  if (!file) throw new Error('The CSV file is missing from the "file" field.');
  if (file.length > MAX_FILE_BYTES) throw new Error('The CSV file must be 2 MB or smaller.');
  if (!file.length) throw new Error('The CSV file is empty.');

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(file);
  } catch {
    throw new Error('The CSV file must use UTF-8 text encoding.');
  }
}

export async function persistCourseImportRows(rows, existingCourses, session, CourseModel = Course) {
  const coursesByCode = new Map(existingCourses.map((course) => [normalizeCode(course.code), course]));
  for (const row of rows) {
    if (!coursesByCode.has(row.code)) {
      coursesByCode.set(row.code, new CourseModel({ code: row.code }));
    }
  }

  let created = 0;
  let updated = 0;
  for (const row of rows) {
    const course = coursesByCode.get(row.code);
    if (course.isNew) created += 1;
    else updated += 1;

    course.set({
      code: row.code,
      name: row.name,
      lectureHours: row.lectureHours,
      tutorialHours: row.tutorialHours,
      labHours: row.labHours,
      courseType: row.courseType,
      majors: row.majors,
      recommendedSemesters: row.recommendedSemesters,
      prerequisites: row.prerequisiteCodes.map((code) => coursesByCode.get(code)._id),
    });
    await course.save({ session });
  }

  return { created, updated };
}

export async function importCourses(req, res, next) {
  let csvText;
  try {
    csvText = extractCourseCsvFile(req.body, req.get?.('content-type') ?? req.headers?.['content-type']);
  } catch (error) {
    return res.status(400).json({
      error: 'CSV upload failed.',
      rowErrors: [csvError(1, error.message)],
    });
  }

  const parsed = parseNormalizedCourseCsv(csvText);
  if (parsed.rowErrors.length) {
    return res.status(400).json({ error: 'CSV validation failed.', rowErrors: parsed.rowErrors });
  }

  const codesToFind = new Set();
  for (const row of parsed.rows) {
    const code = normalizeCode(fieldValue(parsed, row, 'Code'));
    if (code) codesToFind.add(code);
    for (const column of OPTIONAL_COLUMNS) {
      const prerequisite = fieldValue(parsed, row, column);
      if (prerequisite) codesToFind.add(normalizeCode(prerequisite));
    }
  }

  try {
    const result = await withCurriculumTransaction(async (session) => {
      const majorDocuments = await Major.find({}).select('_id name').session(session);
      const existingCourses = codesToFind.size
        ? await Course.find({ code: { $in: [...codesToFind] } }).session(session)
        : [];
      const plan = validateCourseImportRows(parsed, majorDocuments, existingCourses);
      if (plan.rowErrors.length) return { rowErrors: plan.rowErrors };

      const existingByCode = new Map(existingCourses.map((course) => [normalizeCode(course.code), course]));
      for (const row of plan.rows) {
        const course = existingByCode.get(row.code);
        if (!course) continue;
        try { await assertScheduledCourseChangeAllowed(course, row, session); }
        catch (error) {
          if (!error.status) throw error;
          plan.rowErrors.push(csvError(row.row, error.message));
        }
      }
      if (plan.rowErrors.length) return { rowErrors: plan.rowErrors };

      const counts = await persistCourseImportRows(plan.rows, existingCourses, session);
      return { counts };
    });

    if (result.rowErrors) {
      return res.status(400).json({ error: 'CSV validation failed.', rowErrors: result.rowErrors });
    }
    return res.json(result.counts);
  } catch (error) {
    return next(error);
  }
}
