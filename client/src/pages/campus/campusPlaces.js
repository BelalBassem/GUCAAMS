import { campusLandmarks } from './campusLandmarks.js'

// Room catalog snapshot from the GUC General Group Schedules, December 2026.
const locationsByType = {
  LECTURE: `
    H1 H2 H3 H4 H5 H6 H7 H8 H9 H10 H11 H12 H13 H14 H15 H16 H17 H18 H19 H21
  `,
  TUTORIAL: `
    A6.106 A6.206 A6.301 A6.302 A6.305 B2.101 B2.102 B2.107 B2.108 B2.109 B2.110 B2.111 B2.112
    B2.201 B2.202 B2.207 B2.208 B2.209 B2.210 B2.211 B2.301 B2.302 B2.307 B2.308 B2.309 B2.310
    B2.311 B2.312 B3.102 B3.103 B3.105 B3.106 B3.107 B3.108 B3.202 B3.203 B3.205 B3.206 B3.207
    B3.208 B4.101 B4.102 B4.106 B4.107 B4.108 B4.109 B4.201 B4.206 B4.207 B4.208 B4.209 B4.210
    B4.211 B4.212 B4.301 B4.302 B7.02 C2.101 C2.102 C2.105 C2.107 C2.108 C2.112 C2.201 C2.202
    C2.205 C2.207 C2.208 C2.209 C2.211 C2.212 C2.301 C2.302 C2.305 C2.306 C2.308 C2.309 C2.311
    C2.312 C4.101 C4.103 C4.206 C5.101 C5.102 C5.104 C5.105 C5.106 C5.108 C5.112 C5.201 C5.202
    C5.204 C5.205 C5.206 C5.208 C5.211 C5.212 C5.301 C5.302 C5.304 C5.305 C5.306 C5.308 C5.311
    C5.312 C6.204 C7.101 C7.201 C7.203 C7.303 C7.305 D2.201-GD D2.305-PD D4.01 D4.108 D4.208
    D4.210 D4.305 D4.309 D5.101-MD G.103 G.105 G.203 G.206 G.208 G.213
  `,
  LAB: `
    A2.101 A2.103 A2.105 A2.201 A2.203 A2.205 A2.301 A2.305 A6.107 A6.304 A6.306 A6.307 B1.01
    B2.212 B3.302 B3.305 B4.202 B4.213 B4.307 B4.308 B5.231 B6.0X1 B6.101 B6.105 B6.106 B6.201
    B6.206 B6.209 B6.301 B6.311 B7.102 B7.104 B7.110 B7.111 B7.201 B7.301 B7.303 B7.308 C3.101
    C3.110 C3.201 C3.309 C4.123 C4.220 C4.221 C4.321 C6.105 C6.203 C6.205 C6.209 C7.119 C7.217
    C7.220 D2.101 D2.102-MD D2.105-MD D2.202-GD D2.205-GD D2.301-PD D2.302-PD D3.103 D3.104 D3.105
    D3.201 D3.203 D3.204 D3.205 D3.301 D3.303 D3.304 D3.305 D3.306 D4.101 D4.105 D4.106 D4.110
    D4.205 D4.206 D4.301 D4.306 D4.308 D5.001 D5.105-MD D5.201-GD D5.202-GD D5.205-GD D5.301-PD
    D5.302-PD D5.305-PD G.202 G.205
  `,
}

export const CAMPUS_MAP_URL = 'https://www.guc.edu.eg/en/maps/campus_maps.aspx'

// Percent positions on the original GUC overview, from its building and hall highlights.
export const campusMarkers = {
  A: [86, 39], H21: [82.9, 43.1],
  B1: [39.5, 61.6], B2: [51.4, 56.5], B3: [47.7, 67.2], B4: [60.1, 65.6],
  B5: [31.8, 54.9], B6: [31.8, 66.3], B7: [22, 63.2],
  C1: [16.7, 36.1], C2: [25.6, 33.2], C3: [13.6, 31.5], C4: [19.3, 28.3],
  C5: [20.9, 41.7], C6: [11.2, 39.1], C7: [7.8, 44.8],
  D1: [60.1, 25.2], D2: [53.5, 27.5], D3: [55.2, 22.9], D4: [48.9, 24.9],
  D5: [66.1, 23.6], D6: [66.3, 27.9], D7: [72.4, 26.9],
  G: [28.7, 13.7], N: [38.1, 9], H22: [85.8, 34.4], H3: [43, 83.7], H4: [37.2, 80.1], H5: [31.3, 83.4], admission: [24.5, 16],
}

