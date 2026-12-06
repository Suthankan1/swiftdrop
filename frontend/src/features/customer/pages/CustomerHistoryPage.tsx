import { useReceiptDownload } from '../hooks/useReceiptDownload'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useAuth } from '../../../auth/context'
import { Button } from '../../../components/ui/Button'
import { createDeliveryApi, DeliveryError } from '../api/delivery'
import type { CustomerDeliveryStatusGroup } from '../api/deliveryContracts'
import { CustomerNav } from '../components/CustomerNav'
import { CustomerHistoryTable } from '../components/CustomerHistoryTable'
import { CustomerTrackingModal } from '../components/CustomerTrackingModal'

export type CustomerDeliveriesViewMode = 'all' | 'active' | 'completed'

export interface CustomerHistoryPageProps {
  mode?: CustomerDeliveriesViewMode
}

export function CustomerHistoryPage({ mode = 'all' }: CustomerHistoryPageProps) {
  const auth = useAuth()
  return <HistoryWorkspace key={`${auth.snapshot.subject}:${mode}`} mode={mode} />
}

function HistoryWorkspace({ mode }: { mode: CustomerDeliveriesViewMode }) {
  const auth = useAuth()
  const navigate = useNavigate()
  const [currentPage, setCurrentPage] = useState(0)
  const [selectedParcelId, setSelectedParcelId] = useState<string | null>(null)
  const [selectedTrackingNumber, setSelectedTrackingNumber] = useState<string | undefined>()
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [searchTrackingInput, setSearchTrackingInput] = useState('')

  const deliveryApi = createDeliveryApi({
    getAccessToken: auth.getAccessToken,
  })

  const { downloadingParcelId, receiptFeedback, setReceiptFeedback, handleDownloadReceipt } = useReceiptDownload(deliveryApi)
  const pageSize = mode === 'all' ? 10 : 50

  const statusGroup: CustomerDeliveryStatusGroup | undefined = mode === 'all'
    ? undefined
    : mode === 'active' ? 'ACTIVE' : 'COMPLETED'

  const historyQuery = useQuery({
    queryKey: ['private', 'customer-deliveries', auth.snapshot.subject, statusGroup, currentPage],
    enabled: auth.snapshot.status === 'authenticated' && auth.snapshot.roles.includes('CUSTOMER'),
    queryFn: async ({ signal }) => {
      return deliveryApi.getCustomerDeliveries({ page: currentPage, size: pageSize, statusGroup }, signal)
    },
    staleTime: 15_000,
  })

  const isServerFiltered = statusGroup !== undefined && historyQuery.data?.statusGroup === statusGroup
  const isLegacyFilteredPage = statusGroup !== undefined && !isServerFiltered

  const filteredDeliveries = useMemo(() => {
    const items = historyQuery.data?.items ?? []
    if (isServerFiltered) return items

    if (mode === 'active') {
      return items.filter(
        (item) => item.currentStatus !== 'DELIVERED' && item.currentStatus !== 'FAILED',
      )
    }
    if (mode === 'completed') {
      return items.filter(
        (item) => item.currentStatus === 'DELIVERED' || item.currentStatus === 'FAILED',
      )
    }
    return items
  }, [historyQuery.data?.items, isServerFiltered, mode])

  const viewCopy = useMemo(() => {
    const countLabel = isServerFiltered
      ? `${historyQuery.data?.totalElements ?? 0} total shipments`
      : `${filteredDeliveries.length} matches on this page`
    if (mode === 'active') {
      return {
        eyebrow: 'Active shipments',
        titleLine1: 'Active Deliveries &',
        titleLine2: 'Live Tracking.',
        subtitle: 'Monitor your in-progress shipments from booking through final doorstep delivery.',
        sectionHeading: 'Your Active Deliveries',
        countLabel,
        emptyTitle: 'No active deliveries',
        emptyDescription: 'You do not have any parcels currently in transit or awaiting pickup.',
      }
    }
    if (mode === 'completed') {
      return {
        eyebrow: 'Completed shipments',
        titleLine1: 'Finished Deliveries &',
        titleLine2: 'Official Receipts.',
        subtitle: 'See delivered and failed parcels. Download a receipt for a delivered parcel.',
        sectionHeading: 'Your finished deliveries',
        countLabel,
        emptyTitle: 'No completed deliveries yet',
        emptyDescription: 'Your delivered parcels and official PDF receipts will appear here once completed.',
      }
    }
    return {
      eyebrow: 'Customer space',
      titleLine1: 'Delivery History &',
      titleLine2: 'Live Tracking.',
      subtitle: 'Review your booked shipments, monitor milestone transitions, and download official PDF receipts.',
      sectionHeading: 'Your Recent Deliveries',
      countLabel: historyQuery.data ? `${historyQuery.data.totalElements} total shipments` : '',
      emptyTitle: 'No delivery history yet',
      emptyDescription: 'Your booked deliveries, live journey milestones, and official PDF receipts will be recorded here.',
    }
  }, [mode, filteredDeliveries.length, historyQuery.data, isServerFiltered])

  function handleSelectParcel(parcelId: string, trackingNumber?: string) {
    setSelectedParcelId(parcelId)
    setSelectedTrackingNumber(trackingNumber)
    setIsModalOpen(true)
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = searchTrackingInput.trim()
    if (!trimmed) return

    // If UUID pattern, use as parcelId, otherwise as trackingNumber
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (uuidRegex.test(trimmed)) {
      handleSelectParcel(trimmed)
    } else {
      // A tracking number: open the parcel if it is on this page, otherwise use public tracking.
      const match = historyQuery.data?.items.find(item => item.trackingNumber.toUpperCase() === trimmed.toUpperCase())
      if (match) handleSelectParcel(match.parcelId, match.trackingNumber)
      else navigate(`/tracking/${encodeURIComponent(trimmed.toUpperCase())}`)
    }
  }

  return (
    <div className="page-container customer-page customer-history-page">
      <header className="page-heading">
        <p className="eyebrow">{viewCopy.eyebrow}</p>
        <h1>{viewCopy.titleLine1}<br />{viewCopy.titleLine2}</h1>
        <p className="muted">
          {viewCopy.subtitle}
        </p>
      </header>

      <CustomerNav />

      {/* Global Receipt Download Feedback Banner */}
      {receiptFeedback && (!isModalOpen || receiptFeedback.type === 'success') && (
        <div
          className={`feedback-banner ${receiptFeedback.type === 'success' ? 'is-success' : 'is-error'}`}
          role={receiptFeedback.type === 'success' ? 'status' : 'alert'}
        >
          <span>{receiptFeedback.message}</span>
          <button
            type="button"
            className="feedback-dismiss"
            onClick={() => setReceiptFeedback(null)}
            aria-label="Dismiss receipt download message"
          >
            ✕
          </button>
        </div>
      )}

      {/* Quick Tracking Search Bar */}
      <section className="card tracking-lookup-card" aria-labelledby="lookup-heading">
        <div className="lookup-header">
          <h2 id="lookup-heading">Quick Tracking Lookup</h2>
          <p className="muted small-note">
            Inspect real-time milestone checkpoints by tracking number (e.g. SWD-20261023-A1B2C3).
          </p>
        </div>
        <form onSubmit={handleSearchSubmit} className="lookup-form" role="search">
          <input
            type="text"
            className="lookup-input"
            placeholder="Enter tracking number (e.g. SWD-20261023-A1B2C3)"
            value={searchTrackingInput}
            onChange={(e) => setSearchTrackingInput(e.target.value)}
            aria-label="Tracking number or parcel reference"
          />
          <Button type="submit" variant="primary" className="lookup-submit">
            Track Shipment
          </Button>
        </form>
      </section>

      {/* Main Delivery History Table */}
      <section className="history-content-section" aria-labelledby="history-heading">
        <div className="section-title-wrap">
          <h2 id="history-heading">{viewCopy.sectionHeading}</h2>
          {historyQuery.data && !historyQuery.isError && (
            <span className="badge-count">
              {viewCopy.countLabel}
            </span>
          )}
        </div>

        {historyQuery.isPending && (
          <div className="card loading-history-card" aria-busy="true">
            <span className="btn-spinner large" aria-hidden="true" />
            <p>Loading your delivery records...</p>
          </div>
        )}

        {historyQuery.isError && (
          <div className="card state-panel state-panel-error" role="alert">
            <h2>Unable to load delivery history</h2>
            <p>
              {historyQuery.error instanceof DeliveryError && historyQuery.error.kind === 'forbidden'
                ? 'You do not have permission to view these delivery records.'
                : 'We couldn’t load your deliveries. Try again.'}
            </p>
            <Button
              variant="secondary"
              onClick={() => void historyQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        )}

        {historyQuery.data && !historyQuery.isError && (
          <CustomerHistoryTable
            deliveries={filteredDeliveries}
            currentPage={historyQuery.data.currentPage}
            totalPages={historyQuery.data.totalPages}
            filtered={isLegacyFilteredPage}
            totalElements={historyQuery.data.totalElements}
            pageSize={historyQuery.data.pageSize}
            hasNext={historyQuery.data.hasNext}
            hasPrevious={historyQuery.data.hasPrevious}
            onPageChange={(newPage) => setCurrentPage(newPage)}
            onSelectParcel={handleSelectParcel}
            onDownloadReceipt={handleDownloadReceipt}
            downloadingParcelId={downloadingParcelId}
            isLoading={historyQuery.isFetching}
            emptyTitle={isLegacyFilteredPage && historyQuery.data.totalPages > 1 ? `No ${mode === 'active' ? 'active' : 'finished'} deliveries on this page` : viewCopy.emptyTitle}
            emptyDescription={isLegacyFilteredPage && historyQuery.data.totalPages > 1 ? 'Check another page for matching deliveries.' : viewCopy.emptyDescription}
          />
        )}
      </section>

      {/* Detailed Tracking Modal Dialog */}
      <CustomerTrackingModal
        parcelId={selectedParcelId}
        trackingNumber={selectedTrackingNumber}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        deliveryApi={deliveryApi}
        onDownloadReceipt={handleDownloadReceipt}
        receiptError={receiptFeedback?.type === 'error' ? receiptFeedback.message : undefined}
        isDownloadingReceipt={downloadingParcelId === selectedParcelId}
      />
    </div>
  )
}
