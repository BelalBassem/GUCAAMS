import { NavLink } from 'react-router-dom'
import Icon from '../components/ui/Icon.jsx'
import { useSimpleView } from '../context/simpleView.js'
import { useAuth } from '../hooks/useAuth.js'
import { sidebarFor } from '../routes/routeConfig.js'
import { cn } from '../utils/cn.js'
import { markTransition } from '../utils/viewTransition.js'
import BrandMark from './BrandMark.jsx'
import SignpostSidebar from './SignpostSidebar.jsx'

// Left navigation. Its items come from routes/routeConfig.js, filtered by the
// signed-in user's role; do not add links here by hand. Outside Simple view it
// is the campus signpost (SignpostSidebar.jsx).
export default function Sidebar() {
  const { user } = useAuth()
  const simple = useSimpleView()
  if (!simple) return <SignpostSidebar />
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

      <div className="flex flex-col gap-5.5 overflow-y-auto">
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <p className="px-2.5 pb-1 text-caption font-medium text-side-muted">{group.label}</p>
            {group.items.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                viewTransition
                onClick={() => markTransition()}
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
