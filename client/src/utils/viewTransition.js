// Page transitions (View Transitions API). React Router runs them for links and
// navigate() calls given `viewTransition`; this file says what kind of move the
// next one is, for the CSS at the end of styles/main.css.
//
//   nav: 'deeper'  opening something (a row into its page): the page rises
//        'up'      going back (a Back link or breadcrumb): the page settles
//        ''        moving sideways (the sidebar): a plain cross-fade
//   dir: 'forward' | 'back'  for tabs: the panel slides the way you moved
//
// Browsers without the API, users who prefer reduced motion, and Simple view
// (context/simpleView.js) navigate instantly as before.

import { isSimpleView } from '../context/simpleView.js'

export function canTransition() {
  return (
    typeof document !== 'undefined' &&
    'startViewTransition' in document &&
    !isSimpleView() &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function markTransition({ nav = '', dir = '' } = {}) {
  const root = document.documentElement
  root.dataset.vtNav = nav
  root.dataset.vtDir = dir
}

const MORPH_NAMES = { title: 'page-title', avatar: 'page-avatar' }

// One page's sign, on the campus signpost and in the sidebar, has the same
// name in both, so choosing a sign moves it into the sidebar.
export const signTransitionName = (path) => `sign${path.replace(/[^a-z0-9]+/gi, '-')}`

// Opening a table row: its avatar and name travel into the next page's header.
// The current header gives up those names for this one transition (two
// elements may not share one). If nothing navigates, the names are taken back.
export function morphFrom(source) {
  if (!canTransition() || !source) return
  markTransition({ nav: 'deeper' })
  const tagged = []
  const tag = (element, name) => {
    if (!element) return
    element.style.viewTransitionName = name
    tagged.push(element)
  }
  for (const element of document.querySelectorAll('.vt-page-title, .vt-page-avatar')) tag(element, 'none')
  const firstCell = source.cells?.[0] ?? source
  tag(source.querySelector('[data-avatar]'), MORPH_NAMES.avatar)
  tag(source.querySelector('[data-morph-title]') ?? firstCell.querySelector('.font-medium, strong') ?? firstCell, MORPH_NAMES.title)
  setTimeout(() => {
    for (const element of tagged) if (element.isConnected) element.style.viewTransitionName = ''
  }, 1500)
}

// Same-page tab panels (tabs kept in state, not in the URL): run the change as
// a transition so the panel slides. `update` must change the DOM synchronously
// (wrap a state update in flushSync).
export function transitionTabs(dir, update) {
  if (!canTransition()) {
    update()
    return
  }
  markTransition({ dir })
  document.startViewTransition(update)
}
