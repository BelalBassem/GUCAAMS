import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { inflateSync } from 'node:zlib';
import mongoose from 'mongoose';
import { downloadTranscriptPdf } from '../controllers/academicRecordController.js';
import AcademicRecord from '../models/academicRecordModel.js';
import Major from '../models/majorModel.js';
import User from '../models/userModel.js';

// Run with: node --import ./test/noDatabase.js --test test/req56.test.js
const STUDENT_ID = '222222222222222222222222';
const OTHER_ID = '999999999999999999999999';
const MAJOR_ID = '333333333333333333333333';
const YEAR = '2025/2026';
const course = (code, name, lectureHours, tutorialHours, labHours) => ({ code, name, lectureHours, tutorialHours, labHours });
const RECORDS = [
  { course: course('CSEN 401', 'Computer Programming Lab', 0, 0, 4), term: { name: 'Winter 2025' }, grade: 'B+' },
  { course: course('MATH 203', 'Mathematics I', 2, 2, 0), term: { name: 'Spring 2026' }, grade: 'C' },
  // Another academic year (2024/2025); must not appear in the 2025/2026 PDF.
  { course: course('PHYS 101', 'Physics I', 2, 2, 0), term: { name: 'Winter 2024' }, grade: 'A' },
];

function setup(t) {
  // Fail immediately on any real connection, query or write.
  const forbidden = () => { throw new Error('Database access is forbidden in Req #56 tests'); };
  t.mock.method(mongoose, 'connect', forbidden);
  t.mock.method(mongoose, 'createConnection', forbidden);
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  for (const model of [AcademicRecord, User, Major]) {
    for (const method of ['create', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany', 'replaceOne',
      'findOneAndUpdate', 'findByIdAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete']) {
      if (typeof model[method] === 'function') t.mock.method(model, method, forbidden);
    }
  }

  const state = {
    records: RECORDS,
    student: { _id: STUDENT_ID, fullName: 'Test Student', studentId: '61-1234', role: 'advising_student', major: MAJOR_ID },
    major: { name: 'Computer Science and Engineering' },
    reads: 0,
    majorReads: 0,
  };
  t.mock.method(AcademicRecord, 'find', (filter) => {
    assert.equal(String(filter.student), STUDENT_ID);
    state.reads += 1;
    return {
      populate: async (paths) => {
        assert.equal(paths, 'course term assessmentHistory.term');
        return state.records;
      },
    };
  });
  t.mock.method(User, 'findById', async (id) => {
    assert.equal(String(id), STUDENT_ID);
    return state.student;
  });
  t.mock.method(Major, 'findById', (id) => ({
    select: async (fields) => {
      assert.equal(String(id), MAJOR_ID);
      assert.equal(fields, 'name');
      state.majorReads += 1;
      return state.major;
    },
  }));
  return state;
}

// Calls the controller with an in-memory response; the PDF never touches disk.
async function download({ studentId = STUDENT_ID, query = { academicYear: YEAR }, user } = {}) {
  const res = new PassThrough();
  const chunks = [];
  res.statusCode = 200;
  res.headers = {};
  res.setHeader = (name, value) => { res.headers[name.toLowerCase()] = value; };
  res.status = function status(code) { this.statusCode = code; return this; };
  res.json = function json(body) { this.body = JSON.parse(JSON.stringify(body)); this.emit('json'); return this; };
  res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  const finished = new Promise((resolve) => { res.once('json', resolve); res.once('end', resolve); });
  const caller = user ?? { _id: STUDENT_ID, role: 'advising_student' };
  await downloadTranscriptPdf({ params: { studentId }, query, user: caller }, res);
  await finished;
  return { status: res.statusCode, headers: res.headers, body: res.body, pdf: Buffer.concat(chunks) };
}

const count = (text, pattern) => text.split(pattern).length - 1;

