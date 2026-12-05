import { normalizeApprovalStatus } from '../api/merchant'

interface MerchantApprovalBannerProps {
  rawStatus?: string | null
}

export function MerchantApprovalBanner({ rawStatus }: MerchantApprovalBannerProps) {
  const status = normalizeApprovalStatus(rawStatus)

  if (status === 'PENDING') {
    return (
      <aside className="approval-banner approval-banner-pending" role="status" aria-label="Approval status: Pending">
        <div className="section-heading">
          <h3>Application under review</h3>
          <span className="badge badge-pending">Approval Pending</span>
        </div>
        <p>
          A SwiftDrop administrator is reviewing your application.
          You can book business orders once approved.
        </p>

      </aside>
    )
  }

  if (status === 'APPROVED') {
    return (
      <aside className="approval-banner approval-banner-approved" role="status" aria-label="Approval status: Approved">
        <div className="section-heading">
          <h3>Verified merchant account</h3>
          <span className="badge badge-approved">Account Approved</span>
        </div>
        <p>
          Your business details have been verified and your merchant account is active.
        </p>
        <p className="approval-notice">
          You can book orders one by one or by CSV, create API keys, and subscribe to webhooks.
        </p>
      </aside>
    )
  }

  if (status === 'REJECTED') {
    return (
      <aside className="approval-banner approval-banner-rejected" role="alert" aria-label="Approval status: Rejected">
        <div className="section-heading">
          <h3>Application not approved</h3>
          <span className="badge badge-rejected">Registration Rejected</span>
        </div>
        <p>
          Your merchant registration could not be approved based on the business information provided.
        </p>
        <p className="approval-notice">Ask your SwiftDrop administrator to check the application status.</p>
      </aside>
    )
  }

  if (status === 'SUSPENDED') {
    return (
      <aside className="approval-banner approval-banner-suspended" role="alert" aria-label="Approval status: Suspended">
        <div className="section-heading">
          <h3>Operational activities suspended</h3>
          <span className="badge badge-suspended">Account Suspended</span>
        </div>
        <p>
          This merchant account has been temporarily suspended from initiating deliveries or accessing merchant dispatch queues.
        </p>
        <p className="approval-notice">Ask your SwiftDrop administrator to check the application status.</p>
      </aside>
    )
  }

  return (
    <aside className="approval-banner approval-banner-unknown" role="status" aria-label="Approval status: Unknown">
      <div className="section-heading">
        <h3>Approval status unavailable</h3>
        <span className="badge">Status Unrecognized</span>
      </div>
      <p>
        The approval state received from the server ({rawStatus || 'unspecified'}) could not be resolved to a known lifecycle state.
      </p>
      <p className="approval-notice">Ask your SwiftDrop administrator to check the application status.</p>
    </aside>
  )
}
