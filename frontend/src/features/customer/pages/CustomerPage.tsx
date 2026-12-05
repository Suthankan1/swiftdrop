import { Link, useInRouterContext } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../auth/context'
import { AccountsError, createAccountsApi } from '../api/accounts'
import { CustomerProfile, type ProfileState } from '../components/CustomerProfile'
import { CustomerNav } from '../components/CustomerNav'
import { CustomerDashboardCards } from '../components/CustomerDashboardCards'
import { Button } from '../../../components/ui/Button'
import type { createCustomerDashboardApi } from '../api/customerDashboard'

export interface CustomerPageProps {
  dashboardApiOverride?: ReturnType<typeof createCustomerDashboardApi>
}

export function CustomerPage({ dashboardApiOverride }: CustomerPageProps = {}) {
  const auth = useAuth()
  const inRouter = useInRouterContext()
  const subject = auth.snapshot.subject
  const query = useQuery({
    queryKey: ['private', 'profile', subject],
    enabled: auth.snapshot.status === 'authenticated' && auth.snapshot.roles.includes('CUSTOMER'),
    queryFn: async ({ signal }) => {
      const api = createAccountsApi({ getAccessToken: auth.getAccessToken, fetch: auth.profileFetch })
      const profile = await api.getCurrentUser(signal)
      if (signal.aborted || profile.keycloakSub !== subject) throw new AccountsError('forbidden')
      return profile
    },
    gcTime: 0,
  })
  let state: ProfileState = { status: 'auth-required' }
  if (auth.snapshot.status === 'authenticated') {
    if (!auth.snapshot.roles.includes('CUSTOMER')) state = { status: 'forbidden' }
    else if (query.isPending) state = { status: 'loading' }
    else if (query.error) state = { status: query.error instanceof AccountsError && query.error.kind === 'forbidden' ? 'forbidden' : 'unavailable' }
    else if (query.data?.keycloakSub === subject) state = { status: 'ready', profile: query.data }
  }
  return <div className="page-container customer-page">
    <header className="page-heading"><p className="eyebrow">Customer space</p><h1>My deliveries</h1>
      <p className="muted">Book a parcel or follow a delivery you have already sent.</p></header>
    <div className="action-button-group">
      {inRouter ? <>
        <Link to="/customer/quote" className="button button-primary">Send a parcel</Link>
        <Link to="/customer/history" className="button button-secondary">My deliveries</Link>
      </> : <>
        <a href="/customer/quote" className="button button-primary">Send a parcel</a>
        <a href="/customer/history" className="button button-secondary">My deliveries</a>
      </>}
    </div>
    <CustomerNav />
    {state.status === 'ready' && (
      <CustomerDashboardCards key={auth.snapshot.subject} apiOverride={dashboardApiOverride} />
    )}
    <div className="profile-grid" style={{ marginTop: '24px' }}><CustomerProfile state={state} onProfileUpdated={() => { void query.refetch() }} />
      <aside className="card customer-note" aria-labelledby="customer-note-heading"><h2 id="customer-note-heading">Business shipping</h2>
        <p className="muted" style={{ lineHeight: 1.6, marginBottom: '16px' }}>Register a business to manage store orders.</p>
        <div className="customer-quick-actions" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {inRouter ? (
            <Link to="/merchant/enroll" className="button button-tonal" style={{ justifyContent: 'center' }}>Register a business</Link>
          ) : (
            <a href="/merchant/enroll" className="button button-tonal" style={{ justifyContent: 'center' }}>Register a business</a>
          )}
        </div>
        {query.isError && (
          <div style={{ marginTop: '16px' }}>
            <Button variant="primary" size="sm" onClick={() => { void query.refetch() }}>Retry profile</Button>
          </div>
        )}
      </aside></div>
  </div>
}
