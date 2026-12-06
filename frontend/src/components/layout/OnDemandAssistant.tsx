import { useState } from 'react'
import { useLocation } from 'react-router'
import type { AiDeliveryAssistant } from '../../features/ai/AiDeliveryAssistant'
import { AssistantLauncher } from './AssistantLauncher'
import { isAssistantCollapsedByDefault } from './navigation'

type AssistantRequest =
  | { locationKey: string; phase: 'loading' | 'failed' }
  | { locationKey: string; phase: 'loaded'; component: typeof AiDeliveryAssistant }

export function OnDemandAssistant({ onModalChange }: { onModalChange: (modal: boolean) => void }) {
  const location = useLocation()
  const [request, setRequest] = useState<AssistantRequest>()
  const [collapseOverride, setCollapseOverride] = useState<{ locationKey: string; collapsed: boolean }>()
  const collapsed = collapseOverride?.locationKey === location.key
    ? collapseOverride.collapsed
    : isAssistantCollapsedByDefault(location.pathname)

  async function openAssistant() {
    if (request?.phase === 'loading') return
    const locationKey = location.key
    setRequest({ locationKey, phase: 'loading' })
    try {
      const module = await import('../../features/ai/AiDeliveryAssistant')
      setRequest({ locationKey, phase: 'loaded', component: module.AiDeliveryAssistant })
    } catch {
      setRequest({ locationKey, phase: 'failed' })
    }
  }

  if (request?.phase === 'loaded') {
    const Assistant = request.component
    return <Assistant
      initialOpen={request.locationKey === location.key}
      initialCollapsed={collapsed}
      onModalChange={onModalChange}
    />
  }

  return (
    <>
      <AssistantLauncher
        isCollapsed={collapsed}
        loading={request?.phase === 'loading'}
        onToggle={() => { void openAssistant() }}
        onToggleCollapse={() => setCollapseOverride({ locationKey: location.key, collapsed: !collapsed })}
      />
      {request?.phase === 'loading' && <span className="sr-only" role="status">Loading Help Assistant</span>}
      {request?.phase === 'failed' && request.locationKey === location.key && (
        <div className="ai-assistant-load-error" role="alert">
          Help Assistant couldn’t load. <button type="button" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      )}
    </>
  )
}
