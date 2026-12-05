import { focusTaskHeading } from '../../../components/ui/focusTaskHeading'
import { packagePresets } from '../components/packagePresets'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../auth/context'
import { Button } from '../../../components/ui/Button'
import { Badge } from '../../../components/ui/Badge'
import { createPricingApi, PricingError } from '../api/pricing'
import { createDeliveryApi, DeliveryError } from '../api/delivery'
import type { QuoteRequest, QuoteResponse, ZoneItem } from '../api/pricingContracts'
import type { BookParcelRequest } from '../api/deliveryContracts'
import { CustomerNav } from '../components/CustomerNav'
import { formatCurrency } from '../components/customerUiUtils'


function QuoteCountdown({ expiresAt, expired }: { expiresAt: string; expired: boolean }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (expired) return
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [expired])
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000))
  return <div className="quote-timer-badge">
    {expired ? <strong>Quote Expired — Recalculate to book</strong> :
      <span>Quote valid for: <strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong></span>}
    <span className="visually-hidden" role="status">{expired ? 'Quote expired.' : seconds < 180 ? 'Less than three minutes remaining.' : ''}</span>
  </div>
}

export function CustomerQuotePage() {
  const auth = useAuth()
  return <BookingWorkspace key={auth.snapshot.subject ?? 'guest'} />
}

