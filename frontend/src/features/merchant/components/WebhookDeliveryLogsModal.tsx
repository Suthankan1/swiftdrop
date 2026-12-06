import { useEffect, useRef, useState } from 'react'
import { useMerchantDialog } from './useMerchantDialog'
import type {
  WebhookDeliveryItem,
  WebhookDeliveryLogListResponse,
  WebhookDeliveryStatus,
  WebhookSubscription,
} from '../api/webhookContracts'
import { Button } from '../../../components/ui/Button'

interface WebhookDeliveryLogsModalProps {
  subscription: WebhookSubscription
  onClose: () => void
  fetchDeliveries: (subscriptionId: string, page: number, size: number, signal?: AbortSignal) => Promise<WebhookDeliveryLogListResponse>
}

const deliveryPageSize = 20

function lastAttemptLabel(item: WebhookDeliveryItem) {
  // Older responses substitute the job creation time when no attempt exists.
  const timestamp = item.latestAttemptAt === undefined && item.attemptCount > 0
    ? item.lastAttemptAt
    : item.latestAttemptAt
  if (timestamp == null) return 'Not attempted'
  const attempt = new Date(timestamp)
  return Number.isNaN(attempt.getTime())
    ? timestamp
    : attempt.toLocaleString('en-GB', { timeZone: 'UTC' })
}

export function WebhookDeliveryLogsModal({
  subscription,
  onClose,
  fetchDeliveries,
}: WebhookDeliveryLogsModalProps) {
  const dialog = useMerchantDialog(true, onClose)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<WebhookDeliveryLogListResponse>({ totalElements: 0, deliveries: [] })
  const [page, setPage] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { deliveries, totalElements } = result
  const totalPages = Math.max(1, Math.ceil(totalElements / deliveryPageSize))
  const hasPrevious = page > 0
  const hasNext = page + 1 < totalPages

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    async function loadLogs() {
      setLoading(true)
      setError(null)
      try {
        const response = await fetchDeliveries(subscription.subscriptionId, page, deliveryPageSize, controller.signal)
        if (!active) return

        const lastPage = Math.max(0, Math.ceil(response.totalElements / deliveryPageSize) - 1)
        if (page > lastPage) {
          setPage(lastPage)
          return
        }
        setResult(response)
      } catch {
        if (active) {
          setError('Delivery logs could not be retrieved. Please retry.')
        }
      }
      if (active) setLoading(false)
    }

    void loadLogs()

    return () => {
      active = false
      controller.abort()
    }
  }, [subscription.subscriptionId, fetchDeliveries, page, attempt])

  function goToPage(nextPage: number) {
    if (loading || nextPage < 0 || nextPage >= totalPages) return
    setLoading(true)
    setPage(nextPage)
  }

  function retryLoading() {
    if (loading) return
    headingRef.current?.focus()
    setLoading(true)
    setAttempt(value => value + 1)
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  function getStatusPillClass(status: WebhookDeliveryStatus) {
    switch (status) {
      case 'SUCCESS':
        return 'status-pill status-pill-success'
      case 'FAILED':
        return 'status-pill status-pill-failed'
      case 'EXHAUSTED':
        return 'status-pill status-pill-exhausted'
      case 'PENDING':
        return 'status-pill status-pill-pending'
      case 'PROCESSING':
        return 'status-pill status-pill-processing'
      default:
        return 'status-pill'
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div
        className="modal-panel modal-panel-wide"
        role="dialog"
        ref={dialog}
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="delivery-logs-title"
      >
        <div className="modal-header">
          <div>
            <span className="badge">Audit Trail</span>
            <h3 id="delivery-logs-title" className="section-heading" ref={headingRef} tabIndex={-1}>Webhook Delivery Logs</h3>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close logs dialog"
          >
            ×
          </button>
        </div>

        <p className="muted logs-subtitle">
          Execution outcome and retry history for destination: <code>{subscription.httpsUrl}</code>
        </p>

        {loading && (
          <div className="logs-loading-state" role="status" aria-live="polite">
            <span className="loading-indicator" aria-hidden="true" />
            <p className="muted">Retrieving delivery logs from Communications Service...</p>
          </div>
        )}

        {error && (
          <div className="form-error-banner" role="alert">
            <p><strong>Failed to load delivery logs:</strong> {error}</p>
            <Button
              variant="secondary"
              disabled={loading}
              onClick={retryLoading}
            >
              Retry Loading
            </Button>
          </div>
        )}

        {!loading && !error && deliveries.length === 0 && (
          <div className="logs-empty-state">
            <h4>No delivery records found</h4>
            <p className="muted">
              Delivery records are generated when parcel status transition events (e.g., PICKED_UP, DELIVERED) trigger an asynchronous dispatch attempt to this endpoint.
            </p>
          </div>
        )}

        {!loading && !error && deliveries.length > 0 && (
          <div className="delivery-table-wrapper">
            <table className="delivery-log-table">
              <thead>
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">HTTP Code</th>
                  <th scope="col">Latency</th>
                  <th scope="col">Last Attempt (UTC)</th>
                  <th scope="col">Error / Summary</th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((item) => {
                  return (
                    <tr key={item.deliveryId}>
                      <td>
                        <span className={getStatusPillClass(item.status)}>{item.status}</span>
                      </td>
                      <td>{item.attemptCount}</td>
                      <td>
                        {item.lastHttpStatusCode ? (
                          <code>{item.lastHttpStatusCode}</code>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {item.lastResponseTimeMs != null ? (
                          `${item.lastResponseTimeMs} ms`
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>{lastAttemptLabel(item)}</td>
                      <td>
                        {item.errorSummary ? (
                          <span className="log-error-text">{item.errorSummary}</span>
                        ) : (
                          <span className="muted">None</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <nav className="pagination-controls-row" aria-label="Webhook delivery history pagination">
            <span className="pagination-info muted" aria-live="polite">
              Page {page + 1} of {totalPages} · {totalElements} records
            </span>
            <div className="pagination-buttons">
              <Button variant="secondary" size="sm" aria-disabled={!hasPrevious || loading} onClick={() => goToPage(page - 1)}>
                Previous page
              </Button>
              <Button variant="secondary" size="sm" aria-disabled={!hasNext || loading} onClick={() => goToPage(page + 1)}>
                Next page
              </Button>
            </div>
          </nav>
        )}

        <div className="logs-security-footer">
          <p className="muted">
            <em>Privacy Note:</em> Response contents are private. The log shows queued jobs and the latest delivery outcome.
          </p>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  )
}
