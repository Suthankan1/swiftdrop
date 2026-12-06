/**
 * Authoritative contracts for SwiftDrop Delivery Operations
 * Grounded in:
 * - contracts/rest/openapi-delivery.yaml v1.0.0
 * - contracts/rest/problem-detail.yaml
 * - contracts/graphql/schema.graphql v1.0.0
 * - docs/contracts/SERVICE_INTERFACE_MATRIX.md (IF-REST-04, IF-REST-05, IF-REST-06)
 */

export type ParcelStatus =
  | 'CREATED'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'FAILED'

export interface ProblemDetail {
  type?: string
  title: string
  status: number
  detail?: string
  instance?: string
  [key: string]: unknown
}

export interface TrackingTimelineItem {
  status: string
  occurredAt: string
  cityOrZone?: string
}

export interface ParcelStatusHistoryItem {
  historyId: string
  parcelId: string
  previousStatus: ParcelStatus | null
  newStatus: ParcelStatus
  reason: string | null
  note: string | null
  proofId: string | null
  resultingVersion: number
  occurredAt: string
}

export interface ParcelStatusHistoryPage {
  items: ParcelStatusHistoryItem[]
  totalElements: number
  totalPages: number
  currentPage: number
  pageSize: number
  hasNext: boolean
  hasPrevious: boolean
}

export interface PublicTrackingResponse {
  trackingNumber: string
  currentStatus: ParcelStatus
  originCity?: string
  destinationCity?: string
  timeline: TrackingTimelineItem[]
}

export interface ParcelDetailResponse {
  parcelId: string
  trackingNumber: string
  createdBySub: string
  merchantId: string | null
  currentStatus: ParcelStatus
  version: number
  weightKg: number
  dimensions: string
  amountMinorUnits: number
  currency: string
  rateVersion: string
  pickupAddress: string
  dropoffAddress: string
  activeCourierSub: string | null
  createdAt: string
  updatedAt?: string | null
}

/**
 * Customer delivery summary model for paginated history listings.
 * Conforms to GraphQL CustomerParcelSummary and REST parcel projection.
 */
export interface CustomerDeliverySummary {
  merchantId?: string | null
  parcelId: string
  trackingNumber: string
  currentStatus: ParcelStatus
  amountMinorUnits: number
  currency: string
  pickupAddress?: string
  dropoffAddress?: string
  recipientCity?: string
  /** Present when the list endpoint returns full parcel rows. */
  weightKg?: number
  createdAt: string
  updatedAt?: string | null
}

export interface PaginationParams {
  page?: number
  size?: number
}

export type CustomerDeliveryStatusGroup = 'ACTIVE' | 'COMPLETED'

export interface CustomerDeliveriesPage {
  statusGroup?: CustomerDeliveryStatusGroup
  items: CustomerDeliverySummary[]
  totalElements: number
  totalPages: number
  currentPage: number
  pageSize: number
  hasNext: boolean
  hasPrevious: boolean
}

export interface ReceiptDownloadResult {
  blob: Blob
  filename: string
}

/**
 * Command payload for booking a delivery using an accepted quote (IF-REST-03).
 * Grounded in openapi-delivery.yaml BookParcelRequest.
 */
export interface BookParcelRequest {
  quoteId: string
  pickupAddress: string
  dropoffAddress: string
  recipientName: string
  recipientPhone: string
  deliveryNotes?: string
  /** Merchant bookings only: the merchant's own order reference. */
  merchantReference?: string
}