// Text drawn on the pages, in order: { page, x, y, text }. Each compressed
// content stream with text is one page; a Tm operator positions the TJ after it.
// y is measured from the bottom of the page, so lower rows have smaller y.
function pageItems(pdf) {
  const raw = pdf.toString('latin1');
  const items = [];
  let page = 0;
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    let content;
    try { content = inflateSync(pdf.subarray(start, end)).toString('latin1'); } catch { continue; }
    if (!content.includes(' TJ')) continue;
    page += 1;
    let x = 0;
    let y = 0;
    for (const line of content.split('\n')) {
      const position = /^1 0 0 1 (\S+) (\S+) Tm$/.exec(line);
      if (position) {
        x = Number(position[1]);
        y = Number(position[2]);
        continue;
      }
      const operator = /^\[(.*)\] TJ$/.exec(line);
      if (!operator) continue;
      // Standard PDF fonts encode the em dash as byte 0x97.
      const text = [...operator[1].matchAll(/<([0-9a-f]*)>/g)]
        .map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1')).join('').replaceAll('\x97', '—');
      items.push({ page, x, y, text });
    }
  }
  return items;
}

const pageText = (pdf) => pageItems(pdf).map((item) => item.text);

// Every item on the same page and line as the given one, left to right.
const rowOf = (items, item) => items
  .filter((other) => other.page === item.page && Math.abs(other.y - item.y) < 0.01)
  .sort((a, b) => a.x - b.x);
const find = (items, text) => items.find((item) => item.text === text);
const manyRecords = (count, term = 'Winter 2025') => Array.from({ length: count }, (_, index) => ({
  course: course(`CSEN ${String(index).padStart(3, '0')}`, `Course ${index}`, 2, 2, 0), term: { name: term }, grade: 'A',
}));

function assertValidPdf(pdf) {
  const raw = pdf.toString('latin1');
  assert.ok(raw.startsWith('%PDF-'), 'starts with the PDF header');
  assert.equal(count(raw, '%PDF-'), 1, 'exactly one PDF header');
  assert.ok(raw.trimEnd().endsWith('%%EOF'), 'ends with the end-of-file marker');
  assert.equal(count(raw, '%%EOF'), 1, 'exactly one end-of-file marker');

  // startxref must point exactly at the cross-reference table, and every object
  // offset listed there must point exactly at that object.
  const startxref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(raw)?.[1]);
  assert.equal(raw.slice(startxref, startxref + 4), 'xref');
  const table = /^xref\n0 (\d+)\n([\s\S]*?)trailer/m.exec(raw.slice(startxref));
  assert.ok(table, 'cross-reference table is readable');
  const entries = table[2].trim().split('\n');
  assert.equal(entries.length, Number(table[1]));
  entries.forEach((entry, objectNumber) => {
    const [offset, , kind] = entry.trim().split(' ');
    if (kind !== 'n') return;
    assert.ok(raw.startsWith(`${objectNumber} 0 obj`, Number(offset)), `object ${objectNumber} offset is correct`);
  });
}