function BookingWorkspace() {
  const auth = useAuth()
  const navigate = useNavigate()
  const command = useRef<AbortController | null>(null)
  useEffect(() => () => command.current?.abort(), [])

  // Form IDs for accessibility
  const pickupZoneId = useId()
  const dropoffZoneId = useId()
  const weightId = useId()
  const lengthId = useId()
  const widthId = useId()
  const heightId = useId()
  const pickupAddressId = useId()
  const dropoffAddressId = useId()
  const recipientNameId = useId()
  const recipientPhoneId = useId()
  const deliveryNotesId = useId()

  const pricingApi = useMemo(
    () =>
      createPricingApi({
        getAccessToken: auth.getAccessToken,
      }),
    [auth.getAccessToken],
  )

  const deliveryApi = useMemo(
    () =>
      createDeliveryApi({
        getAccessToken: auth.getAccessToken,
      }),
    [auth.getAccessToken],
  )

  // Fetch active zones
  const zonesQuery = useQuery({
    queryKey: ['public', 'pricing-zones'],
    queryFn: async ({ signal }) => {
      const res = await pricingApi.listZones(signal)
      return res.zones
    },
    staleTime: 60_000,
  })

  // Only zones confirmed by the pricing service are offered; there is no hardcoded fallback.
  const availableZones = useMemo<readonly ZoneItem[]>(() => zonesQuery.data ?? [], [zonesQuery.data])
  const zoneName = (code: string) => availableZones.find(zone => zone.zoneCode === code)?.name ?? code
  const zonesUnavailable = zonesQuery.isError || (zonesQuery.isSuccess && availableZones.length === 0)

  // Quote calculation parameters
  const [pickupZone, setPickupZone] = useState('')
  const [dropoffZone, setDropoffZone] = useState('')
  const hasPickup = availableZones.some(zone => zone.zoneCode === pickupZone)
  const hasDropoff = availableZones.some(zone => zone.zoneCode === dropoffZone)
  const [weightKg, setWeightKg] = useState('2.5')
  const [lengthCm, setLengthCm] = useState('30')
  const [widthCm, setWidthCm] = useState('20')
  const [heightCm, setHeightCm] = useState('15')
  const [serviceTier, setServiceTier] = useState<'STANDARD' | 'EXPRESS'>('STANDARD')

  // Validation feedback
  const [formValidationErrors, setFormValidationErrors] = useState<Record<string, string>>({})

  if (zonesQuery.isSuccess && ((pickupZone && !hasPickup) || (dropoffZone && !hasDropoff))) {
    const errors = { ...formValidationErrors }
    if (pickupZone && !hasPickup) {
      setPickupZone('')
      errors.pickupZone = 'This pickup area is no longer available. Choose another area.'
    }
    if (dropoffZone && !hasDropoff) {
      setDropoffZone('')
      errors.dropoffZone = 'This delivery area is no longer available. Choose another area.'
    }
    setFormValidationErrors(errors)
  }

  // Quote State
  const [rawQuote, setRawQuote] = useState<QuoteResponse | null>(null)
  const [quotedInputs, setQuotedInputs] = useState<string | null>(null)
  // A quote only applies to the exact inputs it was calculated for; any change requires a new quote.
  const currentInputs = [pickupZone, dropoffZone, weightKg, lengthCm, widthCm, heightCm, serviceTier].join('|')
  const [attempt, setAttempt] = useState<{ payload: BookParcelRequest; key: string; price: QuoteResponse } | null>(null)
  const quote = attempt?.price ?? (rawQuote && hasPickup && hasDropoff && quotedInputs === currentInputs ? rawQuote : null)
  const [isCalculating, setIsCalculating] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)

  const [expiredQuote, setExpiredQuote] = useState<string | null>(null)
  const priceHeading = useRef<HTMLHeadingElement>(null)

  // Booking Intake State
  const [pickupAddress, setPickupAddress] = useState('')
  const [dropoffAddress, setDropoffAddress] = useState('')
  const [recipientName, setRecipientName] = useState('')
  const [recipientPhone, setRecipientPhone] = useState('')
  const [deliveryNotes, setDeliveryNotes] = useState('')

  // Stable client-generated idempotency key
  const [idempotencyKey, setIdempotencyKey] = useState<string>('')

  // Booking action state
  const [isBooking, setIsBooking] = useState(false)
  const [bookingError, setBookingError] = useState<string | null>(null)
  const [bookingFieldErrors, setBookingFieldErrors] = useState<Record<string, string>>({})

  const quoteFieldIds: Record<string, string> = useMemo(() => ({
    pickupZone: pickupZoneId,
    dropoffZone: dropoffZoneId,
    weight: weightId,
    length: lengthId,
    width: widthId,
    height: heightId,
  }), [pickupZoneId, dropoffZoneId, weightId, lengthId, widthId, heightId])
  const bookingFieldIds: Record<string, string> = useMemo(() => ({
    pickupAddress: pickupAddressId,
    dropoffAddress: dropoffAddressId,
    recipientName: recipientNameId,
    recipientPhone: recipientPhoneId,
    deliveryNotes: deliveryNotesId,
  }), [pickupAddressId, dropoffAddressId, recipientNameId, recipientPhoneId, deliveryNotesId])

  useEffect(() => {
    const firstInvalid = ['pickupZone', 'dropoffZone', 'weight', 'length', 'width', 'height']
      .find((field) => formValidationErrors[field])
    const fieldId = firstInvalid ? quoteFieldIds[firstInvalid] : undefined
    if (fieldId) {
      document.getElementById(fieldId)?.focus()
    }
  }, [formValidationErrors, quoteFieldIds])

  useEffect(() => {
    const firstInvalid = ['pickupAddress', 'dropoffAddress', 'recipientName', 'recipientPhone', 'deliveryNotes']
      .find((field) => bookingFieldErrors[field])
    const fieldId = firstInvalid ? bookingFieldIds[firstInvalid] : undefined
    if (fieldId) {
      document.getElementById(fieldId)?.focus()
    }
  }, [bookingFieldErrors, bookingFieldIds])

  useEffect(() => {
    if (!quote) return
    focusTaskHeading(priceHeading.current)
    const timer = window.setTimeout(() => setExpiredQuote(quote.quoteId), Math.max(0, Date.parse(quote.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [quote])
  const isQuoteExpired = Boolean(quote && (quote.isExpired || expiredQuote === quote.quoteId))

  // Calculated Volumetric Weight helper: (L * W * H) / 5000
  const volumetricWeightPreview = useMemo(() => {
    const l = parseFloat(lengthCm) || 0
    const w = parseFloat(widthCm) || 0
    const h = parseFloat(heightCm) || 0
    return ((l * w * h) / 5000).toFixed(2)
  }, [lengthCm, widthCm, heightCm])

  // Validate quote parameters
  function validateQuoteInputs(): boolean {
    const errors: Record<string, string> = {}
    const weightNum = Number(weightKg)
    const lengthNum = Number(lengthCm)
    const widthNum = Number(widthCm)
    const heightNum = Number(heightCm)

    if (isNaN(weightNum) || weightNum < 0.01 || weightNum > 30.0) {
      errors.weight = 'Weight must be between 0.01 kg and 30.00 kg.'
    } else if (Number(weightNum.toFixed(2)) !== weightNum) {
      errors.weight = 'Enter weight with up to two decimal places.'
    }
    if (!Number.isInteger(lengthNum) || lengthNum < 1 || lengthNum > 150) {
      errors.length = 'Length must be a whole number between 1 cm and 150 cm.'
    }
    if (!Number.isInteger(widthNum) || widthNum < 1 || widthNum > 150) {
      errors.width = 'Width must be a whole number between 1 cm and 150 cm.'
    }
    if (!Number.isInteger(heightNum) || heightNum < 1 || heightNum > 150) {
      errors.height = 'Height must be a whole number between 1 cm and 150 cm.'
    }
    if (!hasPickup) {
      errors.pickupZone = 'Please select a pickup zone.'
    }
    if (!hasDropoff) {
      errors.dropoffZone = 'Please select a dropoff zone.'
    }

    setFormValidationErrors(errors)
    return Object.keys(errors).length === 0
  }

  // Handle Calculate Quote
  async function handleCalculateQuote(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (attempt || command.current || isCalculating || zonesUnavailable || !validateQuoteInputs()) return

    setIsCalculating(true)
    setQuoteError(null)
    setBookingError(null)

    const requestPayload: QuoteRequest = {
      pickupZone,
      dropoffZone,
      weightKg: Number(weightKg),
      lengthCm: Number(lengthCm),
      widthCm: Number(widthCm),
      heightCm: Number(heightCm),
      serviceTier,
    }

    try {
      const calculatedQuote = await pricingApi.calculateQuote(requestPayload)
      setExpiredQuote(Date.parse(calculatedQuote.expiresAt) <= Date.now() ? calculatedQuote.quoteId : null)
      setRawQuote(calculatedQuote)
      setQuotedInputs(currentInputs)
      // Generate a stable idempotency key for this new quote session
      const newKey = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0
            const v = c === 'x' ? r : (r & 0x3) | 0x8
            return v.toString(16)
          })
      setIdempotencyKey(newKey)
    } catch (err) {
      if (err instanceof PricingError) {
        setQuoteError(err.message)
      } else {
        setQuoteError('Unable to calculate delivery quote. Please try again.')
      }
    } finally {
      setIsCalculating(false)
    }
  }

  // Validate booking address and recipient inputs
  function validateBookingInputs(): boolean {
    const errors: Record<string, string> = {}
    if (!pickupAddress.trim()) {
      errors.pickupAddress = 'Pickup street address is required.'
    } else if (pickupAddress.length > 2000) {
      errors.pickupAddress = 'Pickup address must not exceed 2000 characters.'
    }

    if (!dropoffAddress.trim()) {
      errors.dropoffAddress = 'Dropoff street address is required.'
    } else if (dropoffAddress.length > 2000) {
      errors.dropoffAddress = 'Dropoff address must not exceed 2000 characters.'
    }

    if (!recipientName.trim()) {
      errors.recipientName = 'Recipient name is required.'
    } else if (recipientName.length > 255) {
      errors.recipientName = 'Recipient name must not exceed 255 characters.'
    }

    if (!recipientPhone.trim()) {
      errors.recipientPhone = 'Recipient phone number is required.'
    } else if (!/^\+94[0-9]{9}$/.test(recipientPhone.trim())) {
      errors.recipientPhone = 'Phone number must be in +94XXXXXXXXX format (e.g. +94704038632).'
    }

    if (deliveryNotes.length > 2000) {
      errors.deliveryNotes = 'Delivery notes must not exceed 2000 characters.'
    }

    setBookingFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  function clearQuoteFieldError(field: string) {
    setFormValidationErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  function clearBookingFieldError(field: string) {
    setBookingFieldErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  function fieldDescribedBy(field: string, hintId?: string) {
    const errorId = `${quoteFieldIds[field] || bookingFieldIds[field]}-error`
    return [hintId, formValidationErrors[field] || bookingFieldErrors[field] ? errorId : undefined]
      .filter(Boolean)
      .join(' ') || undefined
  }

  // Handle Confirm Booking
  async function handleConfirmBooking(e: React.FormEvent) {
    e.preventDefault()
    if (!quote || command.current || isCalculating) return
    if (!attempt && (isQuoteExpired || Date.parse(quote.expiresAt) <= Date.now())) {
      setBookingError('Quote has expired. Please recalculate your quote to continue.')
      return
    }
    if (!attempt && !validateBookingInputs()) return
    const controller = new AbortController()
    command.current = controller

    setIsBooking(true)
    setBookingError(null)

    const bookingPayload: BookParcelRequest = attempt?.payload ?? {
      quoteId: quote.quoteId,
      pickupAddress: pickupAddress.trim(),
      dropoffAddress: dropoffAddress.trim(),
      recipientName: recipientName.trim(),
      recipientPhone: recipientPhone.trim(),
      deliveryNotes: deliveryNotes.trim() || undefined,
    }

    const currentAttempt = attempt ?? { payload: bookingPayload, key: idempotencyKey, price: quote }
    setAttempt(currentAttempt)
    try {
      const bookedParcel = await deliveryApi.bookParcel(currentAttempt.payload, currentAttempt.key, controller.signal)
      if (controller.signal.aborted) return
      // Navigate to confirmed booking screen passing the created parcel model
      navigate(`/customer/booking/confirmed/${encodeURIComponent(bookedParcel.parcelId)}`, {
        state: { parcel: bookedParcel },
      })
    } catch (err) {
      if (controller.signal.aborted) return
      if (!(err instanceof DeliveryError) || err.kind === 'unavailable' || err.kind === 'invalid-response') {
        setBookingError('We could not confirm whether this parcel was booked. Check My deliveries or retry this same booking.')
      } else {
        setAttempt(null)
        if (err.kind === 'conflict') {
          setBookingError('This quote has already been used. Check My deliveries for the parcel.')
        } else if (err.kind === 'expired') {
          setExpiredQuote(quote.quoteId)
          setBookingError('This quote has expired. Please recalculate your quote before booking.')
        } else if (err.kind === 'validation-error') {
          setBookingError(err.message || 'Validation error in booking details.')
        } else if (err.kind === 'forbidden') {
          setBookingError('You do not have customer authorization to create a booking.')
        } else if (err.kind === 'auth-required') {
          setBookingError('Your session has expired. Please sign in again.')
        } else {
          setBookingError(err.message || 'Delivery service was unable to confirm your booking.')
        }
      }
    } finally {
      command.current = null
      if (!controller.signal.aborted) setIsBooking(false)
    }
  }

  return (
    <div className="page-container customer-page customer-quote-page">
      <header className="page-heading">
        <p className="eyebrow">Customer space</p>
        <h1>Send a parcel</h1>
        <p className="muted">
          Get a fixed delivery price, then book your parcel.
        </p>
      </header>

      <CustomerNav />

      {zonesQuery.isPending && <p role="status">Loading delivery areas…</p>}
      {zonesUnavailable && (
        <div className="feedback-banner is-error" role="alert">
          <span>{zonesQuery.isError ? 'Couldn’t load delivery areas.' : 'No delivery areas available.'}</span>
          <Button type="button" variant="secondary" size="sm" disabled={zonesQuery.isFetching} onClick={() => void zonesQuery.refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Quote calculation error feedback */}
      {quoteError && (
        <div className="feedback-banner is-error" role="alert" aria-live="assertive">
          <span>{quoteError}</span>
          <button
            type="button"
            className="feedback-dismiss"
            onClick={() => setQuoteError(null)}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Quote & Booking Workflow Grid */}
      <div className="quote-workflow-grid">
        {/* Left Column: Quote Parameters Form */}
        <div className="card quote-form-card">
          <div className="card-header">
            <h2>1. Get a price</h2>
            <p className="muted text-sm">
              Choose the pickup and delivery areas, then enter the parcel measurements.
            </p>
          </div>

          <form onSubmit={handleCalculateQuote} noValidate>
            <fieldset className="booking-price-fields" disabled={!!attempt || isCalculating || isBooking}>
            <div className="form-group-grid">
              <div className="form-group">
                <label htmlFor={pickupZoneId}>Pickup Zone</label>
                <select
                  id={pickupZoneId}
                  className="form-control"
                  value={pickupZone}
                  onChange={(e) => {
                    setPickupZone(e.target.value)
                    clearQuoteFieldError('pickupZone')
                  }}
                  disabled={isCalculating || isBooking}
                  aria-invalid={Boolean(formValidationErrors.pickupZone)}
                  aria-describedby={fieldDescribedBy('pickupZone')}
                >
                  <option value="">Choose pickup area</option>
                  {availableZones.map((z) => (
                    <option key={z.zoneCode} value={z.zoneCode}>
                      {z.name} ({z.zoneCode}) — ~{z.standardTransitHours}h transit
                    </option>
                  ))}
                </select>
                {formValidationErrors.pickupZone && (
                  <p id={`${pickupZoneId}-error`} className="form-error" role="alert">
                    {formValidationErrors.pickupZone}
                  </p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor={dropoffZoneId}>Dropoff Zone</label>
                <select
                  id={dropoffZoneId}
                  className="form-control"
                  value={dropoffZone}
                  onChange={(e) => {
                    setDropoffZone(e.target.value)
                    clearQuoteFieldError('dropoffZone')
                  }}
                  disabled={isCalculating || isBooking}
                  aria-invalid={Boolean(formValidationErrors.dropoffZone)}
                  aria-describedby={fieldDescribedBy('dropoffZone')}
                >
                  <option value="">Choose delivery area</option>
                  {availableZones.map((z) => (
                    <option key={z.zoneCode} value={z.zoneCode}>
                      {z.name} ({z.zoneCode}) — ~{z.standardTransitHours}h transit
                    </option>
                  ))}
                </select>
                {formValidationErrors.dropoffZone && (
                  <p id={`${dropoffZoneId}-error`} className="form-error" role="alert">
                    {formValidationErrors.dropoffZone}
                  </p>
                )}
              </div>
            </div>

            <Button type="button" variant="secondary" disabled={isCalculating || isBooking}
              onClick={() => { setPickupZone(dropoffZone); setDropoffZone(pickupZone) }}>Swap areas</Button>

            {/* Package Size Quick Presets */}
            <div className="size-presets-bar" style={{ marginBottom: '16px' }}>
              <label className="field-label" style={{ display: 'block', marginBottom: '6px', fontSize: '0.85rem', fontWeight: 600 }}>
                Quick Package Size Presets:
              </label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {packagePresets.map((preset) => (
                  <Button
                    key={preset.label}
                    variant="tonal"
                    size="sm"
                    style={{ minHeight: '32px', padding: '4px 10px', fontSize: '0.8rem' }}
                    onClick={() => {
                      setWeightKg(preset.weight)
                      setLengthCm(preset.l)
                      setWidthCm(preset.w)
                      setHeightCm(preset.h)
                      clearQuoteFieldError('weight')
                      clearQuoteFieldError('length')
                      clearQuoteFieldError('width')
                      clearQuoteFieldError('height')
                    }}
                  >
                    {preset.label} · {preset.l} × {preset.w} × {preset.h} cm
                  </Button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label htmlFor={weightId}>Physical Weight (kg)</label>
              <input
                id={weightId}
                type="number"
                step="0.01"
                min="0.01"
                max="30.00"
                className="form-control"
                placeholder="e.g. 2.50"
                value={weightKg}
                onChange={(e) => {
                  setWeightKg(e.target.value)
                  clearQuoteFieldError('weight')
                }}
                disabled={isCalculating || isBooking}
                aria-invalid={Boolean(formValidationErrors.weight)}
                aria-describedby={fieldDescribedBy('weight', 'weight-hint')}
              />
              <span id="weight-hint" className="form-hint">
                Standard courier parcel limit: 0.01 kg to 30.00 kg.
              </span>
              {formValidationErrors.weight && (
              <p id={`${weightId}-error`} className="form-error" role="alert">
                {formValidationErrors.weight}
              </p>
              )}
            </div>

            <div className="dimensions-grid">
              <div className="form-group">
                <label htmlFor={lengthId}>Length (cm)</label>
                <input
                  id={lengthId}
                  type="number"
                  min="1"
                  max="150"
                  className="form-control"
                  placeholder="30"
                  value={lengthCm}
                  onChange={(e) => {
                    setLengthCm(e.target.value)
                    clearQuoteFieldError('length')
                  }}
                  disabled={isCalculating || isBooking}
                  aria-invalid={Boolean(formValidationErrors.length)}
                  aria-describedby={fieldDescribedBy('length')}
                />
                {formValidationErrors.length && (
                  <p id={`${lengthId}-error`} className="form-error" role="alert">
                    {formValidationErrors.length}
                  </p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor={widthId}>Width (cm)</label>
                <input
                  id={widthId}
                  type="number"
                  min="1"
                  max="150"
                  className="form-control"
                  placeholder="20"
                  value={widthCm}
                  onChange={(e) => {
                    setWidthCm(e.target.value)
                    clearQuoteFieldError('width')
                  }}
                  disabled={isCalculating || isBooking}
                  aria-invalid={Boolean(formValidationErrors.width)}
                  aria-describedby={fieldDescribedBy('width')}
                />
                {formValidationErrors.width && (
                  <p id={`${widthId}-error`} className="form-error" role="alert">
                    {formValidationErrors.width}
                  </p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor={heightId}>Height (cm)</label>
                <input
                  id={heightId}
                  type="number"
                  min="1"
                  max="150"
                  className="form-control"
                  placeholder="15"
                  value={heightCm}
                  onChange={(e) => {
                    setHeightCm(e.target.value)
                    clearQuoteFieldError('height')
                  }}
                  disabled={isCalculating || isBooking}
                  aria-invalid={Boolean(formValidationErrors.height)}
                  aria-describedby={fieldDescribedBy('height')}
                />
                {formValidationErrors.height && (
                  <p id={`${heightId}-error`} className="form-error" role="alert">
                    {formValidationErrors.height}
                  </p>
                )}
              </div>
            </div>

            <details className="volumetric-helper-note"><summary>How parcel size affects price</summary>
              <span>Estimated Volumetric Weight:</span>
              <strong>{volumetricWeightPreview} kg</strong>
              <small className="muted">(L × W × H / 5000)</small>
            </details>

            {/* Service Tier Comparison Selection */}
            <div className="service-tier-selection" style={{ margin: '14px 0', padding: '12px', background: 'var(--sd-surface-card, #f8fafc)', borderRadius: '8px', border: '1px solid var(--sd-border, #e2e8f0)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Delivery Speed Tier:</span>
                <Badge variant={serviceTier === 'EXPRESS' ? 'accent' : 'primary'} size="sm">
                  {serviceTier === 'EXPRESS' ? '⚡ Same Day' : '🚚 Standard'}
                </Badge>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button
                  size="sm"
                  variant={serviceTier === 'STANDARD' ? 'primary' : 'tonal'}
                  aria-pressed={serviceTier === 'STANDARD'}
                  style={{ flex: 1, minHeight: '34px', fontSize: '0.8rem' }}
                  onClick={() => setServiceTier('STANDARD')}
                >
                  Standard
                </Button>
                <Button
                  size="sm"
                  variant={serviceTier === 'EXPRESS' ? 'accent' : 'tonal'}
                  aria-pressed={serviceTier === 'EXPRESS'}
                  style={{ flex: 1, minHeight: '34px', fontSize: '0.8rem' }}
                  onClick={() => setServiceTier('EXPRESS')}
                >
                  Same Day (surcharge applies)
                </Button>
              </div>
            </div>

            <div className="form-actions-row">
              <Button
                type="submit"
                variant="primary"
                disabled={isCalculating || isBooking || zonesUnavailable || !hasPickup || !hasDropoff}
                isLoading={isCalculating}
                loadingText="Getting price…"
              >
                {quote ? 'Get updated price' : 'Get price'}
              </Button>
            </div>
            </fieldset>
          </form>
        </div>

        {/* Right Column: Quote Result & Booking Form */}
        <div className="quote-result-column">
          {!quote && !isCalculating && (
            <aside className="card quote-info-card" aria-labelledby="pricing-info-heading">
              <h2 id="pricing-info-heading">How pricing works</h2>
              <p>
                Your price is fixed for 15 minutes after you get a quote.
              </p>
              <ul className="pricing-benefit-list">
                <li>
                  <strong>Weight:</strong> we charge for the actual weight or the size-based weight, whichever is higher.
                </li>
                <li>
                  <strong>Zones:</strong> the price depends on the pickup and drop-off zones.
                </li>
                <li>
                  <strong>No double bookings:</strong> pressing Book twice still books one parcel.
                </li>
              </ul>
            </aside>
          )}

          {isCalculating && (
            <div className="card loading-quote-card" aria-busy="true">
              <span className="btn-spinner large" aria-hidden="true" />
              <p>Working out your price…</p>
            </div>
          )}

          {quote && (
            <>
              {/* Calculated Quote Details Card */}
              <div className="card quote-details-card" aria-labelledby="quote-summary-heading">
                <div className="quote-card-header">
                  <div>
                    <p className="eyebrow">Calculated Quote</p>
                    <h2 id="quote-summary-heading" ref={priceHeading} tabIndex={-1}>Guaranteed Price</h2>
                  </div>
                  <span className={`size-badge size-badge-${quote.sizeCategory.toLowerCase()}`}>
                    {quote.sizeCategory} Parcel
                  </span>
                </div>

                <div className="quote-price-hero">
                  <div className="quote-amount font-numeric">
                    {formatCurrency(quote.totalAmountMinorUnits, quote.currency)}
                  </div>
                </div>

                <p>{zoneName(quote.pickupZone)} → {zoneName(quote.dropoffZone)} · {quote.serviceTier === 'EXPRESS' ? 'Same day' : 'Standard'}</p>
                {!attempt && <QuoteCountdown expiresAt={quote.expiresAt} expired={isQuoteExpired} />}

                {isQuoteExpired && !attempt && (
                  <div className="expired-callout">
                    <p>
                      Get a fresh price to continue. Your booking details are saved on this page.
                    </p>
                    <Button
                      variant="secondary"
                      onClick={() => handleCalculateQuote()}
                      disabled={isCalculating}
                    >
                      Refresh Quote Rate
                    </Button>
                  </div>
                )}

                {/* Pricing Breakdown Table */}
                <details><summary>Price breakdown</summary>
                <dl className="quote-breakdown-list">
                  <div className="breakdown-row">
                    <dt>Base Fee</dt>
                    <dd className="font-numeric">{formatCurrency(quote.baseFeeMinorUnits, quote.currency)}</dd>
                  </div>
                  <div className="breakdown-row">
                    <dt>Weight Surcharge</dt>
                    <dd className="font-numeric">{formatCurrency(quote.weightSurchargeMinorUnits, quote.currency)}</dd>
                  </div>
                  {quote.serviceTier === 'EXPRESS' && (
                    <div className="breakdown-row">
                      <dt>Same Day Surcharge</dt>
                      <dd className="font-numeric">{formatCurrency(quote.expressSurchargeMinorUnits ?? 0, quote.currency)}</dd>
                    </div>
                  )}
                  <div className="breakdown-row">
                    <dt>Chargeable Weight</dt>
                    <dd className="font-numeric">{quote.chargeableWeightKg.toFixed(2)} kg</dd>
                  </div>
                  <div className="breakdown-row sub-row">
                    <dt>Physical Weight</dt>
                    <dd className="font-numeric">{quote.weightKg.toFixed(2)} kg</dd>
                  </div>
                  <div className="breakdown-row sub-row">
                    <dt>Volumetric Weight</dt>
                    <dd className="font-numeric">{quote.volumetricWeightKg.toFixed(2)} kg</dd>
                  </div>
                  <div className="breakdown-row">
                    <dt>Route</dt>
                    <dd>{zoneName(quote.pickupZone)} → {zoneName(quote.dropoffZone)}</dd>
                  </div>
                </dl></details>
              </div>

              {/* Booking Intake Card */}
              {(!isQuoteExpired || attempt) && (
                <div className="card booking-intake-card">
                  <div className="card-header">
                    <h2>2. Add addresses and recipient</h2>
                    <p className="muted text-sm">
                      Enter pickup address and recipient contact details to confirm dispatch.
                    </p>
                  </div>

                  {bookingError && (
                    <div className="feedback-banner is-error" role="alert" aria-live="assertive">
                      <span>{bookingError} <Link to="/customer/history">My deliveries</Link></span>
                      <button
                        type="button"
                        className="feedback-dismiss"
                        onClick={() => setBookingError(null)}
                        aria-label="Dismiss booking error"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleConfirmBooking} noValidate>
                    <div className="form-group">
                      <label htmlFor={pickupAddressId}>Pickup Street Address</label>
                      <textarea
                        id={pickupAddressId}
                        rows={2}
                        className="form-control"
                        placeholder="e.g. 123 Galle Road, Colombo 03"
                        value={pickupAddress}
                        onChange={(e) => {
                          setPickupAddress(e.target.value)
                          clearBookingFieldError('pickupAddress')
                        }}
                        disabled={isBooking || !!attempt}
                        required
                        aria-invalid={Boolean(bookingFieldErrors.pickupAddress)}
                        aria-describedby={fieldDescribedBy('pickupAddress')}
                      />
                      {bookingFieldErrors.pickupAddress && (
                        <p id={`${pickupAddressId}-error`} className="form-error" role="alert">
                          {bookingFieldErrors.pickupAddress}
                        </p>
                      )}
                    </div>

                    <div className="form-group">
                      <label htmlFor={dropoffAddressId}>Dropoff Street Address</label>
                      <textarea
                        id={dropoffAddressId}
                        rows={2}
                        className="form-control"
                        placeholder="e.g. 45 Kandy Road, Gampaha"
                        value={dropoffAddress}
                        onChange={(e) => {
                          setDropoffAddress(e.target.value)
                          clearBookingFieldError('dropoffAddress')
                        }}
                        disabled={isBooking || !!attempt}
                        required
                        aria-invalid={Boolean(bookingFieldErrors.dropoffAddress)}
                        aria-describedby={fieldDescribedBy('dropoffAddress')}
                      />
                      {bookingFieldErrors.dropoffAddress && (
                        <p id={`${dropoffAddressId}-error`} className="form-error" role="alert">
                          {bookingFieldErrors.dropoffAddress}
                        </p>
                      )}
                    </div>

                    <div className="form-group-grid">
                      <div className="form-group">
                        <label htmlFor={recipientNameId}>Recipient Full Name</label>
                        <input
                          id={recipientNameId}
                          type="text"
                          className="form-control"
                          placeholder="e.g. Nimal Perera"
                          value={recipientName}
                          onChange={(e) => {
                            setRecipientName(e.target.value)
                            clearBookingFieldError('recipientName')
                          }}
                          disabled={isBooking || !!attempt}
                          required
                          aria-invalid={Boolean(bookingFieldErrors.recipientName)}
                          aria-describedby={fieldDescribedBy('recipientName')}
                        />
                        {bookingFieldErrors.recipientName && (
                          <p id={`${recipientNameId}-error`} className="form-error" role="alert">
                            {bookingFieldErrors.recipientName}
                          </p>
                        )}
                      </div>

                      <div className="form-group">
                        <label htmlFor={recipientPhoneId}>Recipient Phone Number</label>
                        <small id={`${recipientPhoneId}-hint`}>Use +94 followed by 9 digits, for example +94771234567.</small>
                        <input
                          id={recipientPhoneId}
                          type="tel"
                          className="form-control"
                          placeholder="e.g. +94704038632"
                          pattern="^\+94[0-9]{9}$"
                          value={recipientPhone}
                          onChange={(e) => {
                            setRecipientPhone(e.target.value)
                            clearBookingFieldError('recipientPhone')
                          }}
                          disabled={isBooking || !!attempt}
                          required
                          aria-invalid={Boolean(bookingFieldErrors.recipientPhone)}
                          aria-describedby={fieldDescribedBy('recipientPhone', `${recipientPhoneId}-hint`)}
                        />
                        {bookingFieldErrors.recipientPhone && (
                          <p id={`${recipientPhoneId}-error`} className="form-error" role="alert">
                            {bookingFieldErrors.recipientPhone}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="form-group">
                      <label htmlFor={deliveryNotesId}>
                        Special Delivery Instructions <span className="muted">(Optional)</span>
                      </label>
                      <textarea
                        id={deliveryNotesId}
                        rows={2}
                        className="form-control"
                        placeholder="e.g. Gate code, security desk, or alternative contact instructions"
                        value={deliveryNotes}
                        onChange={(e) => {
                          setDeliveryNotes(e.target.value)
                          clearBookingFieldError('deliveryNotes')
                        }}
                        disabled={isBooking || !!attempt}
                        aria-invalid={Boolean(bookingFieldErrors.deliveryNotes)}
                        aria-describedby={fieldDescribedBy('deliveryNotes')}
                      />
                      {bookingFieldErrors.deliveryNotes && (
                        <p id={`${deliveryNotesId}-error`} className="form-error" role="alert">
                          {bookingFieldErrors.deliveryNotes}
                        </p>
                      )}
                    </div>

                    <div className="booking-submit-wrap">
                      <h3>3. Confirm booking</h3>
                      <Button
                        type="submit"
                        variant="primary"
                        size="lg"
                        fullWidth
                        disabled={isBooking || isCalculating || (isQuoteExpired && !attempt)}
                        isLoading={isBooking}
                        loadingText="Booking delivery…"
                      >
                        {attempt ? 'Retry this booking' : 'Book delivery for'} {formatCurrency(quote.totalAmountMinorUnits, quote.currency)}
                      </Button>
                      <p className="muted text-xs secure-notice">
                        🔒 Pressing Book more than once still books only one parcel.
                      </p>
                    </div>
                  </form>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
