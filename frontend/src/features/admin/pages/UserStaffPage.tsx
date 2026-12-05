import { focusTaskHeading } from '../../../components/ui/focusTaskHeading'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, NavLink, useNavigate, useParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../../auth/context'
import { adminFailure, canRecover, canSuspend, createAdminManagementApi, isProfileId, provisionProblem, staffRoles, staffStatuses,
  type AdminManagementApi, type AdminPage, type AdminStaff, type ProvisionStaff, type StaffCommand, type StaffFilters } from '../api/userStaff'
import { useAdminCommand, useAdminQuery, type AdminScope } from '../hooks/useAdminManagement'
import { FirstStaffAssignment } from '../components/FirstStaffAssignment'
import type { AdminUser } from '../api/userStaff'
import { StaffConfirmation } from '../components/StaffConfirmation'
import { formatDateTime } from '../../customer/components/customerUiUtils'
import { Button } from '../../../components/ui/Button'
import { Badge as UiBadge } from '../../../components/ui/Badge'
import { BackButton } from '../../../components/ui/BackButton'

type Section = 'users' | 'staff' | 'detail'
export function UserStaffPage({ section, api }: { section: Section; api?: AdminManagementApi }) {
  const auth = useAuth()
  const { profileId } = useParams()
  const defaultApi = useMemo(() => createAdminManagementApi({ getAccessToken: auth.getAccessToken }), [auth.getAccessToken])
  if (auth.snapshot.status !== 'authenticated' || !auth.snapshot.roles.includes('ADMIN')) return <p role="alert">User and staff management requires an authenticated ADMIN session.</p>
  return <AdminWorkspace key={`${auth.snapshot.subject}:${auth.snapshot.roles.join(',')}`} section={section} id={profileId} api={api ?? defaultApi} />
}
function AdminWorkspace({ section, id, api }: { section: Section; id?: string; api: AdminManagementApi }) {
  const auth = useAuth(), cache = useQueryClient(), sessionId = useId()
  const subject = auth.snapshot.subject ?? ''
  const prefix = useMemo(() => ['private', 'admin-user-staff', subject, sessionId], [subject, sessionId])
  const [denied, setDenied] = useState<string | null>(null)
  useEffect(() => () => { void cache.cancelQueries({ queryKey: prefix }); cache.removeQueries({ queryKey: prefix }) }, [cache, prefix])
  const scope: AdminScope = { prefix, fail: async (error, signal) => {
    if (signal.aborted) return
    const failure = adminFailure(error)
    if (failure.kind === 'auth-required' || failure.kind === 'forbidden') {
      setDenied(failure.message)
      void cache.cancelQueries({ queryKey: prefix }); cache.removeQueries({ queryKey: prefix })
      if (failure.kind === 'auth-required') await auth.handleSessionExpiry()
    }
  } }
  return <div className="page-container admin-management">
    <div style={{ marginBottom: '16px' }}>
      <BackButton to="/admin" label="Back to administration" />
    </div>
    <header className="staff-heading"><p className="eyebrow">Admin space</p><h1 className="page-heading">{section === 'users' ? 'User management' : section === 'staff' ? 'Staff management' : 'Staff details'}</h1>
      <p className="muted">Manage Accounts business profiles and controlled staff access.</p></header>
    {denied ? <p role="alert">{denied}</p> : <>
      <nav className="admin-management-toolbar" aria-label="User and staff administration"><NavLink to="/admin/users">Users</NavLink><NavLink to="/admin/staff" end>Staff</NavLink></nav>
      {section === 'users' ? <Users api={api} scope={scope} /> : section === 'staff' ? <Staff api={api} scope={scope} /> : id && isProfileId(id) ? <StaffDetails key={id} id={id} api={api} scope={scope} /> : <p role="alert">Invalid staff profile ID.</p>}
    </>}
  </div>
}
function ReadError({ error, retry, busy }: { error: unknown; retry: () => void; busy: boolean }) {
  return <div role="alert"><p>{adminFailure(error).message}</p><Button variant="secondary" size="sm" disabled={busy} onClick={retry}>Retry read</Button></div>
}
function Pagination({ data, busy, change }: { data: AdminPage<unknown>; busy: boolean; change: (page: number) => void }) {
  return <nav className="admin-management-toolbar" aria-label="Result pages">
    <Button variant="secondary" size="sm" disabled={data.first || busy} onClick={() => change(data.page - 1)}>Previous page</Button>
    <span>Page {data.page + 1} · {data.totalPages} available pages · {data.totalElements} records</span>
    {data.page > 0 && data.page >= data.totalPages && <Button variant="secondary" size="sm" disabled={busy} onClick={() => change(0)}>Return to first page</Button>}
    <Button variant="secondary" size="sm" disabled={data.last || busy} onClick={() => change(data.page + 1)}>Next page</Button>
  </nav>
}
function Badge({ value }: { value: string }) {
  const isGood = value === 'ACTIVE' || value === 'COMPLETED' || value === 'CONFIRMED' || value === 'SUCCESS'
  const isWarn = value === 'PENDING_RETRY' || value === 'INACTIVE' || value === 'PENDING'
  const isDanger = value === 'SUSPENDED' || value === 'FAILED' || value === 'DENIED'
  const variant = isGood ? 'success' : isWarn ? 'warning' : isDanger ? 'danger' : 'neutral'
  return <UiBadge variant={variant} size="sm" pulse={isGood}>{value.replaceAll('_', ' ')}</UiBadge>
}
function Users({ api, scope }: { api: AdminManagementApi; scope: AdminScope }) {
  const [page, setPage] = useState(0)
  const [searchInput, setSearchInput] = useState(''), [search, setSearch] = useState('')
  const panelTrigger = useRef<HTMLButtonElement>(null)
  function restoreTrigger() { requestAnimationFrame(() => panelTrigger.current?.focus()) }
  const [selected, setSelected] = useState<AdminUser | null>(null)
  const [confirmUser, setConfirmUser] = useState<{ profileId: string; enabled: boolean; label: string } | null>(null)
  const [editUser, setEditUser] = useState<{ profileId: string; label: string; fullName: string; phoneNumber: string; originalName: string } | null>(null)
  const command = useAdminCommand(scope)
  const query = useAdminQuery(scope, ['users', page, search], signal => search ? api.users(page, signal, search) : api.users(page, signal))
  return <section aria-label="Accounts users" aria-busy={query.isFetching}>
    <div className="admin-management-toolbar"><h2>Accounts users</h2><Button variant="secondary" size="sm" disabled={query.isFetching} onClick={() => { void query.refetch() }}>Refresh users</Button></div>
    <form className="admin-management-toolbar" role="search" onSubmit={event => { event.preventDefault(); setPage(0); setSearch(searchInput.trim()) }}>
      <label htmlFor="admin-user-search">Search by name or email</label>
      <input id="admin-user-search" type="search" maxLength={100} value={searchInput} onChange={event => setSearchInput(event.target.value)} />
      <Button type="submit" variant="secondary" size="sm" disabled={query.isFetching}>Search</Button>
      {search && <Button type="button" variant="secondary" size="sm" onClick={() => { setSearchInput(''); setSearch(''); setPage(0) }}>Clear</Button>}
    </form>
    {command.feedback && <p role={command.feedback.error ? 'alert' : 'status'}>{command.feedback.text}</p>}
    {selected && api.firstAssignment && <FirstStaffAssignment key={selected.profileId} user={query.data?.content.find(row => row.profileId === selected.profileId) ?? selected} api={api.firstAssignment} scope={scope} refreshUser={() => { void query.refetch() }} close={() => { setSelected(null); restoreTrigger() }} />}
    {editUser && <form className="card admin-user-edit" aria-labelledby="admin-user-edit-heading" onSubmit={event => {
      event.preventDefault()
      const target = editUser
      const changes: { fullName?: string; phoneNumber?: string } = {}
      if (target.fullName.trim() !== target.originalName) changes.fullName = target.fullName
      if (target.phoneNumber.trim()) changes.phoneNumber = target.phoneNumber
      if (!api.updateUser || !Object.keys(changes).length) { setEditUser(null); return }
      void command.run(signal => api.updateUser!(target.profileId, changes, signal), undefined, () => { setEditUser(null); restoreTrigger() })
    }}>
      <h3 id="admin-user-edit-heading" tabIndex={-1} ref={focusTaskHeading}>Edit {editUser.label}</h3>
      <label htmlFor="admin-user-edit-name">Full name</label>
      <input id="admin-user-edit-name" maxLength={255} required value={editUser.fullName} disabled={command.pending}
        onChange={event => setEditUser({ ...editUser, fullName: event.target.value })} />
      <label htmlFor="admin-user-edit-phone">Phone number (leave empty to keep the current one)</label>
      <input id="admin-user-edit-phone" type="tel" maxLength={25} value={editUser.phoneNumber} disabled={command.pending}
        onChange={event => setEditUser({ ...editUser, phoneNumber: event.target.value })} />
      <p className="muted">Email is managed by the sign-in provider and cannot be changed here.</p>
      <Button type="button" variant="secondary" size="sm" disabled={command.pending} onClick={() => { setEditUser(null); restoreTrigger() }}>Cancel</Button>
      <Button type="submit" variant="primary" size="sm" disabled={command.pending || !editUser.fullName.trim()}>Save changes</Button>
    </form>}
    {confirmUser && <div role="alertdialog" aria-labelledby="admin-user-confirm" className="card">
      <p id="admin-user-confirm">{confirmUser.enabled ? 'Enable sign-in for' : 'Disable sign-in for'} <strong>{confirmUser.label}</strong>?{!confirmUser.enabled && ' Their active sessions will be ended.'}</p>
      <Button variant="secondary" size="sm" disabled={command.pending} onClick={() => setConfirmUser(null)}>Cancel</Button>
      <Button variant="primary" size="sm" disabled={command.pending || !api.setUserEnabled} onClick={() => {
        const target = confirmUser
        void command.run(signal => api.setUserEnabled!(target.profileId, target.enabled, signal), undefined, () => setConfirmUser(null))
      }}>{confirmUser.enabled ? 'Confirm enable' : 'Confirm disable'}</Button>
    </div>}
    {query.isFetching && <p role="status">Loading users…</p>}
    {query.isError && <ReadError error={query.error} busy={query.isFetching} retry={() => { void query.refetch() }} />}
    {query.data && !query.isError && <>
      {!query.data.content.length ? <p role="status">No users on this page.</p> : <div className="admin-management-scroll" tabIndex={0} role="region" aria-label="Scrollable users table"><table>
        <caption>Accounts user summaries</caption><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Created</th><th scope="col">Sign-in</th><th scope="col">Action</th></tr></thead>
        <tbody>{query.data.content.map(user => <tr key={user.profileId}><td>{user.fullName ?? 'Not provided'}<details><summary>Technical details</summary><p>Identity subject: <code>{user.keycloakSub}</code></p><p>Account profile ID: <code>{user.profileId}</code></p></details></td><td>{user.email ?? 'Not provided'}</td><td><time dateTime={user.createdAt}>{formatDateTime(user.createdAt)}</time></td>
          <td>{user.identityDeleted ? 'Deleted in sign-in provider' : user.enabled === true ? <Badge value="ACTIVE" /> : user.enabled === false ? <Badge value="SUSPENDED" /> : 'Not available right now'}</td>
          <td className="action-buttons-cell"><div className="table-actions">
            {user.staffProfileId && <Link to={`/admin/staff/${user.staffProfileId}`}>Staff details</Link>}
            {user.staffProfileId !== undefined && api.firstAssignment &&
                <Button variant="secondary" size="sm" disabled={selected !== null} onClick={event => { panelTrigger.current = event.currentTarget; setSelected(user) }}>{!user.staffProfileId && user.enabled && !user.identityDeleted ? 'Assign staff role' : 'Role history'}</Button>}
            {api.setUserEnabled && !user.identityDeleted && typeof user.enabled === 'boolean' && <Button variant="secondary" size="sm" disabled={command.pending}
              onClick={() => setConfirmUser({ profileId: user.profileId, enabled: !user.enabled, label: user.fullName ?? user.email ?? user.profileId })}>
              {user.enabled ? 'Disable' : 'Enable'}</Button>}
            {api.updateUser && <Button variant="secondary" size="sm" disabled={command.pending}
              onClick={event => { panelTrigger.current = event.currentTarget; setEditUser({ profileId: user.profileId, label: user.fullName ?? user.email ?? user.profileId, fullName: user.fullName ?? '', phoneNumber: '', originalName: user.fullName ?? '' }) }}>
              Edit</Button>}
          </div></td></tr>)}</tbody>
      </table></div>}
      <Pagination data={query.data} busy={query.isFetching} change={setPage} />
    </>}
  </section>
}
function Staff({ api, scope }: { api: AdminManagementApi; scope: AdminScope }) {
  const [page, setPage] = useState(0), [filters, setFilters] = useState<StaffFilters>({})
  const [role, setRole] = useState(''), [status, setStatus] = useState(''), [zone, setZone] = useState('')
  const query = useAdminQuery(scope, ['staff', page, filters], signal => api.staff(page, filters, signal))
  return <>
    <section aria-label="Staff directory" aria-busy={query.isFetching}>
      <div className="admin-management-toolbar"><h2>Staff directory</h2><Link className="button button-primary" to="/admin/users">Give a user staff access</Link><Button variant="secondary" size="sm" disabled={query.isFetching} onClick={() => { void query.refetch() }}>Refresh staff</Button></div>
      <form className="admin-management-filters" onSubmit={event => {
        event.preventDefault(); setPage(0)
        setFilters({ staffRole: staffRoles.find(value => value === role), businessStatus: staffStatuses.find(value => value === status), assignedZone: zone.trim() || undefined })
      }}>
        <label>Business role<select value={role} onChange={event => setRole(event.target.value)}><option value="">All roles</option>{staffRoles.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Business status<select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{staffStatuses.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Assigned zone (exact match)<input value={zone} maxLength={100} onChange={event => setZone(event.target.value)} /></label>
        <Button variant="primary" type="submit" disabled={query.isFetching}>Apply filters</Button>
      </form>
      <p className="muted">Staff summaries identify employees by staff ID. Names and identity synchronization state are not included; open details for recorded reconciliation outcomes.</p>
      {query.isFetching && <p role="status">Loading staff…</p>}
      {query.isError && <ReadError error={query.error} busy={query.isFetching} retry={() => { void query.refetch() }} />}
      {query.data && !query.isError && <>
        {!query.data.content.length ? <p role="status">No staff match these filters on this page.</p> : <div className="admin-management-scroll" tabIndex={0} role="region" aria-label="Scrollable staff table"><table>
          <caption>Staff business profiles</caption><thead><tr>{['Staff ID', 'Role', 'Department', 'Zone', 'Business status', 'Updated', 'Details'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{query.data.content.map(staff => <tr key={staff.profileId}><td>{staff.staffId}<details><summary>Profile ID</summary>{staff.profileId}</details></td><td>{staff.role}</td><td>{staff.department}</td><td>{staff.assignedZone ?? 'Not assigned'}</td><td><Badge value={staff.businessStatus} /></td><td><time dateTime={staff.updatedAt}>{formatDateTime(staff.updatedAt)}</time></td><td><Link to={`/admin/staff/${staff.profileId}`}>View {staff.staffId}</Link></td></tr>)}</tbody>
        </table></div>}
        <Pagination data={query.data} busy={query.isFetching} change={setPage} />
      </>}
    </section>
    <details><summary>Advanced staff setup</summary><ProvisionForm api={api} scope={scope} /></details>
  </>
}
const emptyProvision: ProvisionStaff = { keycloakSub: '', staffId: '', role: 'COURIER', department: '', assignedZone: null, accountProfileId: null }
function ProvisionForm({ api, scope }: { api: AdminManagementApi; scope: AdminScope }) {
  const [value, setValue] = useState<ProvisionStaff>(emptyProvision), [confirm, setConfirm] = useState<ProvisionStaff | null>(null), [problem, setProblem] = useState<string | null>(null)
  const command = useAdminCommand(scope), navigate = useNavigate(), formId = useId()
  return <section className="card" aria-labelledby={`${formId}-heading`}>
    <h2 id={`${formId}-heading`}>Provision staff business profile</h2>
    <p>For a registered user, <Link to="/admin/users">assign a staff role from Users</Link>. Accounts fills in the staff details.</p>
    <p>For manual provisioning, use an existing identity verified through the approved identity process. Accounts verifies the subject (or registered Account profile ID) and reconciles the selected approved role. This form does not create a login or handle credentials.</p>
    <form onSubmit={event => { event.preventDefault(); const error = provisionProblem(value); setProblem(error); if (!error && !command.pending) setConfirm({ ...value }) }}>
      <fieldset disabled={command.pending || confirm !== null} className="admin-management-filters"><legend>Staff binding</legend>
        {([{ name: 'keycloakSub', label: 'Existing identity subject', max: 255 }, { name: 'staffId', label: 'Staff ID', max: 50 }, { name: 'department', label: 'Department', max: 100 }, { name: 'assignedZone', label: 'Assigned zone (optional)', max: 100 }, { name: 'accountProfileId', label: 'Account profile ID (optional UUID)', max: 36 }] as const).map(field => <label key={field.name}>{field.label}<input required={['keycloakSub', 'staffId', 'department'].includes(field.name)} maxLength={field.max} value={value[field.name] ?? ''} onChange={event => setValue({ ...value, [field.name]: ['assignedZone', 'accountProfileId'].includes(field.name) ? event.target.value || null : event.target.value })} /></label>)}
        <label>Approved role<select value={value.role} onChange={event => { const role = staffRoles.find(item => item === event.target.value); if (role) setValue({ ...value, role }) }}>{staffRoles.map(role => <option key={role}>{role}</option>)}</select></label>
        <Button variant="primary" type="submit" disabled={command.pending || confirm !== null}>Review provisioning</Button>
      </fieldset>
    </form>
    {problem && <p role="alert">{problem}</p>}
    {command.feedback && <p role={command.feedback.error ? 'alert' : 'status'}>{command.feedback.text}</p>}
    {command.feedback?.error && <p>Refresh the staff directory before resubmitting. If a profile exists, open its identity audit for recovery. If no profile appears, ask the Accounts owner to inspect reconciliation for the submitted identity.</p>}
    {confirm && <StaffConfirmation title="Provision this staff profile?" pending={command.pending} onCancel={() => setConfirm(null)} onConfirm={() => {
      void command.run(signal => api.provision(confirm, signal), id => { setValue(emptyProvision); navigate(`/admin/staff/${id}`) }, () => setConfirm(null))
    }}><p>Staff <strong>{confirm.staffId}</strong> · identity {confirm.keycloakSub}</p><p>Role: {confirm.role} · Department: {confirm.department} · Zone: {confirm.assignedZone ?? 'Not assigned'}</p>{confirm.accountProfileId && <p>Account binding: {confirm.accountProfileId}</p>}</StaffConfirmation>}
  </section>
}
function StaffDetails({ id, api, scope }: { id: string; api: AdminManagementApi; scope: AdminScope }) {
  const query = useAdminQuery(scope, ['detail', id], signal => api.detail(id, signal))
  return <section aria-label="Staff business details" aria-busy={query.isFetching}>
    <div style={{ marginBottom: '16px' }}>
      <BackButton to="/admin/staff" label="Back to staff directory" />
    </div>
    <p><Button variant="secondary" size="sm" disabled={query.isFetching} onClick={() => { void query.refetch() }}>Refresh profile</Button></p>
    {query.isFetching && <p role="status">Loading staff details…</p>}
    {query.isError && <ReadError error={query.error} busy={query.isFetching} retry={() => { void query.refetch() }} />}
    {query.data && !query.isError && <StaffRecord staff={query.data} refreshing={query.isFetching} api={api} scope={scope} />}
  </section>
}
function StaffRecord({ staff, refreshing, api, scope }: { staff: AdminStaff; refreshing: boolean; api: AdminManagementApi; scope: AdminScope }) {
  const audit = useAdminQuery(scope, ['audit', staff.keycloakSub, staff.role], signal => api.audit(staff, signal))
  const command = useAdminCommand(scope)
  const [confirm, setConfirm] = useState<StaffCommand | null>(null)
  const busy = refreshing || audit.isFetching || command.pending
  const actionsAvailable = !busy && !audit.isError
  return <div className="card">
    <h2>{staff.staffId}</h2>
    <dl className="admin-management-fields"><dt>Staff profile ID</dt><dd>{staff.profileId}</dd><dt>Identity subject</dt><dd>{staff.keycloakSub}</dd><dt>Account profile</dt><dd>{staff.accountProfileId ?? 'Not linked'}</dd><dt>Role</dt><dd>{staff.role}</dd><dt>Department</dt><dd>{staff.department}</dd><dt>Assigned zone</dt><dd>{staff.assignedZone ?? 'Not assigned'}</dd><dt>Business status</dt><dd><Badge value={staff.businessStatus} /></dd><dt>Created</dt><dd>{formatDateTime(staff.createdAt)}</dd><dt>Updated</dt><dd>{formatDateTime(staff.updatedAt)}</dd></dl>
    <p>Business status and identity reconciliation are separate. A business profile alone does not confirm current identity synchronization.</p>
    <div className="admin-management-toolbar"><Button variant="secondary" size="sm" disabled={!actionsAvailable || !canSuspend(staff)} onClick={() => setConfirm({ action: 'suspend', staff })}>Suspend staff</Button><Button variant="secondary" size="sm" disabled={!actionsAvailable} onClick={() => setConfirm({ action: 'sync', staff })}>Synchronize identity role</Button></div>
    <p className="muted">Suspending staff access stops operational work. Disable sign-in in People to block access to the whole account.</p>
    {command.feedback && <p role={command.feedback.error ? 'alert' : 'status'}>{command.feedback.text}</p>}
    <details><summary>Role sync &amp; audit log</summary><div className="admin-management-toolbar"><h3>Identity reconciliation audit</h3><Button variant="secondary" size="sm" disabled={busy} onClick={() => { void audit.refetch() }}>Refresh audit</Button></div>
    {audit.isFetching && <p role="status">Loading identity audit…</p>}
    {audit.isError && <ReadError error={audit.error} busy={busy} retry={() => { void audit.refetch() }} />}
    {audit.data && !audit.isError && <>
      {audit.data.length === 0 ? <p>No staff reconciliation records returned. Identity synchronization is unknown.</p> : <>
        <p>Latest recorded identity outcome: <Badge value={audit.data[0]!.outcome} /></p>
        <ol className="admin-management-audit">{audit.data.map(entry => <li key={entry.id}>
          <p>{entry.action} · <Badge value={entry.outcome} /> · <time dateTime={entry.updatedAt}>{formatDateTime(entry.updatedAt)}</time></p><p>Audit ID: {entry.id} · Actor: {entry.initiatedBy} · Attempts: {entry.attemptCount}</p>
          {(entry.outcome === 'FAILED' || entry.outcome === 'DENIED') && <p>The identity operation did not complete successfully. Review the business profile before recovery.</p>}
          {entry.outcome === 'PENDING_RETRY' && <p>Identity reconciliation is pending. Business access must not be assumed active.</p>}
          {canRecover(entry) && <Button variant="secondary" size="sm" disabled={!actionsAvailable} onClick={() => setConfirm({ action: 'retry', staff, auditId: entry.id })}>Recover audit {entry.id}</Button>}
        </li>)}</ol>
      </>}
    </>}
    </details>
    {confirm && <StaffConfirmation title={confirm.action === 'suspend' ? 'Suspend this staff member?' : confirm.action === 'sync' ? 'Synchronize this staff identity?' : 'Recover this reconciliation?'} pending={command.pending} onCancel={() => setConfirm(null)} onConfirm={() => {
      if (!actionsAvailable || (confirm.action === 'suspend' && !canSuspend(staff))) return
      const value = { ...confirm, staff }
      void command.run(signal => api.command(value, signal), undefined, () => setConfirm(null))
    }}><p>Staff <strong>{staff.staffId}</strong> · profile {staff.profileId} · identity {staff.keycloakSub}</p><p>Role: {staff.role} · Current business status: {staff.businessStatus}</p><p>{confirm.action === 'suspend' ? 'Suspend business access and revoke the operational identity role.' : 'Re-read the current Accounts business state and reconcile the identity role. This does not activate an inactive profile.'}</p>{confirm.action === 'retry' && <p>Audit: {confirm.auditId}</p>}</StaffConfirmation>}
  </div>
}
