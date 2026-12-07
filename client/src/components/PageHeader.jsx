import { Link } from 'react-router-dom'
import Icon from './ui/Icon.jsx'
import { markTransition } from '../utils/viewTransition.js'

/**
 * The first thing on every page. It carries the in-app way back, which is graded.
 *
 * title: page title; `badge` sits next to it (a StatusBadge)
 * breadcrumbs: [{ label, to? }] for list pages; the last item is the current page
 * back: { label, to } for detail pages ("Students" -> /students)
 * meta: array of short facts shown under the title, separated by dots
 * actions: buttons on the right, in the order Cancel, secondary, primary
 * leading: node placed before the title (an Avatar on a person's page)
 *
 * Give every page either `breadcrumbs` or `back`. Forms also need a Cancel
 * button in `actions`.
 */
export default function PageHeader({ title, badge, breadcrumbs, back, meta = [], actions, leading }) {
  const facts = meta.filter(Boolean)
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {back ? (
          <Link
            to={back.to}
            viewTransition
            onClick={() => markTransition({ nav: 'up' })}
            className="-ml-0.5 inline-flex w-max items-center gap-1.5 rounded-md py-0.5 pl-0.5 pr-1.5 text-small font-medium text-ink no-underline hover:bg-surface-muted hover:text-ink-strong"
          >
            <Icon name="arrow-left" />
            {back.label}
          </Link>
        ) : null}
        {breadcrumbs?.length ? (
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1.5 text-small text-ink-muted">
              {breadcrumbs.map((crumb, index) => {
                const last = index === breadcrumbs.length - 1
                return (
                  <li key={crumb.label} className="flex items-center gap-1.5">
                    {index > 0 ? <Icon name="chevron-right" size={12} className="text-line-control" /> : null}
                    {last || !crumb.to ? (
                      <span aria-current={last ? 'page' : undefined} className={last ? 'font-medium text-ink-strong' : undefined}>
                        {crumb.label}
                      </span>
                    ) : (
                      <Link to={crumb.to} viewTransition onClick={() => markTransition({ nav: 'up' })} className="rounded-sm text-ink-muted no-underline hover:text-ink-strong hover:underline">
                        {crumb.label}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>
        ) : null}
        <div className="flex items-center gap-4">
          {/* The title and avatar carry view-transition names, so an opened row's name and avatar morph into them. */}
          {leading ? <span className="vt-page-avatar inline-flex">{leading}</span> : null}
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="vt-page-title flex w-fit flex-wrap items-center gap-2.5 text-title font-semibold text-ink-strong">
              {title}
              {badge}
            </h1>
            {facts.length ? (
              <p className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-body text-ink-muted">
                {facts.map((fact, index) => (
                  <span key={index} className="flex min-w-0 max-w-full items-center gap-3.5 wrap-anywhere">
                    {index > 0 ? <span aria-hidden="true" className="size-[3px] rounded-full bg-line-control" /> : null}
                    {fact}
                  </span>
                ))}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}
