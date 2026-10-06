import assert from 'node:assert/strict';
import test from 'node:test';
import AcademicTerm from '../models/termModel.js';
import { TERM_SEASONS, deriveTermDetails } from '../config/termDetails.js';
import { createTerm, updateTerm } from '../controllers/termController.js';
import { serializeOffering } from '../controllers/courseOfferingController.js';

const termValues = (name) => ({
  name,
  registrationStart: '2027-01-01',
  registrationEnd: '2027-01-02',
  advisingStart: '2027-01-01',
  advisingEnd: '2027-01-02',
  scheduleSwapStart: '2027-01-01',
  scheduleSwapEnd: '2027-01-02',
});

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
const unexpected = (error) => { throw error; };

test('parser accepts all six exact season labels and keeps them distinct', async () => {
  for (const season of TERM_SEASONS) {
    const name = season + ' 2027';
    assert.deepEqual(deriveTermDetails(name), {
      season,
      academicYear: (season === 'Winter' ? '2027/2028' : '2026/2027'),
    });
    assert.equal(new AcademicTerm(termValues(name)).name, name);
  }
  for (const name of [
    'Autumn 2027',
    'summer Round 1 2027',
    'Summer  Round 1 2027',
    'Summer Round1 2027',
    'Spring makeup 2027',
    'Spring Makeup 27',
    ' Spring 2027',
    'Winter 2027 ',
  ]) {
    assert.equal(deriveTermDetails(name), null, name);
    await assert.rejects(new AcademicTerm(termValues(name)).validate(), /Term name must be one of/);
  }
});

test('create and update API validate the expanded term names', async (t) => {
  let currentTerm;
  t.mock.method(AcademicTerm, 'create', async (body) => {
    const term = new AcademicTerm(body);
    await term.validate();
    return term;
  });
  t.mock.method(AcademicTerm, 'findOne', async () => currentTerm);

  for (const season of TERM_SEASONS) {
    const name = season + ' 2028';
    const created = response();
    await createTerm({ body: termValues(name) }, created, unexpected);
    assert.equal(created.statusCode, 201, name);
    assert.equal(created.body.term.name, name);

    const term = new AcademicTerm(termValues(name));
    currentTerm = term;
    term.save = async () => {
      await term.validate();
      return term;
    };
    const updated = response();
    await updateTerm(
      { params: { id: term._id.toString() }, body: { name: season + ' 2029' } },
      updated,
      unexpected,
    );
    assert.equal(updated.statusCode, 200, name);
    assert.equal(updated.body.term.name, season + ' 2029');
  }

  const rejected = response();
  await createTerm({ body: termValues('Summer 2027') }, rejected, unexpected);
  assert.equal(rejected.statusCode, 400);
});

test('offering serialization exposes the complete multiword season and academic year', () => {
  const details = deriveTermDetails('Summer Round 2 2028');
  const offering = {
    toObject: () => ({ eligibleGroups: [], groups: [] }),
    groups: [],
  };
  const serialized = serializeOffering(
    offering,
    null,
    { _id: 'term-id', name: 'Summer Round 2 2028' },
    [],
  );
  assert.equal(serialized.season, 'Summer Round 2');
  assert.equal(serialized.academicYear, details.academicYear);
  assert.equal(serialized.term.name, 'Summer Round 2 2028');
});
