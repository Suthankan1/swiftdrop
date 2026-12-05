import { Link, NavLink, useMatch } from 'react-router'

const destinations = [
  ['/admin', 'Overview'], ['/admin/users', 'People'], ['/admin/merchants', 'Merchants'],
  ['/admin/pricing', 'Pricing'], ['/admin/reports', 'Reports'], ['/dispatcher', 'Dispatch'],
] as const

export function AdminNav() {
  const inStaff = useMatch('/admin/staff/*')
  return <nav className="task-nav" aria-label="Administration sections">
    {destinations.map(([to, label]) => label === 'People' && inStaff
      ? <Link key={to} to={to} aria-current="location">{label}</Link>
      : <NavLink key={to} end={to === '/admin'} to={to}>{label}</NavLink>)}
  </nav>
}
