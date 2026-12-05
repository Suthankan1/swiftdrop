import { useState } from 'react'
import { useAuth } from '../../../auth/context'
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
      <Outlet context={{ statusFilter, setStatusFilter, searchQuery, setSearchQuery, currentPage, setCurrentPage }} />
    </div>
  )
}
