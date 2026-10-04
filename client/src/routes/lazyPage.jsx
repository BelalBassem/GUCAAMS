import { lazy } from 'react'
import PagePlaceholder from '../components/PagePlaceholder.jsx'

// Loads a page file on demand. While a page file is still empty (no default
// export), a placeholder naming its owner and requirements is shown instead, so
// the app keeps running while pages are being built.
export function lazyPage(load, meta) {
  return lazy(() =>
    load().then((module) => ({
      default: module.default ?? (() => <PagePlaceholder {...meta} />),
    })),
  )
}
