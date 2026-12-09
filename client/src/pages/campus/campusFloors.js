import { campusPlaces } from './campusPlaces.js'
import { footprints } from './campusSite.js'

export const campusWing = (building) => /^A\d/.test(building) ? 'A' : building
const indoorPlaces = campusPlaces.filter((place) => !place.access)
export const buildings = [...new Set(indoorPlaces.map(({ building }) => campusWing(building)))]
  .sort(new Intl.Collator('en', { numeric: true }).compare)

export const buildingName = (building) => building === 'admission' ? 'Admissions annex' :
  /^H\d/.test(building) ? `Hall ${building}` : `Building ${building}`

export const campusEntrances = [...footprints.keys()].filter((building) => /^[A-DGNH]\d*$/.test(building))
  .map((building) => ({
    id: `entrance:${building}`,
    name: `${buildingName(building)} entrance`,
    detail: 'Outdoor access',
    area: building[0],
    building,
    level: 0,
    entrance: true,
  }))

export function floorsFor(building) {
  const levels = indoorPlaces.filter((place) => campusWing(place.building) === building).map(({ level }) => level)
  return Array.from({ length: Math.max(0, ...levels) - Math.min(0, ...levels) + 1 },
    (_, index) => index + Math.min(0, ...levels))
}

export function placesOnFloor(building, level) {
  return indoorPlaces.filter((place) => campusWing(place.building) === building && place.level === level)
}

export const campusComplex = (building) => /^[BCD]\d$/.test(building) ? building[0] : campusWing(building)
export const campusComplexes = [...new Set(buildings.map(campusComplex))]
export function wingsInComplex(building) {
  if (/^[BCD]$/.test(building)) {
    return [...footprints.keys()].filter((wing) => campusComplex(wing) === building).sort()
  }
  return buildings.filter((wing) => campusComplex(wing) === building)
}
