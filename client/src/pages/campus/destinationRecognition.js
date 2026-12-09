import { campusEntrances } from './campusFloors.js'
import { campusLandmarks } from './campusLandmarks.js'
import { campusPlaces } from './campusPlaces.js'

const services = campusPlaces.filter((place) => !place.type && !place.access)
const servicePhrases = {
  admission: ['admissions office', 'admissions', 'apply to the university'],
  clinic: ['health clinic', 'clinic', 'campus medical center', 'see a doctor'],
  library: ['library', 'university library', 'borrow books'],
  'student-affairs': ['student affairs', 'student affairs office', 'student services'],
}

const normalize = (value) => value.toLowerCase().replace(/[\s-]+/g, ' ').trim()
const terms = (value) => normalize(value).replace(/[^a-z0-9]+/g, ' ').trim()
const contains = (command, phrase) => ` ${command} `.includes(` ${terms(phrase)} `)
const minimumSimilarity = 0.45
const ambiguityMargin = 0.08

export function matchKnownDestinations(command) {
  const text = terms(command)
  const rooms = campusPlaces.filter(({ name, type }) => type && (
    contains(text, name) || contains(text, name.replace(/([a-z])(?=\d)/gi, '$1 ')) ||
    contains(text, name.replace(/[.-]/g, ''))
  ))
  const named = services.filter(({ id, name, aliases = [] }) =>
    [name, ...aliases, ...servicePhrases[id].slice(0, 2)].some((alias) => contains(text, alias)))
  const numberedExamHall = /\b(?:exam hall|eh) (?:\d+|one|two|three)\b/.test(text)
  const landmarks = campusLandmarks.filter(({ id, name, code, aliases = [] }) =>
    (!numberedExamHall || id !== 'exam-halls') && [name, code, ...aliases].some((alias) => alias && contains(text, alias)))
  const buildings = campusEntrances.filter(({ building, name }) =>
    [name, `building ${building}`, `${building} building`, `building ${building.replace(/(\D)(\d)/, '$1 $2')}`].some((alias) => contains(text, alias)))
  for (const [, after, before] of text.matchAll(/\bbuilding ([bcd])(?! \d)\b|\b([bcd]) building\b/g)) {
    // A building letter refers to a complex with several entrances.
    const complex = (after ?? before).toUpperCase()
    buildings.push(...campusEntrances.filter(({ building }) => building.startsWith(complex)))
  }
  return [...new Set([...rooms, ...named, ...landmarks, ...buildings.filter(({ building }) =>
    !rooms.some((room) => room.building === building))])]
}

let destinationModel

async function initializeDestinationModel() {
  destinationModel ??= (async () => {
    const { pipeline } = await import('@huggingface/transformers')
    const extract = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { device: 'wasm', dtype: 'q8' })
    const examples = services.flatMap((place) => servicePhrases[place.id].map((phrase) => ({ place, phrase })))
    const embed = async (input) => (await extract(input, { pooling: 'mean', normalize: true })).tolist()
    const vectors = await embed(examples.map(({ phrase }) => phrase))
    return { examples, vectors, embed }
  })().catch((error) => {
    destinationModel = undefined
    throw error
  })
  return destinationModel
}

export async function detectDestination(command) {
  if (/\b(?:not|don't|do not|never)\b/i.test(command)) return []
  const matches = matchKnownDestinations(command)
  if (matches.length) return matches
  const query = terms(command).replace(
    /^(?:(?:please|can you|could you|would you) )*(?:show me (?:the way|how to get) to|take me to|navigate to|i want to go to|where is|how do i get to|directions to) +(?:the )?/,
    '',
  )
  if (!query || /\b(?:building|room|hall|gate|cafeteria|canteen|bookstore|bookshop)\b/.test(query) ||
    /\b(?:buy|purchase)\b.*\bbooks?\b/.test(query)) return []
  const { examples, vectors, embed } = await initializeDestinationModel()
  const [vector] = await embed([query])
  const scores = new Map()
  examples.forEach(({ place }, index) => {
    const score = vector.reduce((sum, value, i) => sum + value * vectors[index][i], 0)
    scores.set(place, Math.max(score, scores.get(place) ?? -Infinity))
  })
  const ranked = [...scores].sort((a, b) => b[1] - a[1])
  const best = ranked[0][1]
  if (best < minimumSimilarity) return []
  return ranked.filter(([, score]) => best - score < ambiguityMargin).map(([place]) => place)
}
