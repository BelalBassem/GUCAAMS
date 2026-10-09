import { NavLink } from 'react-router-dom'
import Icon from '../components/ui/Icon.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { sidebarFor } from '../routes/routeConfig.js'
import { cn } from '../utils/cn.js'
import { ROLE_LABELS } from '../utils/roles.js'
import BrandMark from './BrandMark.jsx'

// Left navigation. Its items come from routes/routeConfig.js, filtered by the
// signed-in user's role; do not add links here by hand.
export default function Sidebar() {
  const { user } = useAuth()
  const groups = sidebarFor(user.role, user)

  return (
    <nav aria-label="Main navigation" className="flex h-full flex-col gap-5.5 bg-graphite-900 px-3 py-4 text-side-ink">
      <div className="flex items-center gap-2.5 px-2 pt-0.5">
        <BrandMark />
        <div className="flex flex-col">
          <span className="text-body leading-4.5 font-semibold tracking-tight text-white">GUC Schedules</span>
          <span className="text-overline leading-3.5 text-side-muted">Schedule management</span>
        </div>
      </div>

      <div className="mx-1 flex items-center gap-2 rounded-lg border border-graphite-700 bg-graphite-800 px-2.5 py-2 text-caption text-side-muted">
        <Icon name="user-check" />
        <span>
          Signed in as
          <br />
          <strong className="text-small font-medium text-white">{ROLE_LABELS[user.role]}</strong>
        </span>
      </div>

      <div className="flex flex-col gap-5.5 overflow-y-auto">
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <p className="px-2.5 pb-1.5 text-overline font-semibold tracking-widest text-side-muted uppercase">{group.label}</p>
            {group.items.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  cn(
                    'group flex h-8.5 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] leading-4.5 font-medium no-underline transition-colors duration-150',
                    'focus-visible:outline-ember-500 focus-visible:outline-offset-[-2px]',
                    isActive ? 'bg-graphite-700 text-white' : 'text-side-ink/90 hover:bg-graphite-800 hover:text-white',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon name={item.icon} className={isActive ? 'text-ember-500' : 'text-side-muted'} />
                    <span>{item.label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </div>
    </nav>
  )
}
