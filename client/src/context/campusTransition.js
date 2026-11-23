import { useSyncExternalStore } from 'react'

// Shared state of the campus gate (layouts/campus/CampusStage.jsx).
//
// mood: what the sign-in form is doing, for the gate to react to:
//   'idle' | 'typing' | 'error' (wrong password: the gate rattles) |
//   'locked' (inactive account: a padlock drops onto the gate)
//   LoginPage sets it with setCampusMood().
// phase: 'idle' | 'entering' (signed in: the gate opens and the app comes up) |
//   'leaving' (signed out: the walk back out). CampusStage sets it; the
//   sign-in layout hides its card while leaving.

let state = { mood: 'idle', phase: 'idle' }
const listeners = new Set()

function update(patch) {
  if (Object.entries(patch).every(([key, value]) => state[key] === value)) return
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const setCampusMood = (mood) => update({ mood })
export const setCampusPhase = (phase) => update({ phase })

export function useCampus() {
  return useSyncExternalStore(subscribe, () => state)
}
