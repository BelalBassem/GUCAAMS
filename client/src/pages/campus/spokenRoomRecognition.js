const spokenDigits = {
  zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
}
const digitWords = new RegExp(`\\b(${Object.keys(spokenDigits).join('|')})\\b`, 'g')

export function matchSpokenBuildingCRoom(transcript, locations) {
  const normalized = transcript.toLowerCase().replace(/’/g, "'")
    .replace(/\b(?:see|sea|cee)\b/g, 'c')
    .replace(/\s+\b(?:dot|point)\b\s+/g, '.')
    .replace(digitWords, (word) => spokenDigits[word])
    .replace(/\b([1-9])\s+hundred\b(?:\s+(?:and\s+)?(\d{1,2})\b)?/g,
      (_, hundreds, rest = '0') => `${hundreds}${rest.padStart(2, '0')}`)
  const codes = [...normalized.matchAll(/\bc\s*([1-7])\s*([.,-]?)\s*(\d(?:[\s-]*\d){1,2})\b/g)]
  if (!codes.length) return null
  if (/\b(?:not|don't|do not|never)\b/.test(normalized)) return { rooms: [], needsFloor: false }

  const exact = new Set()
  const partial = new Set()
  for (const [, wing, separator, digits] of codes) {
    const number = digits.replace(/\D/g, '')
    const code = `C${wing}.${number}`
    if (number.length === 3 || (separator === '.' && locations.some(({ name }) => name === code))) {
      exact.add(code)
    } else {
      partial.add(code)
    }
  }

  const rooms = locations.filter(({ name }) => {
    if (exact.has(name) || partial.has(name)) return true
    const upperFloor = /^(C[1-7])\.[1-3](\d{2})$/.exec(name)
    return upperFloor && partial.has(`${upperFloor[1]}.${upperFloor[2]}`)
  })
  return { rooms, needsFloor: partial.size > 0 }
}
