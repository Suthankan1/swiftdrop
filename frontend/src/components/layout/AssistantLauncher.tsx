import type { Ref } from 'react'
import { SparkleIcon } from '../ui/icons'

interface AssistantLauncherProps {
  isCollapsed: boolean
  isOpen?: boolean
  isModal?: boolean
  loading?: boolean
  onToggle: () => void
  onToggleCollapse: () => void
  buttonRef?: Ref<HTMLButtonElement>
}

export function AssistantLauncher({
  isCollapsed,
  isOpen = false,
  isModal = false,
  loading = false,
  onToggle,
  onToggleCollapse,
  buttonRef,
}: AssistantLauncherProps) {
  const collapsed = isCollapsed ? ' is-collapsed' : ''
  const collapseLabel = isCollapsed ? 'Expand Help Assistant button' : 'Collapse Help Assistant button'
  return (
    <div className={`ai-assistant-launcher-group${collapsed}`} inert={isModal}>
      <button
        ref={buttonRef}
        type="button"
        className={`ai-assistant-launcher${collapsed}`}
        onClick={onToggle}
        aria-label={isOpen ? 'Close Help Assistant' : 'Open Help Assistant'}
        aria-expanded={isOpen}
        aria-busy={loading}
      >
        <span className="ai-launcher-icon" aria-hidden="true"><SparkleIcon /></span>
        <span className="ai-launcher-text">Help Assistant</span>
      </button>
      {!isOpen && (
        <button
          type="button"
          className="ai-launcher-collapse-toggle"
          onClick={onToggleCollapse}
          aria-label={collapseLabel}
          title={collapseLabel}
        >
          <span aria-hidden="true">{isCollapsed ? '◀' : '–'}</span>
        </button>
      )}
    </div>
  )
}