test('Req #56 isolated transcript PDF download', async (t) => {
  await t.test('production route keeps authentication and its API path', async () => {
    // Read only; do not import server.js because it bootstraps MongoDB.
    const routes = await readFile(new URL('../routes/academicRecordRoutes.js', import.meta.url), 'utf8');
    assert.match(routes, /router\.get\('\/transcript\/pdf\/:studentId', requireAuth, downloadTranscriptPdf\)/);
    const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(server, /app\.use\('\/api\/academic-history', academicRecordRoutes\)/);
  });

  await t.test('produces one valid PDF with correct headers', async (t) => {
    setup(t);
    const response = await download();
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'application/pdf');
    assert.equal(response.headers['content-disposition'], `attachment; filename="transcript_${STUDENT_ID}_2025_2026.pdf"`);
    assertValidPdf(response.pdf);
  });

  await t.test('PDF shows the student and only the selected year results', async (t) => {
    setup(t);
    const text = pageText((await download()).pdf);
    for (const expected of ['Academic Transcript', 'Student Name: Test Student', 'Student ID: 61-1234',
      `Academic Year: ${YEAR}`, 'Winter', 'Spring', 'CSEN 401', 'Computer Programming Lab', 'B+',
      'MATH 203', 'Mathematics I', 'C', '4']) {
      assert.ok(text.includes(expected), `PDF contains "${expected}"`);
    }
    assert.ok(!text.includes('PHYS 101'), 'other academic years are left out');
  });

  await t.test('PDF shows the major name, not its ID', async (t) => {
    const state = setup(t);
    const text = pageText((await download()).pdf);
    assert.ok(text.includes('Major: Computer Science and Engineering'));
    assert.ok(!text.some((line) => line.includes(MAJOR_ID)), 'the major ID is never printed');
    assert.equal(state.majorReads, 1);
  });

  for (const [name, change, reads] of [
    ['a student without a major', (state) => { state.student.major = undefined; }, 0],
    ['an invalid major reference', (state) => { state.student.major = 'not-an-id'; }, 0],
    ['a major that no longer exists', (state) => { state.major = null; }, 1],
  ]) {
    await t.test(`${name} prints a dash and still downloads`, async (t) => {
      const state = setup(t);
      change(state);
      const response = await download();
      assert.equal(response.status, 200);
      assertValidPdf(response.pdf);
      assert.ok(pageText(response.pdf).includes('Major: —'));
      assert.equal(state.majorReads, reads);
    });
  }

  await t.test('each table row keeps its cells on one line, in column order', async (t) => {
    setup(t);
    const items = pageItems((await download()).pdf);
    for (const cells of [['CSEN 401', 'Computer Programming Lab', '4', 'B+'], ['MATH 203', 'Mathematics I', '4', 'C']]) {
      const row = rowOf(items, find(items, cells[0]));
      assert.deepEqual(row.map((item) => item.text), cells);
      assert.deepEqual(row.slice(0, 2).map((item) => item.x), [50, 145]);
      assert.ok(row[2].x >= 430 && row[2].x < 490, 'credits sit in their right-aligned column');
      assert.ok(row[3].x >= 495 && row[3].x < 562, 'grade sits in its right-aligned column');
    }
    const headers = items.filter((item) => item.text === 'Course Code');
    assert.equal(headers.length, 2, 'one heading row per season');
    for (const header of headers) {
      assert.deepEqual(rowOf(items, header).map((item) => item.text), ['Course Code', 'Course Name', 'Credits', 'Grade']);
    }
  });

  await t.test('a long course name wraps inside its column and the next row starts below it', async (t) => {
    const state = setup(t);
    const long = 'Advanced Software Engineering Project Studio with an Exceptionally Long Course Title for Wrapping';
    state.records = [
      { course: course('CSEN 999', long, 2, 2, 0), term: { name: 'Winter 2025' }, grade: 'A' },
      { course: course('CSEN 998', 'Next Course', 2, 0, 0), term: { name: 'Winter 2025' }, grade: 'B' },
    ];
    const response = await download();
    assertValidPdf(response.pdf);
    const items = pageItems(response.pdf);
    const code = find(items, 'CSEN 999');
    const next = find(items, 'CSEN 998');
    const nameLines = items.slice(items.indexOf(code), items.indexOf(next)).filter((item) => item.x === 145);
    assert.ok(nameLines.length >= 2, 'the name wraps onto more than one line');
    assert.equal(nameLines.map((item) => item.text.trim()).join(' '), long);
    assert.deepEqual(rowOf(items, code).map((item) => item.text), ['CSEN 999', nameLines[0].text, '4', 'A']);
    assert.ok(next.y < nameLines.at(-1).y, 'the next row starts below the wrapped name');
  });

  await t.test('rows continue on new pages without splitting, with headings repeated', async (t) => {
    const state = setup(t);
    state.records = manyRecords(80);
    const response = await download();
    assertValidPdf(response.pdf);
    const items = pageItems(response.pdf);
    const pages = Math.max(...items.map((item) => item.page));
    assert.ok(pages >= 2, 'the table needs more than one page');
    for (const record of state.records) {
      const matches = items.filter((item) => item.text === record.course.code);
      assert.equal(matches.length, 1, `${record.course.code} appears once`);
      assert.deepEqual(rowOf(items, matches[0]).map((item) => item.text), [record.course.code, record.course.name, '4', 'A']);
    }
    for (let page = 2; page <= pages; page += 1) {
      const onPage = items.filter((item) => item.page === page);
      const header = onPage.find((item) => item.text === 'Course Code');
      assert.ok(header, `page ${page} repeats the column headings`);
      assert.ok(onPage.every((item) => item.y <= header.y), `page ${page} starts with the column headings`);
    }
    assert.ok(items.every((item) => item.y >= 50), 'nothing is drawn inside the bottom margin');
    for (let page = 1; page <= pages; page += 1) {
      const codes = items.filter((item) => item.page === page && /^CSEN \d{3}$/.test(item.text));
      for (let index = 1; index < codes.length; index += 1) {
        assert.ok(codes[index - 1].y - codes[index].y >= 4, `page ${page}: rows are separated by at least the row gap`);
      }
    }
  });

  await t.test('a season heading is never separated from its first course', async (t) => {
    // Try many table lengths so the Spring heading falls at every position near a page end.
    // Each length is its own subtest, so its mocks are restored before the next one.
    for (let count = 30; count <= 55; count += 1) {
      await t.test(`${count} rows before the Spring season`, async (t) => {
        const state = setup(t);
        state.records = [...manyRecords(count), RECORDS[1]];
        const response = await download();
        assertValidPdf(response.pdf);
        const items = pageItems(response.pdf);
        const heading = find(items, 'Spring');
        const first = find(items, 'MATH 203');
        assert.equal(heading.page, first.page, 'heading and first course share a page');
        const header = items.find((item) => item.page === heading.page && item.text === 'Course Code' && item.y < heading.y);
        assert.ok(header && header.y > first.y, 'column headings sit between the heading and the first course');
      });
    }
  });

  for (const role of ['advisor', 'coordinator']) {
    await t.test(`${role} downloads a valid PDF`, async (t) => {
      setup(t);
      const response = await download({ user: { _id: OTHER_ID, role } });
      assert.equal(response.status, 200);
      assertValidPdf(response.pdf);
    });
  }

  await t.test('advising student cannot download another student transcript', async (t) => {
    const state = setup(t);
    const response = await download({ user: { _id: OTHER_ID, role: 'advising_student' } });
    assert.deepEqual([response.status, response.body], [403, { error: 'You can only download your own transcript' }]);
    assert.equal(state.reads, 0);
    assert.equal(state.majorReads, 0);
    assert.equal(response.pdf.length, 0);
  });

  for (const role of ['normal_student', 'administrator']) {
    await t.test(`${role} is forbidden`, async (t) => {
      const state = setup(t);
      const response = await download({ user: { _id: OTHER_ID, role } });
      assert.deepEqual([response.status, response.body], [403, { error: 'You do not have permission to download transcripts' }]);
      assert.equal(state.reads, 0);
      assert.equal(state.majorReads, 0);
    });
  }

  await t.test('missing academic year returns 400', async (t) => {
    const state = setup(t);
    const response = await download({ query: {} });
    assert.deepEqual([response.status, response.body], [400, { error: 'Academic year is required for PDF download' }]);
    assert.equal(state.majorReads, 0);
    assert.equal(response.pdf.length, 0);
  });

  await t.test('an academic year the student did not attend returns 400', async (t) => {
    const state = setup(t);
    const response = await download({ query: { academicYear: '2023/2024' } });
    assert.deepEqual([response.status, response.body], [400, { error: 'Student has no records for academic year 2023/2024' }]);
    assert.equal(state.majorReads, 0);
    assert.equal(response.pdf.length, 0);
  });

  await t.test('nonexistent student returns 404', async (t) => {
    const state = setup(t);
    state.student = null;
    const response = await download();
    assert.deepEqual([response.status, response.body], [404, { error: 'Student not found' }]);
    assert.equal(state.majorReads, 0);
    assert.equal(response.pdf.length, 0);
  });

  await t.test('connection, query and write guards are active', async (t) => {
    setup(t);
    assert.throws(() => mongoose.connect('mongodb://forbidden'), /forbidden/);
    assert.throws(() => mongoose.createConnection('mongodb://forbidden'), /forbidden/);
    assert.throws(() => User.findOne().exec(), /forbidden/);
    for (const model of [AcademicRecord, User, Major]) {
      assert.throws(() => model.create({}), /forbidden/);
      assert.throws(() => model.updateOne({}, {}), /forbidden/);
      assert.throws(() => model.deleteMany({}), /forbidden/);
    }
  });
});
