import { lazy, Suspense, type ComponentType } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { AppLayout } from '../../components/layout/AppLayout'
import { AppErrorBoundary } from '../../components/ui/AppErrorBoundary'
import { Button } from '../../components/ui/Button'
import { FeedbackState } from '../../components/ui/FeedbackState'
import { LandingPage } from '../../features/public/LandingPage'
import { PublicTrackingPage } from '../../features/public/PublicTrackingPage'
import { NotFoundPage } from '../../features/public/NotFoundPage'
import { LoginPage, CallbackPage, LogoutPage, ProtectedRoute } from '../../auth/AuthPages'

function lazyPage<Props>(load: () => Promise<ComponentType<Props>>) {
  return lazy(async () => ({ default: await load() }))
}

const AdminNav = lazyPage(() => import('../../features/admin/components/AdminNav').then(module => module.AdminNav))
const AdminPage = lazyPage(() => import('../../features/admin/pages/AdminPage').then(module => module.AdminPage))
const PricingAdminPage = lazyPage(() => import('../../features/admin/pages/PricingAdminPage').then(module => module.PricingAdminPage))
const ReportsPage = lazyPage(() => import('../../features/admin/pages/ReportsPage').then(module => module.ReportsPage))
const UserStaffPage = lazyPage(() => import('../../features/admin/pages/UserStaffPage').then(module => module.UserStaffPage))
const MerchantReviewPage = lazyPage(() => import('../../features/admin/pages/MerchantReviewPage').then(module => module.MerchantReviewPage))
const CourierPage = lazyPage(() => import('../../features/courier/pages/CourierPage').then(module => module.CourierPage))
const CustomerPage = lazyPage(() => import('../../features/customer/pages/CustomerPage').then(module => module.CustomerPage))
const CustomerQuotePage = lazyPage(() => import('../../features/customer/pages/CustomerQuotePage').then(module => module.CustomerQuotePage))
const CustomerBookingConfirmedPage = lazyPage(() => import('../../features/customer/pages/CustomerBookingConfirmedPage').then(module => module.CustomerBookingConfirmedPage))
const CustomerHistoryPage = lazyPage(() => import('../../features/customer/pages/CustomerHistoryPage').then(module => module.CustomerHistoryPage))
const DispatcherPage = lazyPage(() => import('../../features/dispatcher/pages/DispatcherPage').then(module => module.DispatcherPage))
const MerchantWorkspace = lazyPage(() => import('../../features/merchant/components/MerchantWorkspace').then(module => module.MerchantWorkspace))
const MerchantPage = lazyPage(() => import('../../features/merchant/pages/MerchantPage').then(module => module.MerchantPage))
const MerchantOrdersDashboardPage = lazyPage(() => import('../../features/merchant/pages/MerchantOrdersDashboardPage').then(module => module.MerchantOrdersDashboardPage))
const MerchantOrderDetailPage = lazyPage(() => import('../../features/merchant/pages/MerchantOrderDetailPage').then(module => module.MerchantOrderDetailPage))
const MerchantNewOrderPage = lazyPage(() => import('../../features/merchant/pages/MerchantNewOrderPage').then(module => module.MerchantNewOrderPage))
const MerchantWebhooksPage = lazyPage(() => import('../../features/merchant/pages/MerchantWebhooksPage').then(module => module.MerchantWebhooksPage))
const MerchantEnrollmentPage = lazyPage(() => import('../../features/merchant/pages/MerchantEnrollmentPage').then(module => module.MerchantEnrollmentPage))
const MerchantCredentialsPage = lazyPage(() => import('../../features/merchant/pages/MerchantCredentialsPage').then(module => module.MerchantCredentialsPage))

function WorkspaceContent() {
  const { pathname } = useLocation()
  return (
    <AppErrorBoundary resetKey={pathname} fallback={
      <FeedbackState title="Workspace couldn’t load" tone="error"
        action={<Button onClick={() => window.location.reload()}>Reload page</Button>}>
        Reload to try again, or use the main navigation to open another page.
      </FeedbackState>
    }>
      <Suspense fallback={<FeedbackState title="Loading workspace" tone="loading">Opening this page…</FeedbackState>}>
        <Outlet />
      </Suspense>
    </AppErrorBoundary>
  )
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<LandingPage />} />
        <Route path="tracking" element={<PublicTrackingPage />} />
        <Route path="tracking/:trackingNumber" element={<PublicTrackingPage />} />
        <Route path="track" element={<Navigate to="/tracking" replace />} />
        <Route path="track/:trackingNumber" element={<PublicTrackingPage />} />
        <Route element={<WorkspaceContent />}>
          <Route element={<ProtectedRoute role="CUSTOMER" />}>
            <Route path="customer" element={<CustomerPage />} />
            <Route path="customer/quote" element={<CustomerQuotePage />} />
            <Route path="customer/booking/confirmed/:parcelId" element={<CustomerBookingConfirmedPage />} />
            <Route path="customer/active" element={<CustomerHistoryPage mode="active" />} />
            <Route path="customer/completed" element={<CustomerHistoryPage mode="completed" />} />
            <Route path="customer/history" element={<CustomerHistoryPage mode="all" />} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="merchant/enroll" element={<MerchantEnrollmentPage />} />
          </Route>
          <Route element={<ProtectedRoute role="MERCHANT" />}>
            <Route path="merchant" element={<MerchantWorkspace />}>
              <Route index element={<MerchantPage />} />
              <Route path="orders" element={<MerchantOrdersDashboardPage />} />
              <Route path="orders/new" element={<MerchantNewOrderPage />} />
              <Route path="orders/:parcelId" element={<MerchantOrderDetailPage />} />
              <Route path="credentials" element={<MerchantCredentialsPage />} />
              <Route path="webhooks" element={<MerchantWebhooksPage />} />
            </Route>
          </Route>
          <Route element={<ProtectedRoute role="COURIER" />}><Route path="courier" element={<CourierPage />} /></Route>
          {/* Admins can run dispatch too; the backend allows ADMIN on every dispatch API. */}
          <Route element={<ProtectedRoute anyOf={['DISPATCHER', 'ADMIN']} />}>
            <Route path="dispatcher" element={<DispatcherPage />} />
          </Route>
          {/* Admins use /admin/reports; dispatcher reports stay scoped to dispatcher zones. */}
          <Route element={<ProtectedRoute role="DISPATCHER" />}>
            <Route path="dispatcher/reports" element={<ReportsPage audience="DISPATCHER" />} />
          </Route>
          <Route element={<ProtectedRoute role="ADMIN" />}>
            <Route element={<><AdminNav /><Outlet /></>}>
            <Route path="admin" element={<AdminPage />} />
            <Route path="admin/users" element={<UserStaffPage section="users" />} />
            <Route path="admin/staff" element={<UserStaffPage section="staff" />} />
            <Route path="admin/staff/:profileId" element={<UserStaffPage section="detail" />} />
            <Route path="admin/merchants" element={<MerchantReviewPage />} />
            <Route path="admin/pricing" element={<PricingAdminPage />} />
            <Route path="admin/reports" element={<ReportsPage audience="ADMIN" />} />
            </Route>
          </Route>
        </Route>
        <Route path="login" element={<LoginPage />} />
        <Route path="auth/callback" element={<CallbackPage />} />
        <Route path="logout" element={<LogoutPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
