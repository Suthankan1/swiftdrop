import { useState, type FormEvent } from 'react'
import { useMerchantDialog } from './useMerchantDialog'
import { Button } from '../../../components/ui/Button'
import type { CreateApiKeyRequest } from '../api/credentialsContracts'

interface ApiKeyCreateFormModalProps {
  isOpen: boolean
  isSubmitting: boolean
  apiError?: string | null
  onClose: () => void
  onSubmit: (request: CreateApiKeyRequest) => Promise<void>
}

const BOOKING_PERMISSION = 'parcels:create'

export function ApiKeyCreateFormModal({
  isOpen,
  isSubmitting,
  apiError,
  onClose,
  onSubmit,
}: ApiKeyCreateFormModalProps) {
  const dialog = useMerchantDialog(isOpen, onClose, isSubmitting)
  const [name, setName] = useState('')
  const [expiresInDays, setExpiresInDays] = useState<number>(90)
  const [validationError, setValidationError] = useState<string | null>(null)

  if (!isOpen) return null

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setValidationError(null)

    const trimmedName = name.trim()
    if (!trimmedName) {
      setValidationError('Key name is required.')
      return
    }
    if (trimmedName.length > 100) {
      setValidationError('Key name must be 100 characters or fewer.')
      return
    }
    if (isNaN(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
      setValidationError('Expiration must be between 1 and 365 days.')
      return
    }

    await onSubmit({
      name: trimmedName,
      scopes: [BOOKING_PERMISSION],
      expiresInDays,
    })
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-panel"
        role="dialog"
        ref={dialog}
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="create-key-modal-heading"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="create-key-modal-heading" className="modal-title">Generate Merchant API Key</h2>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close dialog"
            onClick={onClose}
            disabled={isSubmitting}
          >
            ×
          </button>
        </div>

        {validationError && (
          <div className="form-alert form-alert-error" role="alert">
            {validationError}
          </div>
        )}

        {apiError && (
          <div className="form-alert form-alert-error" role="alert">
            {apiError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="credential-form">
          <div className="form-field">
            <label htmlFor="api-key-name" className="form-label">
              Key Name <span className="required-indicator">*</span>
            </label>
            <input
              id="api-key-name"
              type="text"
              className="form-input"
              placeholder="e.g. Online store"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={isSubmitting}
              maxLength={100}
              required
            />
          </div>

          <div className="form-field">
            <p className="form-label">Permission</p>
            <code>{BOOKING_PERMISSION}</code>
            <span className="field-hint">Create delivery orders with the Merchant Orders API.</span>
          </div>

          <div className="form-field">
            <label htmlFor="api-key-expiration" className="form-label">
              Expiration in Days
            </label>
            <input
              id="api-key-expiration"
              type="number"
              className="form-input"
              min={1}
              max={365}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(parseInt(e.target.value, 10) || 90)}
              disabled={isSubmitting}
            />
            <span className="field-hint">1 to 365 days.</span>
          </div>

          <div className="modal-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isSubmitting}
              isLoading={isSubmitting}
              loadingText="Generating..."
            >
              Generate Key
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
