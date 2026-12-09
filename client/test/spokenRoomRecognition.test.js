import assert from 'node:assert/strict'
import test from 'node:test'
import { buildingCRooms } from '../src/pages/campus/buildingC.js'
import { campusPlaces } from '../src/pages/campus/campusPlaces.js'
import { matchSpokenBuildingCRoom } from '../src/pages/campus/spokenRoomRecognition.js'

const mappedIds = new Set(buildingCRooms.map(({ id }) => id))
const locations = [...buildingCRooms, ...campusPlaces.filter(({ id }) => !mappedIds.has(id))]

test('matches digits and spoken variants of a Building C room code through conversational filler', () => {
  for (const transcript of [
    'C5.108',
    'C5 108',
    'Um, can you show me how to get to see five one oh eight, please?',
    'I want to go to C five point one hundred and eight.',
    'Uh C5, C5.108 please',
  ]) {
    const { rooms, needsFloor } = matchSpokenBuildingCRoom(transcript, locations)
    assert.deepEqual(rooms.map(({ id }) => id), ['C5.108'], transcript)
    assert.equal(needsFloor, false, transcript)
  }
})

test('asks the user to choose a floor when the code is incomplete', () => {
  for (const transcript of ['C508', 'C5, C508', 'See five oh eight']) {
    const { rooms, needsFloor } = matchSpokenBuildingCRoom(transcript, locations)
    assert.deepEqual(rooms.map(({ id }) => id).sort(), ['C5.108', 'C5.208', 'C5.308'], transcript)
    assert.equal(needsFloor, true, transcript)
  }
})

test('keeps explicit ground-floor codes and leaves other destinations to the regular matcher', () => {
  const ground = matchSpokenBuildingCRoom('C five dot oh one', locations)
  assert.deepEqual(ground.rooms.map(({ name }) => name), ['C5.01'])
  assert.equal(ground.needsFloor, false)
  assert.equal(matchSpokenBuildingCRoom('I want to go to the library', locations), null)
  assert.equal(matchSpokenBuildingCRoom('Take me to B2.211', locations), null)
  assert.deepEqual(matchSpokenBuildingCRoom('Room C5.199', locations).rooms, [])
  assert.deepEqual(matchSpokenBuildingCRoom('Don’t take me to C5.108', locations).rooms, [])
})
