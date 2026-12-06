import { useOutletContext, useSearchParams } from 'react-router'
import { useActiveDeliveryAreas } from '../../customer/hooks/useActiveDeliveryAreas'
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../auth/context'
import { Button } from '../../../components/ui/Button'
import { ButtonLink } from '../../../components/ui/ButtonLink'
import {
  createMerchantDashboardApi,
  MerchantDashboardError,
} from '../api/merchantDashboard'
import { createDeliveryApi, triggerBlobDownload } from '../../customer/api/delivery'
import { MerchantOrderSummaryCards } from '../components/MerchantOrderSummaryCards'
import { MerchantOrderFilterBar } from '../components/MerchantOrderFilterBar'
import { MerchantOrderTable } from '../components/MerchantOrderTable'
import { BulkOrderUploadModal } from '../components/BulkOrderUploadModal'
import { CustomerTrackingModal } from '../../customer/components/CustomerTrackingModal'
import { formatDateTime, merchantOrdersCsv } from '../components/merchantUiUtils'
import { merchantReadRetry } from '../api/merchantReadRetry'
import './MerchantOrdersDashboard.css'

export interface MerchantOrdersDashboardPageProps {
  apiOverride?: ReturnType<typeof createMerchantDashboardApi>
}

export function MerchantOrdersDashboardPage({ apiOverride }: MerchantOrdersDashboardPageProps) {
  const auth = useAuth()
  const subject = auth.snapshot.status === 'authenticated' ? auth.snapshot.subject : ''
  const isMerchant = auth.snapshot.status === 'authenticated' && auth.snapshot.roles.includes('MERCHANT')

  const { statusFilter, setStatusFilter, searchQuery, setSearchQuery, currentPage, setCurrentPage } = useOutletContext<{
    statusFilter: string; searchQuery: string; currentPage: number
    setStatusFilter: (value: string) => void; setSearchQuery: (value: string) => void; setCurrentPage: (value: number) => void
  }>()
  const pageSize = 10

  // Tracking modal inspection state
  const [inspect, setInspect] = useState<{ parcelId: string; trackingNumber: string } | null>(null)
  const [receiptState, setReceiptState] = useState<{ parcelId: string | null; error: string | null }>({ parcelId: null, error: null })
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [params, setParams] = useSearchParams()
  const showBulkUploadModal = params.get('upload') === '1'
  const setShowBulkUploadModal = (open: boolean) => setParams(current => {
    const next = new URLSearchParams(current)
    if (open) next.set('upload', '1')
    else next.delete('upload')
    return next
  }, { replace: true })
  const zones = useActiveDeliveryAreas(showBulkUploadModal && isMerchant)

  const dashboardApi = useMemo(
    () =>
      apiOverride ||
      createMerchantDashboardApi({
        getAccessToken: auth.getAccessToken,
      }),
    [apiOverride, auth.getAccessToken],
  )

  const deliveryApi = useMemo(
    () =>
      createDeliveryApi({
        getAccessToken: auth.getAccessToken,
      }),
    [auth.getAccessToken],
  )

  const query = useQuery({
    queryKey: ['private', 'merchant-dashboard', subject],
    enabled: isMerchant && !!subject,
    queryFn: async ({ signal }) => {
      return dashboardApi.getDashboard(signal)
    },
    gcTime: 0,
    staleTime: 15_000,
    retry: merchantReadRetry,
    retryDelay: attempt => 250 * 2 ** attempt,
  })

  const search = searchQuery.trim()
  const [debouncedSearch, setDebouncedSearch] = useState(search)
  useEffect(() => {
    if (search === debouncedSearch) return
    const timer = setTimeout(() => setDebouncedSearch(search), 250)
    return () => clearTimeout(timer)
  }, [search, debouncedSearch])

  const isSearchPending = search !== debouncedSearch
  const ordersQuery = useQuery({
    queryKey: ['private', 'merchant-orders', subject, query.data?.merchantId, statusFilter, debouncedSearch, currentPage],
    enabled: isMerchant && !!subject && !!query.data && !isSearchPending,
    queryFn: ({ signal }) => dashboardApi.getOrders({
      page: currentPage, size: pageSize, search: debouncedSearch, status: statusFilter,
    }, signal),
    retry: merchantReadRetry,
    retryDelay: attempt => 250 * 2 ** attempt,
    gcTime: 0,
    staleTime: 15_000,
  })
  const accessDenied = query.error instanceof MerchantDashboardError &&
    (query.error.kind === 'forbidden' || query.error.kind === 'auth-required')
  const visibleOrders = isSearchPending ? undefined : ordersQuery.data
  const orders = visibleOrders?.items ?? []
  const isOrdersLoading = isSearchPending || ordersQuery.isPending
  const lastPage = visibleOrders && Math.max(0, visibleOrders.totalPages - 1)
  useEffect(() => {
    if (lastPage !== undefined && currentPage > lastPage) setCurrentPage(lastPage)
  }, [currentPage, lastPage, setCurrentPage])

  const summaryCounts = {
    total: query.data?.totalOrdersCount ?? 0,
    active: query.data?.activeOrdersCount ?? 0,
    delivered: query.data?.deliveredOrdersCount ?? 0,
    failed: query.data?.failedOrdersCount ?? 0,
  }

  function refreshOrders() {
    if (query.isFetching || ordersQuery.isFetching || isSearchPending) return
    void query.refetch({ cancelRefetch: false })
    void ordersQuery.refetch({ cancelRefetch: false })
  }

  async function handleDownloadReceipt(parcelId: string) {
    setReceiptState({ parcelId, error: null })
    try {
      const { blob, filename } = await deliveryApi.downloadReceipt(parcelId)
      triggerBlobDownload(blob, filename)
      setReceiptState({ parcelId: null, error: null })
    } catch {
      setReceiptState({ parcelId: null, error: 'The receipt could not be downloaded. Please try again.' })
    }
  }

  const handleStatusFilterChange = (newStatus: string) => {
    setStatusFilter(newStatus)
    setCurrentPage(0)
  }

  const handleSearchQueryChange = (queryStr: string) => {
    setSearchQuery(queryStr)
    setCurrentPage(0)
  }

  const handleResetFilters = () => {
    setStatusFilter('ALL')
    setSearchQuery('')
    setCurrentPage(0)
  }

  const handleOpenTrackingModal = (trackingNumber: string, parcelId: string) => {
    setInspect({ parcelId, trackingNumber })
    setIsModalOpen(true)
  }

  return (
    <div className="page-container merchant-page merchant-orders-dashboard-page">
      <header className="orders-header">
        <div>
          <h1>Your orders</h1>
          {query.data?.businessName && <h2 className="merchant-orders-business">{query.data.businessName}</h2>}
        </div>
        {query.data && !accessDenied && (
          <div className="orders-header-actions">
            <Button variant="secondary" onClick={() => setShowBulkUploadModal(true)}>Upload CSV</Button>
            <ButtonLink to="/merchant/orders/new">New order</ButtonLink>
          </div>
        )}
      </header>

      {query.isPending && (
        <div className="card orders-skeleton" role="status" aria-busy="true">
          <span className="visually-hidden">Loading merchant orders</span>
          {Array.from({ length: 4 }, (_, index) => <span key={index} aria-hidden="true" />)}
        </div>
      )}

      {/* Error / Access Denied States */}
      {query.isError && (
        <div className="card state-panel state-panel-error" role="alert">
          <h2>Unable to load merchant dashboard</h2>
          <p>
            {query.error instanceof MerchantDashboardError && query.error.kind === 'forbidden'
              ? 'Access restricted. Your merchant account is pending review, suspended, or unapproved.'
              : query.error instanceof MerchantDashboardError && query.error.kind === 'auth-required'
                ? 'Your session has expired. Please sign in again.'
                : 'A temporary service or network issue occurred while loading orders.'}
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={query.isFetching}
            onClick={() => { if (!query.isFetching) void query.refetch({ cancelRefetch: false }) }}
          >
            Retry Dashboard
          </Button>
        </div>
      )}

      {/* Successful Dashboard Data View */}
      {query.data && !accessDenied && (
        <div className="merchant-dashboard-content-section">
          <MerchantOrderSummaryCards
            totalOrdersCount={summaryCounts.total}
            activeOrdersCount={summaryCounts.active}
            deliveredOrdersCount={summaryCounts.delivered}
            failedOrdersCount={summaryCounts.failed}
            activeFilter={statusFilter}
            onSelectFilter={handleStatusFilterChange}
          />

          <div className="orders-list-panel">
            <MerchantOrderFilterBar
              statusFilter={statusFilter}
              onStatusFilterChange={handleStatusFilterChange}
              searchQuery={searchQuery}
              onSearchQueryChange={handleSearchQueryChange}
              onRefresh={refreshOrders}
              isRefreshing={query.isFetching || ordersQuery.isFetching || isSearchPending}
              exportAction={
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={orders.length === 0 || ordersQuery.isFetching}
                  aria-describedby="orders-export-hint"
                  onClick={() => {
                    const blob = new Blob([merchantOrdersCsv(orders)], { type: 'text/csv;charset=utf-8' })
                    const url = URL.createObjectURL(blob)
                    const link = document.createElement('a')
                    link.href = url
                    link.download = `swiftdrop-orders-${new Date().toISOString().slice(0, 10)}.csv`
                    link.click()
                    URL.revokeObjectURL(url)
                  }}
                >
                  Export page CSV
                </Button>
              }
            />
            <div className="orders-list-meta">
              {visibleOrders && (
                <p className="muted" role="status">{orders.length} of {visibleOrders.totalElements} matching orders</p>
              )}
              <span id="orders-export-hint" className="muted">CSV includes orders on this page.</span>
            </div>
            {isOrdersLoading && <p role="status">Loading orders…</p>}
            {ordersQuery.isError && !isSearchPending && (
              <div role="alert">
                <p>Order history could not be loaded.</p>
                <Button variant="secondary" disabled={ordersQuery.isFetching}
                  onClick={() => void ordersQuery.refetch({ cancelRefetch: false })}>Retry orders</Button>
              </div>
            )}
            {receiptState.error && <p role="alert">{receiptState.error}</p>}
            {visibleOrders && !ordersQuery.isError && (
              <MerchantOrderTable
                orders={orders}
                currentPage={visibleOrders.currentPage}
                pageSize={visibleOrders.pageSize}
                totalItems={visibleOrders.totalElements}
                totalPages={visibleOrders.totalPages}
                onPageChange={setCurrentPage}
                onSelectTracking={handleOpenTrackingModal}
                isLoading={ordersQuery.isFetching}
                hasFiltersApplied={statusFilter !== 'ALL' || search.length > 0}
                onResetFilters={handleResetFilters}
              />
            )}
          </div>
        </div>
      )}

      {/* Bulk CSV Upload Modal */}
      <BulkOrderUploadModal
        isOpen={showBulkUploadModal && !!query.data && !accessDenied}
        zones={zones.data}
        onClose={() => setShowBulkUploadModal(false)}
        onImportComplete={() => {
          refreshOrders()
        }}
      />

      {/* Safe Tracking Modal Dialog */}
      <CustomerTrackingModal
        formatTimestamp={formatDateTime}
        parcelId={inspect?.parcelId ?? null}
        trackingNumber={inspect?.trackingNumber}
        isOpen={isModalOpen && !accessDenied}
        onClose={() => setIsModalOpen(false)}
        deliveryApi={deliveryApi}
        onDownloadReceipt={handleDownloadReceipt}
        receiptError={receiptState.error ?? undefined}
        isDownloadingReceipt={receiptState.parcelId !== null}
      />
    </div>
  )
}
