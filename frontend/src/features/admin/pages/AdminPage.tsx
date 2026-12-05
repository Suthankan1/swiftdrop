import { useAuth } from '../../../auth/context'
import { Link } from 'react-router'
import { Button } from '../../../components/ui/Button'
import { StaffProfile } from '../../staff/components/StaffProfile'
import { useStaffProfile } from '../../staff/hooks/useStaffProfile'

export function AdminPage() {
  const auth = useAuth()
  const { state, query, refetch } = useStaffProfile('ADMIN')

  return (
    <div className="page-container staff-page admin-page">
      <header className="staff-heading">
        <p className="eyebrow">Admin space</p>
        <h1 className="page-heading">Administration workspace</h1>
        <p className="muted">
          Choose a task to get started.
        </p>
      </header>
      {auth.snapshot.status === 'authenticated' && auth.snapshot.roles.includes('ADMIN') && <nav className="admin-task-grid" aria-label="Administration tasks">
        {([
          ['/admin/merchants', 'Review merchant applications'], ['/admin/users', 'Give a user staff access'],
          ['/dispatcher', 'Assign parcels'], ['/admin/pricing', 'Manage zones and prices'],
          ['/admin/reports', 'View reports'], ['/admin/staff', 'Manage staff profiles'],
        ] as const).map(([to, label]) => <Link key={to} className="button button-tonal" to={to}>{label}</Link>)}
      </nav>}
      <div className="profile-grid">
        <StaffProfile state={state} onRetry={() => { void refetch() }} />
        <aside className="card staff-note admin-policy" aria-labelledby="admin-policy-heading">
          <h2 className="section-heading" id="admin-policy-heading">Access with accountability</h2>
          <p className="muted">
            Staff access is provisioned by an authorized administrator. Signing in does not grant unrestricted access to business records.
          </p>
          {query.isError && (
            <div className="profile-card-actions">
              <Button
                variant="secondary"
                type="button"
                onClick={() => { void refetch() }}
              >
                Retry profile
              </Button>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
