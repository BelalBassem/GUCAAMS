import { nextSession } from '../../utils/timetable.js'
import { matchBuildingCRequest } from './buildingC.js'
import { detectDestination, matchKnownDestinations } from './destinationRecognition.js'
import { matchSpokenBuildingCRoom } from './spokenRoomRecognition.js'

const placeCode = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
const destinationPrefix = /^(?:(?:please|can you|could you|would you)\s+)*(?:take me to|go to|navigate to|i want to go to|where(?: is|['’]s)|show me (?:the way|how to get) to|how do i get to|directions to)\s+/i
const startingAt = /^(?:i(?:['’]m| am)(?: currently)? at|start(?:ing)? (?:at|from))\s+/i
const originWords = /\b(?:from|starting|near|outside|currently (?:at|in)|i(?:['’]m| am) (?:at|in))\b/i
const timetableWords = /\b(?:class|lecture|session|schedule|timetable)\b/i
const isNextClass = (text) => /^(?:(?:my|the)\s+)?(?:next|upcoming)\s+(?:class|lecture|session)$/i.test(text)
const clean = (text) => text.trim().replace(/[.!?]+$/, '').trim()
const floorNumbers = { ground: 0, zero: 0, first: 1, one: 1, second: 2, two: 2, third: 3, three: 3,
  fourth: 4, four: 4, fifth: 5, five: 5, sixth: 6, six: 6, seventh: 7, seven: 7 }
const floorNumber = 'ground|zero|first|one|second|two|third|three|fourth|four|fifth|five|sixth|six|seventh|seven|[0-9]+(?:st|nd|rd|th)?'
const floorRequest = new RegExp(`\\b(?:(${floorNumber})\\s+(?:floor|level)|(?:floor|level)\\s+(${floorNumber}))\\b`, 'i')

const paperwork = ['admission', 'student-affairs']
const exercise = ['football-field', 'sports-courts']
const examHalls = ['exam-hall-1', 'exam-hall-2', 'exam-hall-3', 'exam-halls']

export function exactCampusPlaces(text, locations) {
  const code = placeCode(text)
  return code ? locations.filter(({ name, code: shortCode, aliases = [] }) =>
    [name, shortCode, ...aliases].some((label) => label && placeCode(label) === code)) : []
}

function localIntent(text) {
  let origin = null
  let destination = text
  const pair = /\bfrom\s+(.+?)\s+to\s+(.+)$/i.exec(text)
  if (pair) {
    origin = pair[1]
    destination = pair[2]
  } else if (startingAt.test(text)) {
    const afterStart = text.replace(startingAt, '')
    const separator = /[.!?,;]\s+|\s+and\s+/i.exec(afterStart)
    origin = separator ? afterStart.slice(0, separator.index) : afterStart
    destination = separator ? afterStart.slice(separator.index + separator[0].length) : null
  }
  destination = clean(destination ?? '').replace(destinationPrefix, '')
  const nextClass = isNextClass(destination)
  return { origin: origin ? clean(origin) : null, destination: nextClass ? null : destination || null, nextClass }
}

function matchPlace(text, locations) {
  const exact = exactCampusPlaces(clean(text), locations)
  if (exact.length) return { choices: exact }
  const spoken = matchSpokenBuildingCRoom(text, locations)
  if (spoken) return { choices: spoken.rooms, needsFloor: spoken.needsFloor }
  const mapped = matchBuildingCRequest(text)
  if (mapped.length) return { choices: mapped }
  const floor = floorRequest.exec(text)
  if (floor) {
    const wingNumber = /\b(?:c|see|cee|sea)\s*([1-7]|one|two|three|four|five|six|seven)\b/i.exec(text)?.[1]?.toLowerCase()
    const word = (floor[1] ?? floor[2]).toLowerCase()
    const level = floorNumbers[word] ?? Number.parseInt(word, 10)
    const building = wingNumber ? `C${floorNumbers[wingNumber] ?? wingNumber}` : null
    const choices = locations.filter((place) => place.floorLanding && place.building === building && place.level === level)
    return { choices, floor: true, message: choices.length ? undefined : building ?
      `I couldn’t find a mapped landing for that floor of ${building}.` : 'Which Building C wing? Try “third floor of C5.”' }
  }
  const ids = new Set(matchKnownDestinations(text).map(({ id }) => id))
  return { choices: locations.filter(({ id }) => ids.has(id)) }
}

function suggestedPlaces(ids, locations, message) {
  const choices = [...new Set(ids)].map((id) => locations.find((place) => place.id === id)).filter(Boolean)
  if (!choices.length) return null
  return { choices, needsConfirmation: true, message: message ??
    (choices.length === 1 ? `Did you mean ${choices[0].name}?` : 'Which of these places did you mean?') }
}

function activityOptions(text, locations) {
  if (/\b(?:paperwork|(?:get|need|collect|pick up|submit|hand in|fill out|sort out)\b[^.!?;]{0,48}\b(?:papers|forms?|documents?|certificates?|transcripts?))\b/i.test(text)) {
    return suggestedPlaces(paperwork, locations, 'Is this for Admission Office or Student Affairs?')
  }
  if (/\b(?:work[ -]?out|exercise|gym|go (?:out )?for a (?:run|jog)|play (?:sports|football|soccer|basketball|tennis))\b/i.test(text)) {
    return suggestedPlaces(exercise, locations, 'Which outdoor sports area would you like?')
  }
  if (/^(?:exam|midterm|final)$|\b(?:my|an?|the|upcoming|next|final)\s+(?:exam|midterm|final)\b(?!\s+(?:paper|form|schedule))|\bexam\s+(?:venue|location|room)\b/i.test(text)) {
    return suggestedPlaces(examHalls, locations, 'Which hall is on your exam notice?')
  }
  return null
}

async function matchClass(readSchedule, locations) {
  if (!readSchedule) return { choices: [], message: 'Next-class directions are available from a student account.' }
  const schedule = await readSchedule().catch(() => null)
  if (!schedule) return { choices: [], message: 'I couldn’t load your schedule. Try again or choose a destination.' }
  const upcoming = schedule.available && nextSession(schedule.sessions, new Date(), {
    term: schedule.term, slots: schedule.slots, includeInProgress: false,
  })
  if (!upcoming) return { choices: [], message: 'I couldn’t find an upcoming class in your schedule.' }
  const room = upcoming.session.room?.trim()
  if (!room || room === 'Location unavailable') return { choices: [], message: 'Your next class doesn’t have a room listed yet.' }
  const choices = exactCampusPlaces(room, locations)
  return { choices, message: choices.length ? undefined : `Your next class is in ${room}, which I couldn’t find on the campus map.` }
}

export async function planCampusRequest(text, { locations, interpret, readSchedule, awaitingOrigin, signal }) {
  if (/\b(?:not|don['’]t|never)\b/i.test(text)) return { message: 'Say where you want to go.' }
  const fallback = localIntent(text)
  const mayHaveOrigin = fallback.origin || originWords.test(text)
  const direct = fallback.destination && matchPlace(fallback.destination, locations)
  const activity = fallback.destination && activityOptions(fallback.destination, locations)
  if (!mayHaveOrigin) {
    if (fallback.nextClass) return { to: await matchClass(readSchedule, locations) }
    if (direct?.floor) return { to: direct }
    if (direct?.choices.length && (!timetableWords.test(text) || direct.choices.every((place) => place.spaceId || place.type))) {
      const barePlace = exactCampusPlaces(clean(text), locations).length > 0
      return awaitingOrigin && barePlace ? { from: direct } : { to: direct }
    }
    if (activity) return { to: activity }
  }

  const interpreted = await interpret(text, signal)
  if (signal.aborted) return {}
  if (!interpreted && mayHaveOrigin && !fallback.origin) {
    return { message: 'Try saying both locations, like “From Gate 2 to C5.108.”' }
  }
  if (!interpreted && !fallback.nextClass && !activity && !direct?.floor && timetableWords.test(fallback.destination ?? '')) {
    return { message: 'Try saying “Take me to my next class.”' }
  }
  const intent = interpreted ?? fallback
  const origin = intent.origin ?? fallback.origin
  const from = origin ? matchPlace(origin, locations) : null
  const explicit = intent.destination ? matchPlace(intent.destination, locations) : null
  const suggested = intent.suggestions?.length === 1 && intent.suggestions[0] === 'exam-halls' ?
    suggestedPlaces(examHalls, locations, 'Which hall is on your exam notice?') :
    suggestedPlaces(intent.suggestions ?? [], locations)
  const to = direct?.floor ? direct : explicit?.choices.length ? explicit :
    activity ?? (intent.nextClass ? await matchClass(readSchedule, locations) : suggested ?? explicit)
  if (!interpreted && !mayHaveOrigin && to && !to.choices.length && !to.message) {
    const matches = await detectDestination(intent.destination)
    to.choices = locations.filter(({ id }) => matches.some((place) => place.id === id))
  }
  return from || to ? { from, to } : { message: 'Say a room, a landmark, or “Take me to my next class.”' }
}
