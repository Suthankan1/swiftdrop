import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useAuth } from '../../../auth/context'
import {
  createAccountsApi,
  createMerchantEnrollmentApi,
  MerchantEnrollmentError,
  normalizeApprovalStatus,
  type MerchantApprovalStatus,
} from '../api/merchant'
import type {
  MerchantProfileResponse,
  MerchantRegistrationRequest,
} from '../api/enrollmentContracts'
import { MerchantEnrollmentForm } from '../components/MerchantEnrollmentForm'
import { MerchantPendingCard } from '../components/MerchantPendingCard'
import { FeedbackState } from '../../../components/ui/FeedbackState'
import { Button } from '../../../components/ui/Button'

export function MerchantEnrollmentPage() {
  const auth = useAuth()
  return <EnrollmentWorkspace key={auth.snapshot.subject} />
}

function EnrollmentWorkspace() {
  const auth = useAuth()
  const navigate = useNavigate()
  const subject = auth.snapshot.subject
  const hasMerchantRole = auth.snapshot.status === 'authenticated' && auth.snapshot.roles.includes('MERCHANT')
  const queryClient = useQueryClient()

  // 1. Resolve current user profile and/or merchant tenant
  const userProfileQuery = useQuery({
    queryKey: ['private', 'profile', subject],
    enabled: auth.snapshot.status === 'authenticated',
    queryFn: async ({ signal }) => {
      const api = createAccountsApi({ getAccessToken: auth.getAccessToken, fetch: auth.profileFetch })
      const profile = await api.getCurrentUser(signal)
      if (signal.aborted || profile.keycloakSub !== subject) {
        throw new MerchantEnrollmentError('forbidden', 'Subject identity mismatch.')
      }
      return profile
    },
    gcTime: 0,
  })

  // 2. Query merchant-specific record directly if needed
  const merchantQuery = useQuery({
    queryKey: ['private', 'merchant-tenant', subject],
    enabled: auth.snapshot.status === 'authenticated',
    queryFn: async ({ signal }) => {
      const enrollmentApi = createMerchantEnrollmentApi({ getAccessToken: auth.getAccessToken })
      return enrollmentApi.getCurrentMerchant(signal)
    },
    gcTime: 0,
  })

  // 3. UI and submission state
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [locallyEnrolled, setLocallyEnrolled] = useState<MerchantProfileResponse | null>(null)

  // Determine current merchant state
  let merchantData: MerchantProfileResponse | null = locallyEnrolled

  if (!merchantData) {
    if (merchantQuery.data) {
      merchantData = merchantQuery.data
    } else if (userProfileQuery.data?.merchantProfile) {
      const m = userProfileQuery.data.merchantProfile
      const status: MerchantApprovalStatus = normalizeApprovalStatus(m.status)
      merchantData = {
        id: m.merchantId,
        keycloakSub: userProfileQuery.data.keycloakSub,
        businessName: m.businessName,
        registrationNumber: m.registrationNumber,
        status,
        createdAt: userProfileQuery.data.createdAt,
        updatedAt: userProfileQuery.data.createdAt,
      }
    }
  }

  async function handleEnrollSubmit(request: MerchantRegistrationRequest) {
    setIsSubmitting(true)
    setSubmitError(null)

    try {
      const enrollmentApi = createMerchantEnrollmentApi({ getAccessToken: auth.getAccessToken })
      const created = await enrollmentApi.enrollMerchant(request)
      setLocallyEnrolled(created)
      void queryClient.invalidateQueries({ queryKey: ['private', 'merchant-tenant'] })
      void queryClient.invalidateQueries({ queryKey: ['private', 'profile'] })
    } catch (err) {
      if (err instanceof MerchantEnrollmentError) {
        if (err.kind === 'conflict') {
          setSubmitError(err.message || 'You already have an active merchant application or this registration number is registered.')
          // Refresh existing profile to show their actual pending application
          void merchantQuery.refetch()
          void userProfileQuery.refetch()
        } else if (err.kind === 'validation-error') {
          setSubmitError(err.message || 'Please check the submitted business details.')
        } else {
          setSubmitError(err.message || 'Unable to submit merchant application. Please try again.')
        }
      } else {
        setSubmitError('An unexpected network error occurred.')
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleRefreshStatus() {
    await Promise.all([userProfileQuery.refetch(), merchantQuery.refetch()])
  }

  async function handleRefreshSession() {
    try {
      await auth.getAccessToken(true)
      await handleRefreshStatus()
    } catch {
      // Ignore
    }
  }

  const isLoading = userProfileQuery.isPending && merchantQuery.isPending && !merchantData

  if (auth.snapshot.status !== 'authenticated') {
    return (
      <div className="page-container merchant-enrollment-page">
        <FeedbackState title="Authentication required" tone="neutral">
          Please sign in to SwiftDrop to submit or track your merchant organization application.
        </FeedbackState>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="page-container merchant-enrollment-page">
        <FeedbackState title="Checking enrollment standing" tone="loading">
          Checking your application…
        </FeedbackState>
      </div>
    )
  }

  if (!merchantData && merchantQuery.isError && !userProfileQuery.data) {
    return <FeedbackState title="Application status unavailable" tone="error"
      action={<Button onClick={() => void handleRefreshStatus()}>Check status</Button>}>
      We could not check your existing application. Try again before submitting.
    </FeedbackState>
  }

  return (
    <div className="page-container merchant-enrollment-page">
      <header className="page-heading">
        <p className="eyebrow">Merchant onboarding</p>
        <h1>Register a business</h1>
        <p className="muted">
          Apply to book and track deliveries for your business.
        </p>
      </header>

      <div className="enrollment-layout-grid">
        <div className="enrollment-main-column">
          {merchantData ? (
            <MerchantPendingCard
              merchant={merchantData}
              isRefreshing={userProfileQuery.isFetching || merchantQuery.isFetching}
              hasMerchantRole={hasMerchantRole}
              onRefreshStatus={() => { void handleRefreshStatus() }}
              onRefreshSession={() => { void handleRefreshSession() }}
            />
          ) : (
            <MerchantEnrollmentForm
              isSubmitting={isSubmitting}
              apiError={submitError}
              onSubmit={handleEnrollSubmit}
            />
          )}
        </div>

        <aside className="card enrollment-sidebar" aria-labelledby="sidebar-heading">
          <h2 id="sidebar-heading">How Enrollment Works</h2>
          <dl className="sidebar-faq">
            <dt>1. Submit Application</dt>
            <dd>Enter your registered business legal name and commercial identifier.</dd>
            <dt>2. Administrative Review</dt>
            <dd>A SwiftDrop administrator reviews the business details.</dd>
            <dt>3. Refresh access</dt>
            <dd>Once approved, your account gets access to the merchant tools.</dd>
            <dt>4. Start shipping</dt>
            <dd>Enter one order or upload several from a file.</dd>
          </dl>

          <div className="sidebar-actions">
            <Button
              variant="secondary"
              onClick={() => { void navigate('/logout') }}
            >
              Sign out
            </Button>

          </div>
        </aside>
      </div>
    </div>
  )
}