const hallBuildings = {
  H1: 'B4', H2: 'B3', H3: 'H3', H4: 'H4', H5: 'H5', H6: 'B2', H7: 'B2', H8: 'C2', H9: 'C2', H10: 'C2', H11: 'C2',
  H12: 'C4', H13: 'C4', H14: 'C7', H15: 'C7', H16: 'D4', H17: 'D2', H18: 'D5', H19: 'D7', H20: 'N', H21: 'A', H22: 'A',
}

const typeLabels = { LECTURE: 'Lecture hall', TUTORIAL: 'Tutorial room', LAB: 'Lab' }
const codeOrder = new Intl.Collator('en', { numeric: true })

export function floorLabel(level) {
  if (level === 0) return 'Ground floor'
  return level < 0 ? `Level −${-level}` : `Floor ${level}`
}

function toPlace(code, type) {
  const [section, room] = code.split('.')
  const isHall = room === undefined
  const building = isHall ? (hallBuildings[code] ?? 'H') : section
  const area = building[0]
  const marker = isHall && Object.hasOwn(campusMarkers, code) ? code : area === 'A' ? area : building
  const level = isHall || room.startsWith('0') ? 0 : Number(room[0])
  const floor = floorLabel(level)
  const location = area === 'H' ? 'Lecture hall complex' : `Building ${building}`
  const detail = [location, floor, typeLabels[type]].filter(Boolean).join(' · ')
  return { id: code, name: code, area, building, level, type, detail, marker: Object.hasOwn(campusMarkers, marker) ? marker : null }
}

const rooms = Object.entries(locationsByType).flatMap(([type, locations]) =>
  locations.trim().split(/\s+/).map((code) => toPlace(code, type))
).sort((left, right) => codeOrder.compare(left.name, right.name))

// Use the dedicated GUC library and clinic pages for their building and floor.
const services = [
  { id: 'admission', name: 'Admission Office', area: 'admission', building: 'admission', level: 0, detail: 'Admissions annex', marker: 'admission' },
  { id: 'clinic', name: 'Health Clinic', area: 'B', building: 'B1', level: 0, detail: 'Building B1 · Ground floor', marker: 'B1' },
  { id: 'library', name: 'Library', area: 'C', building: 'C1', level: -1, detail: 'Building C1 · Level −1', marker: 'C1' },
  { id: 'student-affairs', name: 'Student Affairs', aliases: ['student services', 'building affairs'],
    area: 'B', building: 'B4', level: 0, detail: 'Building B4', marker: 'B4' },
]

export const campusPlaces = [...services, ...campusLandmarks, ...rooms, ...['H20', 'H22'].map((code) => toPlace(code, 'LECTURE'))]
const areaLabels = { H: 'Lecture hall complex', admission: 'Admissions annex', landmarks: 'Landmarks' }
export const campusBuildingOptions = [...new Set(campusPlaces.map((place) => place.area))].sort(codeOrder.compare).map((area) => ({
  value: area,
  label: areaLabels[area] ?? `Building ${area}`,
}))

const searchableCode = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

export function findCampusPlaces(query, area, locations=campusPlaces) {
  const queryCode = searchableCode(query)
  const exactCode = locations.find((place) => place.code && (!area || place.area === area) && searchableCode(place.code) === queryCode)
  if (exactCode) return [exactCode]
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean).map((text) => ({ text, code: searchableCode(text) }))
  return locations.filter((place) => {
    if (area && area !== place.area) return false
    const searchableText = [place.name, place.detail, ...(place.aliases ?? [])].join(' ').toLowerCase()
    const code = searchableCode(place.name)
    return terms.every((term) => searchableText.includes(term.text) || (term.code && code.includes(term.code)))
  })
}
