import { NavLink, useInRouterContext } from 'react-router'

export function CustomerNav() {
  const inRouter = useInRouterContext()

  if (!inRouter) {
    return (
      <nav className="customer-sub-nav" aria-label="Customer space sections">
        <a href="/customer" className="customer-nav-tab is-active">
          Overview
        </a>
        <a href="/customer/quote" className="customer-nav-tab">
          Send a parcel
        </a>
        <a href="/customer/active" className="customer-nav-tab">
          Active Deliveries
        </a>
        <a href="/customer/completed" className="customer-nav-tab">
          Finished deliveries
        </a>
        <a href="/customer/history" className="customer-nav-tab">
          Delivery history
        </a>
      </nav>
    )
  }

  return (
    <nav className="customer-sub-nav" aria-label="Customer space sections">
      <NavLink
        end
        to="/customer"
        className={({ isActive }) => `customer-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Overview
      </NavLink>
      <NavLink
        to="/customer/quote"
        className={({ isActive }) => `customer-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Send a parcel
      </NavLink>
      <NavLink
        to="/customer/active"
        className={({ isActive }) => `customer-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Active Deliveries
      </NavLink>
      <NavLink
        to="/customer/completed"
        className={({ isActive }) => `customer-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Finished deliveries
      </NavLink>
      <NavLink
        to="/customer/history"
        className={({ isActive }) => `customer-nav-tab${isActive ? ' is-active' : ''}`}
      >
        Delivery history
      </NavLink>
    </nav>
  )
}
