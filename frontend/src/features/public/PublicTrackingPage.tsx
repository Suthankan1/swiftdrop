import { useEffect, useState } from 'react'
import { Navigate, useParams, useNavigate, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { createDeliveryApi, DeliveryError, isValidTrackingNumber } from '../customer/api/delivery'
import type { PublicTrackingResponse } from '../customer/api/deliveryContracts'
import { formatDateTime, getStatusPresentation, LIFECYCLE_STEPS } from '../customer/components/customerUiUtils'
import { usePublicTrackingStream } from '../customer/hooks/usePublicTrackingStream'

function safeDateTime(isoString: string): string {
  try {
    const timestamp = Date.parse(isoString)
    if (Number.isNaN(timestamp)) return 'Date unavailable'
    return formatDateTime(isoString)
  } catch {
    return 'Date unavailable'
  }
}

export function PublicTrackingPage() {
  const { trackingNumber: routeParam } = useParams<{ trackingNumber?: string }>()
  const [searchParams] = useSearchParams()
  const queryTrackingNumber = searchParams.get('trackingNumber')?.trim()
  // Older links used ?trackingNumber=; send them to the canonical /tracking/:trackingNumber route.
  if (!routeParam && queryTrackingNumber) {
    return <Navigate to={`/tracking/${encodeURIComponent(queryTrackingNumber)}`} replace />
  }
  return <PublicTrackingView routeTrackingNumber={routeParam} />
}

function PublicTrackingView({ routeTrackingNumber }: { routeTrackingNumber?: string }) {
  const navigate = useNavigate()
  const [searchInput, setSearchInput] = useState(routeTrackingNumber || '')
  const [prevRouteTrackingNumber, setPrevRouteTrackingNumber] = useState(routeTrackingNumber)
  const [formError, setFormError] = useState<string | null>(null)
  const [copyFailed, setCopyFailed] = useState(false)
  const [copied, setCopied] = useState(false)

  if (routeTrackingNumber !== prevRouteTrackingNumber) {
    setPrevRouteTrackingNumber(routeTrackingNumber)
    setCopyFailed(false)
    setCopied(false)
    setSearchInput(routeTrackingNumber || '')
    setFormError(null)
  }

  // Set privacy search indexing restrictions
  useEffect(() => {
    let metaRobots = document.querySelector('meta[name="robots"]')
    let created = false
    if (!metaRobots) {
      metaRobots = document.createElement('meta')
      metaRobots.setAttribute('name', 'robots')
      document.head.appendChild(metaRobots)
      created = true
    }
    metaRobots.setAttribute('content', 'noindex, nofollow')

    return () => {
      if (created && metaRobots?.parentNode) {
        metaRobots.parentNode.removeChild(metaRobots)
      }
    }
  }, [])

  const activeTrackingNumber = routeTrackingNumber ? routeTrackingNumber.trim().toUpperCase() : null
  const deliveryApi = createDeliveryApi()

  const trackingQuery = useQuery({
    queryKey: ['public', 'tracking', activeTrackingNumber],
    enabled: !!activeTrackingNumber,
    queryFn: async ({ signal }) => {
      if (!activeTrackingNumber) {
        throw new DeliveryError('not-found', 'No tracking number provided.', undefined, 404)
      }
      if (!isValidTrackingNumber(activeTrackingNumber)) {
        throw new DeliveryError(
          'validation-error',
          'Enter a valid SwiftDrop tracking number (format: SWD-YYYYMMDD-XXXX).',
          undefined,
          400,
        )
      }
      return deliveryApi.getTracking(activeTrackingNumber, signal)
    },
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: false,
  })

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = searchInput.trim().toUpperCase()
    if (!trimmed) {
      setFormError('Please enter a tracking reference.')
      return
    }
    if (!isValidTrackingNumber(trimmed)) {
      setFormError('Enter a valid SwiftDrop tracking number (format: SWD-YYYYMMDD-XXXX).')
      return
    }
    setFormError(null)
    navigate(`/tracking/${encodeURIComponent(trimmed)}`)
  }

  async function handleCopy(text: string) {
    setCopyFailed(false)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopyFailed(true)
      setCopied(false)
    }
  }

  const { tracking: streamTracking, streamState } = usePublicTrackingStream({
    trackingNumber: activeTrackingNumber,
    enabled: !!activeTrackingNumber && !!trackingQuery.data,
    initialTracking: trackingQuery.data,
    reconcileRest: async (signal) => {
      if (!activeTrackingNumber) return null
      return deliveryApi.getTracking(activeTrackingNumber, signal)
    },
  })

  const tracking: PublicTrackingResponse | undefined = streamTracking ?? trackingQuery.data
  const activeStatus = tracking?.currentStatus || 'CREATED'
  const latestEvent = tracking?.timeline.reduce<string | undefined>((latest, event) =>
    Number.isFinite(Date.parse(event.occurredAt)) && (!latest || Date.parse(event.occurredAt) > Date.parse(latest)) ? event.occurredAt : latest, undefined)
  const presentation = getStatusPresentation(activeStatus)

  return (
    <div className="page-container public-tracking-page">
      <header className="page-heading">
        <p className="eyebrow">Public parcel tracking</p>
        <h1>Track a parcel</h1>
        <p className="muted">
          See where your parcel is in its delivery journey.
        </p>
      </header>

      {/* Tracking Search Input Card */}
      <section className="card tracking-lookup-card" aria-labelledby="public-lookup-heading">
        <div className="lookup-header">
          <h2 id="public-lookup-heading">Find your parcel</h2>
          <p className="muted small-note">
            Enter your SwiftDrop tracking number (format: SWD-YYYYMMDD-XXXX).
          </p>
        </div>
        <form onSubmit={handleSearchSubmit} className="lookup-form" role="search" noValidate>
          <div className="lookup-input-group">
            <label htmlFor="tracking-lookup-input" className="field-label">
              Tracking number
            </label>
            <input
              id="tracking-lookup-input"
              type="text"
              className={`lookup-input ${formError ? 'has-error' : ''}`}
              placeholder="e.g. SWD-20261023-A1B2C3"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value)
                if (formError) setFormError(null)
              }}
              aria-label="Tracking number"
              aria-invalid={formError ? 'true' : 'false'}
              aria-describedby={formError ? 'tracking-lookup-error' : undefined}
              autoComplete="off"
              spellCheck="false"
              maxLength={32}
            />
            {formError && (
              <p id="tracking-lookup-error" className="input-error-msg" role="alert">
                {formError}
              </p>
            )}
          </div>
          <Button
            type="submit"
            variant="primary"
            className="lookup-submit"
            disabled={trackingQuery.isFetching}
            isLoading={trackingQuery.isFetching}
            loadingText="Locating..."
          >
            Track Parcel
          </Button>
        </form>
      </section>

      {/* Loading State */}
      {trackingQuery.isPending && activeTrackingNumber && (
        <div className="card loading-history-card" role="status" aria-live="polite" aria-busy="true">
          <span className="btn-spinner large" aria-hidden="true" />
          <p>Retrieving verified transit milestones for {activeTrackingNumber}...</p>
        </div>
      )}

      {/* Error / Safe Disclosure State */}
      {trackingQuery.isError && (
        <div className="card state-panel state-panel-error" role="alert">
          <h3>Unable to Track Shipment</h3>
          <p>
            {trackingQuery.error instanceof DeliveryError &&
            (trackingQuery.error.statusCode === 404 || trackingQuery.error.kind === 'not-found')
              ? `Tracking reference '${activeTrackingNumber}' was not found. Please verify the number and try again.`
              : trackingQuery.error instanceof DeliveryError && trackingQuery.error.statusCode === 429
              ? 'Too many tracking requests from this network. Please wait a moment and try again.'
              : trackingQuery.error instanceof DeliveryError && trackingQuery.error.kind === 'validation-error'
              ? 'Enter a valid SwiftDrop tracking number (format: SWD-YYYYMMDD-XXXX).'
              : trackingQuery.error instanceof DeliveryError && trackingQuery.error.kind === 'invalid-response'
              ? 'Tracking information is temporarily unavailable due to an unexpected response format. Please try again later.'
              : trackingQuery.error instanceof DeliveryError && trackingQuery.error.kind === 'unavailable'
              ? 'Tracking service is temporarily unavailable. Please retry in a few moments.'
              : trackingQuery.error.message || 'An error occurred while tracking the shipment.'}
          </p>
          {trackingQuery.error instanceof DeliveryError &&
            trackingQuery.error.statusCode !== 404 &&
            trackingQuery.error.statusCode !== 429 &&
            trackingQuery.error.kind !== 'validation-error' && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="retry-btn"
                onClick={() => trackingQuery.refetch()}
              >
                Retry
              </Button>
            )}
        </div>
      )}

      {/* Successful Tracking Milestones */}
      {tracking && (
        <section className="tracking-results-section" aria-labelledby="tracking-details-heading">
          {/* Status Header Strip */}
          <div className="tracking-status-banner">
            <div className="status-summary-group">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <Badge
                  variant={
                    tracking.currentStatus === 'DELIVERED'
                      ? 'success'
                      : tracking.currentStatus === 'FAILED'
                      ? 'danger'
                      : tracking.currentStatus === 'IN_TRANSIT' || tracking.currentStatus === 'OUT_FOR_DELIVERY'
                      ? 'primary'
                      : 'neutral'
                  }
                  pulse={streamState.status === 'connected'}
                >
                  {presentation.label}
                </Badge>
                {streamState.status === 'connected' && (
                  <span className="live-stream-chip" title="Live stream active" aria-label="Live updates active">
                    ● Live updates on
                  </span>
                )}
                {streamState.status === 'reconnecting' && (
                  <span className="live-stream-chip reconnecting" title="Reconnecting to real-time stream...">
                    Reconnecting...
                  </span>
                )}
                {!streamState.isOffline && ['disconnected', 'error'].includes(streamState.status) && <span>Last known update</span>}
                {streamState.isOffline && (
                  <span className="live-stream-chip offline" title="Network offline">
                    Last known update · Offline
                  </span>
                )}
              </div>
              <h2 id="tracking-details-heading" className="monospace tracking-number-heading">
                {tracking.trackingNumber}
              </h2>
              {latestEvent && <p>Latest update · <time dateTime={latestEvent}>{safeDateTime(latestEvent)}</time></p>}
              <p className="muted banner-description">{presentation.description}</p>
            </div>

            {copyFailed && <p role="status">Select the tracking number and copy it manually.</p>}
            <div className="tracking-status-banner-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="copy-tracking-btn"
                onClick={() => handleCopy(tracking.trackingNumber)}
                aria-label={copied ? 'Reference copied' : 'Copy tracking reference'}
              >
                {copied ? '✓ Copied' : 'Copy reference'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="refresh-tracking-btn"
                onClick={() => trackingQuery.refetch()}
                disabled={trackingQuery.isFetching}
                aria-label="Refresh tracking details"
              >
                {trackingQuery.isFetching ? 'Refreshing...' : '↻ Refresh'}
              </Button>
            </div>
          </div>

          <ol className="delivery-progress" aria-label="Delivery progress">
            {(tracking.currentStatus === 'FAILED' ? [...LIFECYCLE_STEPS.slice(0, -1), 'FAILED'] : LIFECYCLE_STEPS).map(stage => {
              const reached = tracking.currentStatus === stage || tracking.timeline.some(event => event.status === stage)
              return <li key={stage} data-reached={reached} aria-current={tracking.currentStatus === stage ? 'step' : undefined}>
                {reached && <span aria-hidden="true">✓ </span>}{getStatusPresentation(stage).label}
                <span className="visually-hidden">{reached ? ' recorded' : ' not recorded'}</span>
              </li>
            })}
          </ol>
          {/* Transit Route Summary */}
          {(tracking.originCity || tracking.destinationCity) && (
            <div className="tracking-meta-strip" style={{ marginTop: '16px' }}>
              <div>
                <span className="meta-label">From</span>
                <strong className="meta-value">{tracking.originCity || 'Not available'}</strong>
              </div>
              <div>
                <span className="meta-label">To</span>
                <strong className="meta-value">{tracking.destinationCity || 'Not available'}</strong>
              </div>
            </div>
          )}

          {/* Chronological Milestone Timeline */}
          <div className="card tracking-card" style={{ marginTop: '16px' }}>
            <h3>Delivery history</h3>
            {tracking.timeline.length === 0 ? (
              <p className="muted text-sm empty-timeline-notice">
                No milestone checkpoints recorded yet for this shipment.
              </p>
            ) : (
              <ol className="timeline-list" aria-label="Tracking history milestones">
                {tracking.timeline.map((item, idx) => {
                  const itemPresentation = getStatusPresentation(item.status)
                  const hasValidTime = !Number.isNaN(Date.parse(item.occurredAt))
                  return (
                    <li key={`${item.status}-${item.occurredAt}-${idx}`} className="timeline-item">
                      <div className="timeline-marker" aria-hidden="true" />
                      <div className="timeline-content">
                        <div className="timeline-header">
                          <span className={itemPresentation.pillClass}>{itemPresentation.label}</span>
                          <time
                            dateTime={hasValidTime ? item.occurredAt : undefined}
                            className="muted text-sm"
                          >
                            {safeDateTime(item.occurredAt)}
                          </time>
                        </div>
                        {item.cityOrZone && (
                          <p className="timeline-location muted text-sm">
                            📍 {item.cityOrZone}
                          </p>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
