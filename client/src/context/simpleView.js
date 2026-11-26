import { useSyncExternalStore } from 'react'

// Simple view: the plain, professional app, without the campus extras.
//
// When it is on:
// - page and tab transitions, and the small animations (toast slip, bell swing,
//   rows fading in, status cross-fade...), are off (CSS on :root[data-simple]
//   at the end of styles/main.css). Spinners and loading placeholders still move;
// - the sign-in pages are a plain card instead of the GUC gate
//   (layouts/AuthLayout.jsx, layouts/campus/CampusStage.jsx);
// - an unknown address shows a plain "Page not found" (routes/NotFound.jsx).
// Nothing about the data, the forms or the rules changes.
//
// It is a choice of the device, not of the account, so the sign-in page can
// follow it too. Anyone can switch it: in the user menu once signed in, and
// with components/SimpleViewToggle.jsx on the sign-in pages. New effects must check it: useSimpleView() in
// components, isSimpleView() elsewhere, or :root[data-simple] in CSS.

const KEY = 'guc-simple-view'
const listeners = new Set()

function read() {
  try {
    return window.localStorage.getItem(KEY) === 'on'
  } catch {
    return false
  }
}

let simple = typeof window === 'undefined' ? false : read()

function apply() {
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-simple', simple)
}
apply()

function change(next) {
  if (next === simple) return
  simple = next
  apply()
  for (const listener of listeners) listener()
}

export function setSimpleView(next) {
  try {
    if (next) window.localStorage.setItem(KEY, 'on')
    else window.localStorage.removeItem(KEY)
  } catch {
    // Private mode without storage: it still applies until the page reloads.
  }
  change(Boolean(next))
}

export const isSimpleView = () => simple

// Another tab of the app switched it: follow.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) change(read())
  })
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSimpleView() {
  return useSyncExternalStore(subscribe, isSimpleView)
}
