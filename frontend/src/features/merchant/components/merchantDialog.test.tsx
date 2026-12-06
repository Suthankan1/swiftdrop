import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiKeyCreatedModal } from './ApiKeyCreatedModal'
import { WebhookSecretAlert } from './WebhookSecretAlert'
import { WebhookDeliveryLogsModal } from './WebhookDeliveryLogsModal'
import { useMerchantDialog } from './useMerchantDialog'

const fixture = {
  keyId: 'fixture', name: 'Synthetic test key', keyPrefix: 'fixture', plaintextKey: 'synthetic-secret',
  scopes: ['parcels:read'], createdAt: '2026-11-14T00:00:00Z', expiresAt: '2026-11-15T00:00:00Z',
}
afterEach(() => vi.restoreAllMocks())

function FocusFixture({ busy, onClose }: { busy: boolean; onClose: () => void }) {
  const panel = useMerchantDialog(true, onClose, busy)
  return (
    <div role="dialog" aria-modal="true" aria-label="Focus fixture" tabIndex={-1} ref={panel}>
      <button hidden type="button">Hidden action</button>
      <button disabled={busy} type="button">First action</button>
      <button disabled={busy} type="button">Last action</button>
      <button tabIndex={-1} type="button">Programmatic action</button>
    </div>
  )
}

describe('merchant dialog feedback and keyboard behavior', () => {
  it('retries logs through the cancellable loader and aborts on close', async () => {
    const user = userEvent.setup()
    const fetchLogs = vi.fn<(id: string, page: number, size: number, signal?: AbortSignal) => Promise<{ totalElements: number; deliveries: [] }>>()
      .mockRejectedValueOnce(new Error('internal stack trace'))
      .mockImplementation(() => new Promise(() => {}))
    const view = render(<WebhookDeliveryLogsModal subscription={{
      subscriptionId: 'subscription-fixture', merchantId: 'merchant-fixture', httpsUrl: 'https://example.test/hooks',
      allowedEventTypes: ['parcel.status.changed.v1'], active: true, createdAt: '2026-11-14T00:00:00Z',
    }} onClose={vi.fn()} fetchDeliveries={fetchLogs} />)
    await user.click(await screen.findByRole('button', { name: 'Retry Loading' }))
    expect(fetchLogs).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/internal stack trace/)).not.toBeInTheDocument()
    expect(fetchLogs.mock.calls[1]?.slice(0, 3)).toEqual(['subscription-fixture', 0, 20])
    expect(screen.getByRole('heading', { name: 'Webhook Delivery Logs' })).toHaveFocus()
    const signal = fetchLogs.mock.calls[1]![3]!
    expect(signal.aborted).toBe(false)
    view.unmount()
    expect(signal.aborted).toBe(true)
  })
  it('does not claim a secret was copied when the clipboard rejects', async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    render(<ApiKeyCreatedModal createdKey={fixture} onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Copy API key to clipboard' }))
    expect(await screen.findByText(/Copy failed/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'API key copied to clipboard' })).not.toBeInTheDocument()
  })
  it('reports webhook secret copy failure accurately', async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    render(<WebhookSecretAlert secret="synthetic-secret" endpointUrl="https://example.test/hooks" onDismiss={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Copy signing secret to clipboard' }))
    expect(await screen.findByText(/Copy failed/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Signing secret copied to clipboard' })).not.toBeInTheDocument()
  })
  it('contains Tab focus, closes on Escape, and restores the opener', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const close = vi.fn()
    const view = render(<ApiKeyCreatedModal createdKey={fixture} onClose={close} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveFocus()
    const buttons = screen.getAllByRole('button').filter(button => dialog.contains(button))
    buttons.at(-1)!.focus()
    fireEvent.keyDown(buttons.at(-1)!, { key: 'Tab' })
    expect(buttons[0]).toHaveFocus()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(close).toHaveBeenCalledOnce()
    view.unmount()
    expect(opener).toHaveFocus()
    opener.remove()
  })
  it('wraps only visible sequential controls in both directions', () => {
    render(<FocusFixture busy={false} onClose={vi.fn()} />)
    const panel = screen.getByRole('dialog')
    const first = screen.getByRole('button', { name: 'First action' })
    const last = screen.getByRole('button', { name: 'Last action' })

    fireEvent.keyDown(panel, { key: 'Tab' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(first).toHaveFocus()
  })
  it('preserves focused controls on rerender and returns to the dialog if the busy state removes all tab stops', () => {
    const oldClose = vi.fn()
    const close = vi.fn()
    const view = render(<FocusFixture busy={false} onClose={oldClose} />)
    const panel = screen.getByRole('dialog')
    const action = screen.getByRole('button', { name: 'Last action' })
    action.focus()

    view.rerender(<FocusFixture busy={false} onClose={close} />)
    expect(action).toHaveFocus()
    view.rerender(<FocusFixture busy onClose={close} />)
    action.blur()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(panel).toHaveFocus()
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(close).not.toHaveBeenCalled()

    view.rerender(<FocusFixture busy={false} onClose={close} />)
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(close).toHaveBeenCalledOnce()
    expect(oldClose).not.toHaveBeenCalled()
  })
  it('leaves focus alone if the opener has been removed', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const view = render(<FocusFixture busy={false} onClose={vi.fn()} />)
    opener.remove()
    const restore = vi.spyOn(opener, 'focus')
    view.unmount()
    expect(restore).not.toHaveBeenCalled()
  })
})
