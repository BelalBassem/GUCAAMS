import { center, footprints, mainPitch, map } from './campusSite.js'

const examHallAccess = [[-287.9,-113.4], [-276.9,-113.3], [-246,-113]]
const examHalls = examHallAccess.map((access, index) => {
  const number = index + 1
  const name = `Exam Hall ${number}`
  return {
    id: `exam-hall-${number}`, name, code: `EH${number}`,
    aliases: [`EH ${number}`, `exam hall ${['one', 'two', 'three'][index]}`],
    position: center(footprints.get(name).rings[0]), access,
    detail: 'Exam Halls · Outdoor access',
  }
})

const examHallsArea = {
  id: 'exam-halls', name: 'Exam Halls', code: 'EH', aliases: ['exam hall'], mapLabel: 'Exam Hall',
  position: examHalls[1].position, access: [-263.2,-113.1], detail: 'EH · Shared walkway',
}

const gates = [
  { word: 'one', access: [-156.8,339.2] },
  { word: 'two', access: [-377.9,167] },
  { word: 'three', access: [-346.2,19.9] },
  { word: 'four', access: map.points['Gate 4'] },
  { word: 'five', access: map.points['Gate 5'] },
].map(({ word, access }, index) => {
  const number = index + 1
  const name = `Gate ${number}`
  return {
    id: `gate-${number}`, name, code: `Gate${number}`, mapLabel: name,
    aliases: [`gate ${word}`, `gate number ${number}`],
    position: map.points[name] ?? access, access, detail: 'Campus entrance',
  }
})

export const campusLandmarks = [
  examHallsArea,
  ...examHalls,
  { id: 'platform', name: 'Platform', code: 'P', mapLabel: 'P',
    position: [-162,62.3], access: [-162.7,93.1], detail: 'P · Plaza between Buildings C and D' },
  { id: 'football-field', name: 'Football Field', code: 'F', aliases: ['football pitch', 'soccer field'], mapLabel: 'Football Field',
    position: center(mainPitch), access: [51.4,-55], detail: 'F · Trackside access' },
  { id: 'sports-courts', name: 'Sports Courts', aliases: ['sports court', 'outdoor courts', 'the courts'], mapLabel: 'Sports Courts',
    position: [-53,-6], access: [-59.8,13.4], detail: 'Outdoor courts west of the Football Field' },
  ...gates,
].map((place) => ({ ...place, area: 'landmarks', building: place.id }))
