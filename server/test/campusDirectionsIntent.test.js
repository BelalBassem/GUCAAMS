import assert from 'node:assert/strict';
import test from 'node:test';
import { interpretCampusDirections } from '../config/campusDirectionsIntent.js';

const replyWith = (intent) => ({ name: 'ollama', chat: async () => ({ content: JSON.stringify(intent) }) });

test('keeps literal endpoints for navigation to a scheduled class', async () => {
  const intent = { origin: 'Gate 2', destination: null, nextClass: true };
  assert.deepEqual(await interpretCampusDirections("I'm at Gate 2. Take me to my next class.", { provider: replyWith(intent) }), intent);
});

test('drops invented locations, inconsistent intents and unavailable models', async () => {
  const transcript = 'Help me get from Gate 2 to the library';
  for (const intent of [
    { origin: 'Gate 3', destination: 'library', nextClass: false },
    { origin: 'Gate 2', destination: 'library', nextClass: true },
    { origin: 'Gate', destination: '2 to the library', nextClass: 'false' },
  ]) assert.equal(await interpretCampusDirections(transcript, { provider: replyWith(intent) }), null);
  assert.equal(await interpretCampusDirections(transcript, { provider: { name: 'ollama', chat: async () => { throw Error('offline'); } } }), null);
  assert.equal(await interpretCampusDirections(transcript, { provider: { name: 'openai-compatible' } }), null);
});

test('keeps grounded choices for errands and rejects invented destinations', async () => {
  const transcript = 'I need to get some papers';
  const intent = { origin: null, destination: null, nextClass: false, suggestions: ['admission', 'student-affairs'] };
  assert.deepEqual(await interpretCampusDirections(transcript, { provider: replyWith(intent) }), intent);
  assert.equal(await interpretCampusDirections(transcript, { provider: replyWith({ ...intent, suggestions: ['gym'] }) }), null);
  assert.equal(await interpretCampusDirections(transcript, { provider: replyWith({ ...intent, nextClass: true }) }), null);
});
