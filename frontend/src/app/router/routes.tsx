import { AdminNav } from '../../features/admin/components/AdminNav'
import { Navigate, Outlet, Route, Routes } from 'react-router'
import { AppLayout } from '../../components/layout/AppLayout'
import { AdminPage } from '../../features/admin/pages/AdminPage'
import { PricingAdminPage } from '../../features/admin/pages/PricingAdminPage'
import { ReportsPage } from '../../features/admin/pages/ReportsPage'
import { UserStaffPage } from '../../features/admin/pages/UserStaffPage'
import { MerchantReviewPage } from '../../features/admin/pages/MerchantReviewPage'
import { CourierPage } from '../../features/courier/pages/CourierPage'
import { CustomerPage } from '../../features/customer/pages/CustomerPage'
import { CustomerQuotePage } from '../../features/customer/pages/CustomerQuotePage'
import { CustomerBookingConfirmedPage } from '../../features/customer/pages/CustomerBookingConfirmedPage'
import { CustomerHistoryPage } from '../../features/customer/pages/CustomerHistoryPage'
import { DispatcherPage } from '../../features/dispatcher/pages/DispatcherPage'
import { MerchantWorkspace } from '../../features/merchant/components/MerchantWorkspace'
import { MerchantPage } from '../../features/merchant/pages/MerchantPage'
import { MerchantOrdersDashboardPage } from '../../features/merchant/pages/MerchantOrdersDashboardPage'
import { MerchantOrderDetailPage } from '../../features/merchant/pages/MerchantOrderDetailPage'
import { MerchantNewOrderPage } from '../../features/merchant/pages/MerchantNewOrderPage'
import { MerchantWebhooksPage } from '../../features/merchant/pages/MerchantWebhooksPage'
import { MerchantEnrollmentPage } from '../../features/merchant/pages/MerchantEnrollmentPage'
import { MerchantCredentialsPage } from '../../features/merchant/pages/MerchantCredentialsPage'
import { LandingPage } from '../../features/public/LandingPage'
import { PublicTrackingPage } from '../../features/public/PublicTrackingPage'
import { NotFoundPage } from '../../features/public/NotFoundPage'
import { LoginPage, CallbackPage, LogoutPage, ProtectedRoute } from '../../auth/AuthPages'

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<LandingPage />} />
        <Route path="tracking" element={<PublicTrackingPage />} />
        <Route path="tracking/:trackingNumber" element={<PublicTrackingPage />} />
        <Route path="track" element={<Navigate to="/tracking" replace />} />
        <Route path="track/:trackingNumber" element={<PublicTrackingPage />} />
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
        <Route path="login" element={<LoginPage />} />
        <Route path="auth/callback" element={<CallbackPage />} />
        <Route path="logout" element={<LogoutPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
