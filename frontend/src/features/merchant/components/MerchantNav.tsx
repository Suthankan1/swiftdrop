import { Link, NavLink } from 'react-router'

export function MerchantNav() {
  return (
    <nav className="merchant-sub-nav" aria-label="Merchant space sections">
      <NavLink
        end
        to="/merchant"
        className={({ isActive }) => `merchant-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Overview
      </NavLink>
      <NavLink
        end
        to="/merchant/orders"
        className={({ isActive }) => `merchant-nav-tab${isActive ? ' is-active' : ''}`}
      >
        My orders
      </NavLink>
      <NavLink
        to="/merchant/orders/new"
        className={({ isActive }) => `merchant-nav-tab${isActive ? ' is-active' : ''}`}
      >
        New Order
      </NavLink>
      <Link className="merchant-nav-tab" to="/merchant/orders?upload=1">Upload orders from a file</Link>
      <details className="store-integrations"><summary>Connect your store</summary><div>
      <NavLink
        to="/merchant/credentials"
        className={({ isActive }) => `merchant-nav-tab${isActive ? ' is-active' : ''}`}
      >
        API Credentials
      </NavLink>
      <NavLink
        to="/merchant/webhooks"
        className={({ isActive }) => `merchant-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Webhooks
      </NavLink>
      </div></details>
    </nav>
  )
}
