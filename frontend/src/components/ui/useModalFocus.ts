import { useEffect, useRef } from 'react'

const tabStops = 'button, input, select, textarea, a[href], summary, [tabindex]'

function canTabTo(control: HTMLElement) {
  return control.tabIndex >= 0
    && !control.matches(':disabled, input[type="hidden"]')
    && !control.closest('[hidden], [inert]')
    && getComputedStyle(control).visibility === 'visible'
    && (control.checkVisibility?.() ?? getComputedStyle(control).display !== 'none')
}

/** Manages initial focus, keyboard containment and restoration while a panel is modal. */
export function useModalFocus(
  active: boolean,
  onClose: () => void,
  { busy = false, restoreOpener = true }: { busy?: boolean; restoreOpener?: boolean } = {},
) {
  const panel = useRef<HTMLDivElement>(null)
  const state = useRef({ onClose, busy })

  useEffect(() => {
    state.current = { onClose, busy }
  }, [onClose, busy])

  useEffect(() => {
    const node = panel.current
    if (!active || !node) return
    const opener = document.activeElement
    if (!node.contains(opener)) node.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const focused = document.activeElement
      const otherDialog = focused?.closest('[aria-modal="true"]')
      if (otherDialog && otherDialog !== node) return

      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!state.current.busy) state.current.onClose()
        return
      }
      if (event.key !== 'Tab') return

      const controls = Array.from(node.querySelectorAll<HTMLElement>(tabStops)).filter(canTabTo)
      const first = controls[0]
      if (!first) {
        event.preventDefault()
        node.focus()
        return
      }

      const last = controls.at(-1) ?? first
      if (focused === node || !node.contains(focused) || (event.shiftKey ? focused === first : focused === last)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (restoreOpener && opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [active, restoreOpener])

  return panel
}
