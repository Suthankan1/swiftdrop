import { useEffect, useRef, useState } from 'react'
import { createDeliveryApi, DeliveryError, triggerBlobDownload } from '../api/delivery'

export function useReceiptDownload(deliveryApi: ReturnType<typeof createDeliveryApi>) {
  const [downloadingParcelId, setDownloadingParcelId] = useState<string | null>(null)
  const [receiptFeedback, setReceiptFeedback] = useState<{
    type: 'success' | 'error'
    message: string
  } | null>(null)

  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function handleDownloadReceipt(parcelId: string) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setDownloadingParcelId(parcelId)
    setReceiptFeedback(null)

    try {
      const { blob, filename } = await deliveryApi.downloadReceipt(parcelId, controller.signal)
      if (controller.signal.aborted) return
      triggerBlobDownload(blob, filename)
      setReceiptFeedback({
        type: 'success',
        message: `Official receipt (${filename}) downloaded successfully.`,
      })
    } catch (err) {
      if (controller.signal.aborted) return
      let message = 'Failed to download delivery receipt.'
      if (err instanceof DeliveryError) {
        if (err.kind === 'forbidden') {
          message = 'You are not authorized to download this receipt (ownership mismatch).'
        } else if (err.kind === 'not-found') {
          message = 'Receipt is unavailable or delivery is not yet completed.'
        } else if (err.kind === 'auth-required') {
          message = 'Your session has expired. Please sign in again.'
        } else {
          message = err.message
        }
      }
      setReceiptFeedback({ type: 'error', message })
    } finally {
      request.current = null
      if (!controller.signal.aborted) setDownloadingParcelId(null)
    }
  }

  return { downloadingParcelId, receiptFeedback, setReceiptFeedback, handleDownloadReceipt }
}
