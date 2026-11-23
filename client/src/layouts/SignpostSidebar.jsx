import { Link, NavLink } from 'react-router-dom'
import Icon from '../components/ui/Icon.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { SIGNPOST_PATH, sidebarFor } from '../routes/routeConfig.js'
import { cn } from '../utils/cn.js'
import { markTransition, signTransitionName } from '../utils/viewTransition.js'
import BrandMark from './BrandMark.jsx'

// The sidebar as the campus signpost (components/CampusSignpost.jsx) once a
// sign was chosen: one post, every sign pointing the same way, the current
// page's sign in ember. A sign has the same view-transition name as on the
// hub, so it moves here from there. The brand leads back to the hub. Items come
// from routes/routeConfig.js, like the plain sidebar (Sidebar.jsx).
export default function SignpostSidebar() {
  const { user } = useAuth()
  const groups = sidebarFor(user.role, user)

  return (
    <nav aria-label="Main navigation" className="flex h-full flex-col gap-5 bg-graphite-900 px-3 py-4 text-side-ink">
      <Link
        to={SIGNPOST_PATH}
        viewTransition
        onClick={() => markTransition()}
        className="flex items-center gap-2.5 rounded-md px-2 pt-0.5 no-underline focus-visible:outline-ember-500"
      >
        <BrandMark />
        <span className="flex flex-col">
          <span className="text-body leading-4.5 font-semibold tracking-tight text-white">GUC Schedules</span>
          <span className="text-overline leading-3.5 text-side-muted">Campus signpost</span>
        </span>
      </Link>

      <div className="-mx-3 overflow-y-auto px-3">
        <div className="relative flex flex-col gap-4 pb-3 pl-5">
          {/* The post: decoration, the full height of the signs. */}
          <span aria-hidden="true" className="absolute bottom-0 left-1.5 top-0 w-1.5 rounded-sm bg-graphite-700" />
          {groups.map((group) => (
            <div key={group.label} className="flex flex-col gap-1.5">
              <p className="pl-0.5 text-caption font-medium text-side-muted">{group.label}</p>
              {group.items.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  viewTransition
                  onClick={() => markTransition()}
                  style={{ viewTransitionName: signTransitionName(item.path) }}
                  className={cn(
                    'group relative block w-fit max-w-full rounded-sm no-underline',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500',
                    // The bracket that holds the sign on the post.
                    'before:absolute before:-left-2 before:top-1/2 before:h-1 before:w-2 before:-translate-y-1/2 before:bg-graphite-700',
                  )}
                >
                  {({ isActive }) => (
                    <span
                      className={cn(
                        'signpost-arrow flex h-8.5 items-center gap-2 pl-2.5 pr-5 text-[13.5px] leading-4.5 font-medium transition-colors duration-150 [--point:11px]',
                        isActive ? 'bg-ember-600 text-white' : 'bg-graphite-800 text-side-ink/90 group-hover:bg-graphite-700 group-hover:text-white',
                      )}
                    >
                      <Icon name={item.icon} className={isActive ? 'text-white' : 'text-side-muted'} />
                      <span className="truncate">{item.label}</span>
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </div>
      </div>
    </nav>
  )
}
