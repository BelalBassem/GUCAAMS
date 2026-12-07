import assert from 'node:assert/strict'
import test from 'node:test'
import { detectDestination } from '../src/pages/campus/destinationRecognition.js'

test('exact matching distinguishes GUC room codes and similar building names', async () => {
  const ids = async (command) => (await detectDestination(command)).map(({ id }) => id)
  assert.deepEqual(await ids('Take me to Building C2'), ['entrance:C2'])
  assert.deepEqual(await ids('Where is room B2.211 in Building B2?'), ['B2.211'])
  assert.deepEqual(await ids('Show me C 2.107'), ['C2.107'])
  assert.deepEqual(await ids('Where is the university library?'), ['library'])
  const complex = await ids('Take me to the C building')
  assert.ok(complex.includes('entrance:C1') && complex.includes('entrance:C2'))
  assert.ok(complex.every((id) => id.startsWith('entrance:C')))
})

test('unmapped or negated destinations are not silently substituted', async () => {
  assert.deepEqual(await detectDestination('Take me to Building X'), [])
  assert.deepEqual(await detectDestination('Take me to the cafeteria'), [])
  assert.deepEqual(await detectDestination('Where can I buy books?'), [])
  assert.deepEqual(await detectDestination('Do not take me to the library'), [])
})
