import { focusTaskHeading } from '../../../components/ui/focusTaskHeading'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '../../../components/ui/Button'
import { staffRoles, type AdminUser, type AssignmentAudit, type FirstAssignmentApi, type StaffRole } from '../api/userStaff'
import { useAdminCommand, useAdminQuery, type AdminScope } from '../hooks/useAdminManagement'
import { StaffConfirmation } from './StaffConfirmation'

function CourierZones({ api, scope, value, change }: {
  api: FirstAssignmentApi; scope: AdminScope; value: string; change: (zone: string) => void
}) {
  const zones = useAdminQuery(scope, ['courier-zone-options'], signal => api.zones(signal))
  return <>
    <label>Courier zone (optional)<select value={value} onChange={event => change(event.target.value)}>
      <option value="">Unassigned</option>
      {zones.data?.map(zone => <option key={zone.zoneCode} value={zone.zoneCode}>{zone.name}</option>)}
    </select></label>
    <p>An unassigned courier appears in the all-zones list and is excluded from zone-filtered dispatcher searches.</p>
    {zones.isError && <p role="status">Zone list unavailable. You can assign without a zone or <button type="button" onClick={() => void zones.refetch()}>retry the zone list</button>.</p>}
  </>
}

export function FirstStaffAssignment({ user, api, scope, refreshUser, close }: {
  user: AdminUser; api: FirstAssignmentApi; scope: AdminScope; refreshUser: () => void; close: () => void
}) {
  const [role, setRole] = useState<StaffRole | ''>(''), [zone, setZone] = useState('')
  const [review, setReview] = useState(false), [recover, setRecover] = useState<AssignmentAudit | null>(null)
  const history = useAdminQuery(scope, ['assignment-history', user.profileId], signal => api.history(user, signal))
  const command = useAdminCommand(scope), navigate = useNavigate()
  const canAssign = !user.staffProfileId && user.enabled === true && !user.identityDeleted
  const label = user.fullName || user.email || user.profileId
  const unresolved = history.data?.find(entry => entry.outcome === 'PENDING_RETRY')
  return <section className="card" aria-label="Assign staff role">
    <h3 tabIndex={-1} ref={focusTaskHeading}>{canAssign ? 'Assign staff role to' : 'Assignment history for'} {label}</h3>
    {user.email && user.email !== label && <p>{user.email}</p>}
    {command.feedback?.kind && ['unavailable', 'invalid-response', 'pending', 'unconfirmed'].includes(command.feedback.kind) &&
      <h4>Assignment unconfirmed</h4>}
    {command.feedback && <p role={command.feedback.error ? 'alert' : 'status'}>{command.feedback.text}</p>}
    <fieldset disabled={command.pending || review || !!recover}>
      {canAssign && <>
        <label>Staff role<select value={role} onChange={event => {
          setRole(staffRoles.find(item => item === event.target.value) ?? ''); setZone('')
        }}>
          <option value="">Choose a role</option>{staffRoles.map(item => <option key={item}>{item}</option>)}
        </select></label>
        {role && <p>{{ COURIER: 'Handles assigned deliveries.', DISPATCHER: 'Assigns parcels to couriers.', ADMIN: 'Manages staff, merchants, prices, and reports.' }[role]}</p>}
        {role === 'COURIER' && <CourierZones api={api} scope={scope} value={zone} change={setZone} />}
        <Button variant="primary" disabled={!role || !history.isSuccess || history.isFetching || !!unresolved}
          onClick={() => setReview(true)}>Review assignment</Button>
      </>}
      <Button variant="secondary" onClick={close}>Close</Button>
      <Button variant="secondary" disabled={history.isFetching} onClick={() => { refreshUser(); void history.refetch() }}>Refresh user and assignment audit</Button>
      {history.isError && <p role="alert">Assignment history unavailable. Refresh the audit before continuing.</p>}
      {history.data?.map(entry => <p key={entry.id}>{entry.role} · {entry.outcome.replaceAll('_', ' ')}</p>)}
      {unresolved && <Button variant="secondary" onClick={() => setRecover(unresolved)}>Review recovery</Button>}
    </fieldset>
    {review && role && <StaffConfirmation title="Confirm staff assignment?" pending={command.pending}
      onCancel={() => setReview(false)} onConfirm={() => void command.run(
        signal => api.assign(user, role, zone || null, signal),
        id => navigate(`/admin/staff/${id}`), () => setReview(false))}>
      <p>{label} will receive <strong>{role}</strong> access.{role === 'COURIER' && ` Zone: ${zone || 'Unassigned'}.`}</p>
      <p>This switches their account from default customer access to staff access. Any separately granted customer access stays. Ask them to sign out and sign back in.</p>
    </StaffConfirmation>}
    {recover && <StaffConfirmation title="Reconcile this assignment?" pending={command.pending}
      onCancel={() => setRecover(null)} onConfirm={() => void command.run(
        signal => api.recover(user, recover, signal), undefined, () => setRecover(null))}>
      <p>Accounts will check the recorded {recover.role} assignment for {label} and remove an uncommitted grant or finish a valid assignment.</p>
    </StaffConfirmation>}
  </section>
}
