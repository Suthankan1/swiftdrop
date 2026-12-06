import { Suspense, useState } from 'react'
import { useAuth } from '../../../auth/context'
import { FeedbackState } from '../../../components/ui/FeedbackState'
import { Outlet } from 'react-router'
import { MerchantNav } from './MerchantNav'

export function MerchantWorkspace() {
  const { snapshot } = useAuth()
  return <MerchantSections key={snapshot.subject} />
}

function MerchantSections() {
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(0)
  return (
    <div className="merchant-workspace">
      <div className="merchant-workspace-tabs">
        <div className="page-container">
          <MerchantNav />
        </div>
      </div>
      <Suspense fallback={<FeedbackState title="Loading section" tone="loading">Opening this page…</FeedbackState>}>
        <Outlet context={{ statusFilter, setStatusFilter, searchQuery, setSearchQuery, currentPage, setCurrentPage }} />
      </Suspense>
    </div>
  )
}
