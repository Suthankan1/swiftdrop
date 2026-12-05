import { Link } from 'react-router'
import { MerchantApprovalBanner } from './MerchantApprovalBanner'
import type { MerchantProfileResponse } from '../api/enrollmentContracts'
import type { MerchantApprovalStatus } from '../api/merchant'
import { Button } from '../../../components/ui/Button'

interface MerchantPendingCardProps {
  merchant: MerchantProfileResponse
  isRefreshing: boolean
  hasMerchantRole: boolean
  onRefreshStatus: () => void
  onRefreshSession?: () => void
}

export function MerchantPendingCard({
  merchant,
  isRefreshing,
  hasMerchantRole,
  onRefreshStatus,
  onRefreshSession,
}: MerchantPendingCardProps) {
  const status: MerchantApprovalStatus = merchant.status || 'PENDING'
  const isPending = status === 'PENDING'
  const isApproved = status === 'APPROVED'
  const isSuspended = status === 'SUSPENDED'
  const isRejected = status === 'REJECTED'

  const createdDate = merchant.createdAt ? new Date(merchant.createdAt) : null
  const formattedDate =
    createdDate && !Number.isNaN(createdDate.getTime())
      ? createdDate.toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
      : null

  return (
    <section className="card pending-enrollment-card" aria-labelledby="pending-card-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Application status</p>
          <h2 id="pending-card-heading">{merchant.businessName}</h2>
        </div>

      </div>

      <MerchantApprovalBanner rawStatus={status} />

      <div className="pending-details-grid">
        <div className="field">
          <dt className="field-label">Business legal name</dt>
          <dd className="field-value"><strong>{merchant.businessName}</strong></dd>
        </div>
        <div className="field">
          <dt className="field-label">Registration number</dt>
          <dd className="field-value"><code>{merchant.registrationNumber}</code></dd>
        </div>
        <div className="field">
          <dt className="field-label">Merchant reference</dt>
          <dd className="field-value"><small>{merchant.id}</small></dd>
        </div>
        {formattedDate && (
          <div className="field">
            <dt className="field-label">Application submitted</dt>
            <dd className="field-value">{formattedDate}</dd>
          </div>
        )}
      </div>

      {isPending && (
        <div className="pending-next-steps">
          <h3>Next Steps</h3>
          <p>Your application has been received. Check status here to see when your business can book orders.</p>
        </div>
      )}

      {isApproved && (
        <div className="approved-callout" role="status">
          <p>
            {hasMerchantRole ? 'Open your workspace to book your first order.' : 'Refresh access to open your merchant workspace.'}
          </p>
          <div className="actions-cluster">
            {hasMerchantRole ? (
              <Link to="/merchant" className="button button-primary">
                Open merchant workspace
              </Link>
            ) : (
              <Button
                variant="primary"
                onClick={onRefreshSession || onRefreshStatus}
              >
                Refresh access
              </Button>
            )}
          </div>
        </div>
      )}

      {(isRejected || isSuspended) && (
        <div className="support-resolution-box">
          <h3>Need Assistance?</h3>
          <p>
            Ask your SwiftDrop administrator about this decision. Your merchant reference is <code>{merchant.id}</code>.
          </p>
        </div>
      )}

      {!isApproved && <div className="pending-actions-bar">
        <Button
          variant="secondary"
          onClick={onRefreshStatus}
          isLoading={isRefreshing}
          disabled={isRefreshing}
        >
          {isRefreshing ? 'Checking Status...' : '↻ Check status'}
        </Button>
      </div>}
    </section>
  )
}
