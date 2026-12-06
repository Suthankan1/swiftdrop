import { Link, matchPath, NavLink, useLocation } from 'react-router'
import { WorkspaceSectionPicker } from '../../../components/layout/WorkspaceSectionPicker'

const overview = { path: '/merchant', label: 'Overview' }
const orders = { path: '/merchant/orders', label: 'My orders' }
const newOrder = { path: '/merchant/orders/new', label: 'New Order' }
const upload = { path: '/merchant/orders?upload=1', label: 'Upload orders from a file' }
const integrations = [
  { path: '/merchant/credentials', label: 'API Credentials' },
  { path: '/merchant/webhooks', label: 'Webhooks' },
] as const

const navigationLabel = 'Merchant space sections'
const sections = [overview, orders, newOrder, upload, ...integrations]

function tabClass({ isActive }: { isActive: boolean }) {
  return `merchant-nav-tab${isActive ? ' is-active' : ''}`
}

export function MerchantNav() {
  const { pathname, search } = useLocation()
  const currentSection = sections.find(section => section !== upload && matchPath(section.path, pathname))
  let selected = currentSection?.path ?? overview.path
  if (currentSection === orders && new URLSearchParams(search).get('upload') === '1') {
    selected = upload.path
  }
  const currentPage = !currentSection && matchPath('/merchant/orders/:parcelId', pathname)
    ? { path: pathname, label: 'Order details' }
    : undefined
  if (currentPage) {
    selected = orders.path
  }

  return (
    <>
      <WorkspaceSectionPicker label={navigationLabel} activePath={selected} sections={sections} currentPage={currentPage} />
      <nav className="merchant-sub-nav" aria-label={navigationLabel}>
        <NavLink end to={overview.path} className={tabClass}>{overview.label}</NavLink>
        <NavLink end to={orders.path} className={tabClass}>{orders.label}</NavLink>
        <NavLink to={newOrder.path} className={tabClass}>{newOrder.label}</NavLink>
        <Link className="merchant-nav-tab" to={upload.path}>{upload.label}</Link>
        <details className="store-integrations">
          <summary>Connect your store</summary>
          <div>
            {integrations.map(section => (
              <NavLink key={section.path} to={section.path} className={tabClass}>
                {section.label}
              </NavLink>
            ))}
          </div>
        </details>
      </nav>
    </>
  )
}
