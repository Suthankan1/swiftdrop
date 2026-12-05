import type { AssignmentAuditEntry } from '../api/dispatcherContracts'
import { Badge } from '../../../components/ui/Badge'
import { actorLabel, courierLabel, formatHistoryDate, reasonLabel, type CourierDirectory } from './historyLabels'

interface AssignmentHistoryTimelineProps {
  history: AssignmentAuditEntry[]
  isLoading?: boolean
  error?: string | null
  onRetry?: () => void
  courierDirectory?: CourierDirectory
  currentSubject?: string | null
}

function getActionBadgeVariant(action: string): 'primary' | 'success' | 'danger' | 'neutral' {
  switch (action) {
    case 'ASSIGNED':
      return 'primary'
    case 'REASSIGNED':
      return 'neutral'
    case 'CLOSED':
      return 'success'
    case 'TERMINATED':
      return 'danger'
    default:
      return 'neutral'
  }
}

export function AssignmentHistoryTimeline({
  history,
  isLoading,
  error,
  onRetry,
  courierDirectory,
  currentSubject,
}: AssignmentHistoryTimelineProps) {
  if (isLoading) {
    return (
      <div style={{ padding: '16px 20px', fontSize: '0.9rem' }} className="muted" role="status">
        Loading assignment history...
      </div>
    )
  }

  if (error) {
    return (
      <div style={{ padding: '16px 20px' }}>
        <p style={{ color: 'var(--color-danger, #dc2626)', margin: '0 0 8px 0', fontSize: '0.9rem' }}>
          {error || 'Unable to load history. Please try again.'}
        </p>
        {onRetry && (
          <button
            type="button"
            className="button button-secondary button-sm"
            onClick={onRetry}
          >
            Retry
          </button>
        )}
      </div>
    )
  }

  if (!history || history.length === 0) {
    return (
      <div style={{ padding: '16px 20px', fontSize: '0.9rem' }} className="muted">
        No assignment records are available for this parcel.
      </div>
    )
  }

  return (
    <div style={{ padding: '14px 18px', background: 'rgba(0, 0, 0, 0.015)', borderRadius: '8px' }}>
      <h4 style={{ margin: '0 0 12px 0', fontSize: '0.85rem', color: 'var(--color-heading, #1e3a29)', fontWeight: 600 }}>
        Courier Assignment Audit Timeline (Chronological)
      </h4>
      <div
        style={{
          position: 'relative',
          paddingLeft: '24px',
          borderLeft: '2px solid var(--sd-border, #d2dec8)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        {history.map((entry, idx) => (
          <div
            key={entry.auditId || `${entry.assignmentId}-${idx}`}
            style={{ position: 'relative' }}
          >
            {/* Timeline bullet dot */}
            <div
              style={{
                position: 'absolute',
                left: '-31px',
                top: '4px',
                width: '12px',
                height: '12px',
                borderRadius: '50%',
                backgroundColor: '#1e3a29',
                border: '2px solid #fff',
                boxShadow: '0 0 0 1px #1e3a29',
              }}
              aria-hidden="true"
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <Badge variant={getActionBadgeVariant(entry.action)} size="sm">
                {entry.action}
              </Badge>
              <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                {courierLabel(entry.courierSub, courierDirectory)}
              </span>
              {entry.previousCourierSub && (
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  (previously {courierLabel(entry.previousCourierSub, courierDirectory)})
                </span>
              )}
              <span style={{ fontSize: '0.78rem', color: 'var(--color-muted)' }}>
                {formatHistoryDate(entry.occurredAt)}
              </span>
            </div>

            <div style={{ marginTop: '4px', fontSize: '0.82rem', color: '#4b5563' }}>
              <span>
                <strong>By:</strong> {actorLabel(entry.actorSub, entry.actorRole, currentSubject)}
              </span>
              {entry.reason && (
                <span style={{ marginLeft: '12px' }}>
                  <strong>Reason:</strong> {reasonLabel(entry.reason)}
                </span>
              )}
            </div>

            <details style={{ marginTop: '4px', fontSize: '0.75rem', color: 'var(--color-muted)' }}>
              <summary style={{ cursor: 'pointer' }}>Technical details</summary>
              <div style={{ marginTop: '4px', fontFamily: 'monospace', wordBreak: 'break-all' }}>
                <div>Assignment ID: {entry.assignmentId}</div>
                <div>Courier ID: {entry.courierSub}</div>
                <div>Actor ID: {entry.actorSub}</div>
                {entry.parcelVersion !== null && <div>Parcel version: {entry.parcelVersion}</div>}
              </div>
            </details>
          </div>
        ))}
      </div>
    </div>
  )
}
