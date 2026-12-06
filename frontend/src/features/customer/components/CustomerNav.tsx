import { matchPath, NavLink, useInRouterContext, useLocation } from 'react-router'
import { WorkspaceSectionPicker } from '../../../components/layout/WorkspaceSectionPicker'

const customerSections = [
  { path: '/customer', label: 'Overview' },
  { path: '/customer/quote', label: 'Send a parcel' },
  { path: '/customer/active', label: 'Active Deliveries' },
  { path: '/customer/completed', label: 'Finished deliveries' },
  { path: '/customer/history', label: 'Delivery history' },
] as const

const navigationLabel = 'Customer space sections'

function RoutedCustomerNav() {
  const { pathname } = useLocation()
  const currentSection = customerSections.find(section => matchPath(section.path, pathname))
  const currentPage = !currentSection && matchPath('/customer/booking/confirmed/:parcelId', pathname)
    ? { path: pathname, label: 'Booking confirmation' }
    : undefined
  const selected = currentPage
    ? '/customer/quote'
    : currentSection?.path ?? '/customer'

  return (
    <>
      <WorkspaceSectionPicker label={navigationLabel} activePath={selected} sections={customerSections} currentPage={currentPage} />
      <nav className="customer-sub-nav" aria-label={navigationLabel}>
        {customerSections.map(section => (
          <NavLink key={section.path} end={section.path === '/customer'} to={section.path}
            className={({ isActive }) => `customer-nav-tab${isActive ? ' is-active' : ''}`}>
            {section.label}
          </NavLink>
        ))}
      </nav>
    </>
  )
}

export function CustomerNav() {
  const inRouter = useInRouterContext()
  if (inRouter) return <RoutedCustomerNav />

  return (
    <nav className="customer-sub-nav" aria-label={navigationLabel}>
      {customerSections.map(section => (
        <a key={section.path} href={section.path}
          className={section.path === '/customer' ? 'customer-nav-tab is-active' : 'customer-nav-tab'}>
          {section.label}
        </a>
      ))}
    </nav>
  )
}
