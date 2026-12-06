import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { AssistantLauncher } from '../../components/layout/AssistantLauncher'
import { isAssistantCollapsedByDefault } from '../../components/layout/navigation'
import { useModalFocus } from '../../components/ui/useModalFocus'
import { createDeliveryApi, DeliveryError, isValidTrackingNumber } from '../customer/api/delivery'
import type { PublicTrackingResponse } from '../customer/api/deliveryContracts'
import { createPricingApi } from '../customer/api/pricing'
import type { QuoteResponse, ZoneItem } from '../customer/api/pricingContracts'
import { formatCurrency, formatDateTime } from '../customer/components/customerUiUtils'
import { AuthContext } from '../../auth/context'
import type { AuthSnapshot } from '../../auth/contracts'
import { AssistantApiError, createAssistantApi, type AssistantApi, type AssistantTurn } from './assistantApi'

export interface AssistantMessage {
  id: string
  sender: 'user' | 'assistant'
  text: string
  timestamp: string
  trackingData?: PublicTrackingResponse
  quoteData?: QuoteResponse
  zonesData?: ZoneItem[]
  suggestedPrompts?: string[]
}

const INITIAL_PROMPTS = [
  'Track my parcel',
  'Get a delivery price',
  'What delivery zones do you cover?',
  'How do I register as a Merchant?',
]

function getCurrentTimeString(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function createUserMessage(query: string): AssistantMessage {
  return {
    id: `msg-${Date.now()}-user`,
    sender: 'user',
    text: query,
    timestamp: getCurrentTimeString(),
  }
}

function createErrorMessage(): AssistantMessage {
  return {
    id: `msg-${Date.now()}-err`,
    sender: 'assistant',
    text: 'I encountered an unexpected issue while querying the backend services. Please verify your connection or try again.',
    timestamp: getCurrentTimeString(),
    suggestedPrompts: ['What delivery zones do you cover?'],
  }
}

async function processQuery(query: string, signal: AbortSignal): Promise<AssistantMessage> {
  const deliveryClient = createDeliveryApi()
  const pricingClient = createPricingApi()
  const lower = query.toLowerCase()
  const now = getCurrentTimeString()

  // 1. Tool execution: Track Parcel
  // Look for SWD tracking pattern or explicit track commands
  if (/^track( my)? parcel$/i.test(query.trim())) {
    return { id: `msg-${Date.now()}`, sender: 'assistant', text: 'Enter the tracking number from your booking confirmation.', timestamp: now }
  }
  const trackingMatch = query.match(/SWD-\d{8}-[A-Za-z0-9]+/i) || query.match(/TRK-[A-Za-z0-9-]+/i)
  if (trackingMatch || lower.startsWith('track')) {
    const trackingNumber = (trackingMatch ? trackingMatch[0] : query.replace(/^track\s+/i, '')).trim().toUpperCase()
    if (!isValidTrackingNumber(trackingNumber)) {
      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: `"${trackingNumber}" does not appear to match the standard SwiftDrop format (e.g. SWD-YYYYMMDD-XXXX). Please check your reference code.`,
        timestamp: now,
        suggestedPrompts: ['Track my parcel', 'Get a delivery price'],
      }
    }

    try {
      const trackingData = await deliveryClient.getTracking(trackingNumber, signal)
      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: `Here is the latest status for parcel **${trackingData.trackingNumber}**:`,
        timestamp: now,
        trackingData,
        suggestedPrompts: ['What delivery zones do you cover?', 'Get a delivery price'],
      }
    } catch (error) {
      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: error instanceof DeliveryError && error.kind === 'not-found'
          ? `Parcel **${trackingNumber}** could not be found. Check the tracking number.`
          : 'Tracking is unavailable right now. Please try again.',
        timestamp: now,
        suggestedPrompts: ['Get a delivery price', 'What delivery zones do you cover?'],
      }
    }
  }

  // 2. Tool execution: Calculate Rate Quote
  if (lower.includes('quote') || lower.includes('rate') || lower.includes('price') || lower.includes('cost') || lower.includes('fee')) {
    const weightMatch = query.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?)/i)
    const zones = query.match(/\bfrom\s+([A-Z][A-Z0-9_-]{0,31})\s+to\s+([A-Z][A-Z0-9_-]{0,31})\b/i)?.slice(1)
    const dimensions = query.match(/(?<![\d.-])(\d+)\s*[x×]\s*(\d+)\s*[x×]\s*(\d+)\s*cm/i)
    if (!weightMatch?.[1] || !zones?.[0] || !zones[1] || !dimensions) {
      return { id: `msg-${Date.now()}`, sender: 'assistant', timestamp: now,
        text: 'To get a price, enter the pickup and delivery area codes, weight in kg, and length × width × height in cm. You can also use Send a parcel to choose areas by name.',
        suggestedPrompts: ['What delivery zones do you cover?'] }
    }
    const weight = Number(weightMatch[1])
    const [pickupZone, dropoffZone] = [zones[0].toUpperCase(), zones[1].toUpperCase()] as const
    try {
      const quote = await pricingClient.calculateQuote({
        pickupZone,
        dropoffZone,
        weightKg: weight,
        lengthCm: Number(dimensions[1]),
        widthCm: Number(dimensions[2]),
        heightCm: Number(dimensions[3]),
      }, signal)

      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: `Here is your guaranteed rate quote for a **${weight} kg** parcel from **${pickupZone}** to **${dropoffZone}**:`,
        timestamp: now,
        quoteData: quote,
        suggestedPrompts: [
          'What delivery zones do you cover?',
          'Track my parcel',
        ],
      }
    } catch {
      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: 'Unable to calculate quote. Check the delivery areas, weight, and dimensions, then try again.',
        timestamp: now,
        suggestedPrompts: ['What delivery zones do you cover?'],
      }
    }
  }

  // 3. Tool execution: query delivery zones
  if (lower.includes('zone') || lower.includes('coverage') || lower.includes('province') || lower.includes('area')) {
    try {
      const zoneList = await pricingClient.listZones(signal)
      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: `SwiftDrop currently operates across **${zoneList.zones.length} delivery zones** under tariff **${zoneList.activeRateVersion}**:`,
        timestamp: now,
        zonesData: zoneList.zones,
        suggestedPrompts: [
          'Get a delivery price',
          'Track my parcel',
        ],
      }
    } catch {
      return {
        id: `msg-${Date.now()}`,
        sender: 'assistant',
        text: 'Unable to load delivery zones from Pricing service at this moment.',
        timestamp: now,
      }
    }
  }

  // 4. Guided Answers: Merchant Organization
  if (lower.includes('merchant') || lower.includes('business') || lower.includes('enterprise') || lower.includes('api key')) {
    return {
      id: `msg-${Date.now()}`,
      sender: 'assistant',
      text: 'Commercial merchants can enroll for self-service verification at **/merchant/enroll**. Once approved by platform administrators, you unlock bulk CSV order uploads, real-time webhook subscriptions, and scoped machine credentials (REST/gRPC).',
      timestamp: now,
      suggestedPrompts: [
        'Get a delivery price',
        'What delivery zones do you cover?',
      ],
    }
  }

  // 5. Guided Answers: Courier & Dispatch
  if (lower.includes('courier') || lower.includes('pod') || lower.includes('proof') || lower.includes('dispatch')) {
    return {
      id: `msg-${Date.now()}`,
      sender: 'assistant',
      text: 'Open your assigned delivery, add the delivery photo, and wait for it to be saved. Then mark the parcel delivered.',
      timestamp: now,
      suggestedPrompts: [
        'Track my parcel',
        'What delivery zones do you cover?',
      ],
    }
  }

  // General fallback
  return {
    id: `msg-${Date.now()}`,
    sender: 'assistant',
    text: "I can help with parcel tracking, tariff quotes, zone information, and workspace guidance. Try asking to track a specific tracking number or calculate a rate quote!",
    timestamp: now,
    suggestedPrompts: INITIAL_PROMPTS,
  }
}

type AssistantMode = 'checking' | 'ai' | 'keyword'

const ASSISTANT_MODAL_VIEWPORT = '(width < 900px)'

function subscribeToModalViewport(onChange: () => void) {
  const viewport = window.matchMedia?.(ASSISTANT_MODAL_VIEWPORT)
  viewport?.addEventListener('change', onChange)
  return () => viewport?.removeEventListener('change', onChange)
}

function isModalViewport() {
  return window.matchMedia?.(ASSISTANT_MODAL_VIEWPORT).matches ?? false
}

interface AssistantProps {
  assistantApi?: AssistantApi
  onModalChange?: (modal: boolean) => void
  initialOpen?: boolean
  initialCollapsed?: boolean
}

function sessionKey(snapshot?: AuthSnapshot, generation = 0) {
  return JSON.stringify([snapshot?.status ?? 'unauthenticated', snapshot?.subject ?? null, generation])
}

export function AiDeliveryAssistant(props: AssistantProps = {}) {
  const auth = useContext(AuthContext)
  const key = sessionKey(auth?.snapshot, auth?.sessionGeneration)
  const [opening, setOpening] = useState({ key, active: props.initialOpen })
  if (opening.key !== key) setOpening({ key, active: false })

  return <AssistantConversation {...props} key={key} initialOpen={opening.key === key && opening.active} />
}

function AssistantConversation({
  assistantApi, onModalChange, initialOpen = false, initialCollapsed,
}: AssistantProps) {
  const auth = useContext(AuthContext)
  const getAccessToken = auth?.getAccessToken
  const matchesSession = auth?.matchesSession
  const status = auth?.snapshot.status ?? 'unauthenticated'
  const subject = auth?.snapshot.subject ?? null
  const generation = auth?.sessionGeneration ?? 0
  const isCurrentSession = useCallback(
    () => matchesSession?.(status, subject, generation) ?? true,
    [matchesSession, status, subject, generation],
  )
  const api = useMemo(
    () => assistantApi ?? createAssistantApi({ getAccessToken, isCurrentSession }),
    [assistantApi, getAccessToken, isCurrentSession],
  )
  const [mode, setMode] = useState<AssistantMode>('checking')
  const [geminiAvailable, setGeminiAvailable] = useState(false)
  const [isOpen, setIsOpen] = useState(initialOpen)
  const [input, setInput] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: 'msg-welcome',
      sender: 'assistant',
      text: 'Hello! I am your SwiftDrop Logistics Assistant. I can track live parcels, give delivery quotes between our zones, or help you navigate our services.',
      timestamp: 'Today',
      suggestedPrompts: INITIAL_PROMPTS,
    },
  ])

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const restoreLauncher = useRef(false)
  const pendingQuestion = useRef<AbortController | null>(null)
  const narrowViewport = useSyncExternalStore(subscribeToModalViewport, isModalViewport, () => false)
  const isModal = isOpen && narrowViewport
  const dismiss = useCallback(() => {
    restoreLauncher.current = true
    setIsOpen(false)
  }, [])
  // The launcher may be inert or outside the drawer during a resize, so restore it only on dismissal.
  const drawerRef = useModalFocus(isModal, dismiss, { restoreOpener: false })

  const location = useLocation()
  const isOperationalPage = isAssistantCollapsedByDefault(location.pathname)

  const [isCollapsed, setIsCollapsed] = useState(initialCollapsed ?? isOperationalPage)
  const [lastPath, setLastPath] = useState(location.pathname)
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname)
    setIsCollapsed(isOperationalPage)
    setIsOpen(false)
  }

  useEffect(() => {
    onModalChange?.(isModal)
  }, [isModal, onModalChange])

  useEffect(() => {
    if (isOpen) messagesEndRef.current?.scrollIntoView?.({ behavior: 'smooth' })
  }, [isOpen, messages])

  useEffect(() => () => {
    pendingQuestion.current?.abort()
  }, [])

  useEffect(() => {
    if (!isOpen && restoreLauncher.current) {
      restoreLauncher.current = false
      launcherRef.current?.focus()
    }
    if (isOpen && !isModal && !drawerRef.current?.contains(document.activeElement)) {
      inputRef.current?.focus()
    }
  }, [isOpen, isModal, drawerRef])

  // Ask the server once (on first open) whether the AI provider is configured; otherwise use keyword mode.
  useEffect(() => {
    if (!isOpen || mode !== 'checking') return
    const controller = new AbortController()
    api.status(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setGeminiAvailable(result.enabled && result.provider === 'gemini')
        setMode('keyword')
      })
      .catch(() => { if (!controller.signal.aborted) setMode('keyword') })
    return () => controller.abort()
  }, [api, isOpen, mode])

  useEffect(() => {
    if (!isOpen || isModal) return
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') dismiss()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dismiss, isOpen, isModal])

  async function handleSend(textToSend?: string) {
    const query = (textToSend || input).trim()
    if (!query || pendingQuestion.current || !isCurrentSession()) return
    const request = new AbortController()
    pendingQuestion.current = request
    const canApply = () => !request.signal.aborted && isCurrentSession()

    const userMsg = createUserMessage(query)
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setIsProcessing(true)

    try {
      if (mode === 'ai') {
        const turns: AssistantTurn[] = [...messages, userMsg]
          .filter((msg) => msg.id !== 'msg-welcome')
          .map((msg) => ({ role: msg.sender, text: msg.text }))
        try {
          const result = await api.chat(turns, request.signal)
          if (!canApply()) return
          setMessages((prev) => [...prev, {
            id: `msg-${Date.now()}-ai`, sender: 'assistant', text: result.reply, timestamp: getCurrentTimeString(),
          }])
          return
        } catch (error) {
          if (!canApply()) return
          if (error instanceof AssistantApiError && error.kind === 'busy') {
            setMessages((prev) => [...prev, {
              id: `msg-${Date.now()}-busy`, sender: 'assistant', text: error.message, timestamp: getCurrentTimeString(),
            }])
            return
          }
          // Not configured or unreachable: answer this question with keyword mode instead of failing.
          if (error instanceof AssistantApiError && error.kind === 'not-configured') setGeminiAvailable(false)
          setMode('keyword')
          const fallback = await processQuery(query, request.signal)
          if (canApply()) {
            setMessages((prev) => [...prev, { ...fallback, text: `(AI unavailable, using keyword mode) ${fallback.text}` }])
          }
          return
        }
      }
      const response = await processQuery(query, request.signal)
      if (canApply()) setMessages((prev) => [...prev, response])
    } catch {
      if (canApply()) setMessages((prev) => [...prev, createErrorMessage()])
    } finally {
      if (pendingQuestion.current === request) {
        pendingQuestion.current = null
        if (canApply()) setIsProcessing(false)
      }
    }
  }

  function switchAssistantMode() {
    pendingQuestion.current?.abort()
    pendingQuestion.current = null
    setIsProcessing(false)
    setMessages(previous => previous.slice(0, 1))
    setMode(mode === 'ai' ? 'keyword' : 'ai')
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault()
    void handleSend()
  }

  return (
    <>
      <AssistantLauncher
        buttonRef={launcherRef}
        isOpen={isOpen}
        isCollapsed={isCollapsed}
        isModal={isModal}
        onToggle={isOpen ? dismiss : () => setIsOpen(true)}
        onToggleCollapse={() => setIsCollapsed(previous => !previous)}
      />

      {/* Slide-over Drawer */}
      {isOpen && (
        <>
          {isModal && <div
            className="ai-assistant-backdrop"
            aria-hidden="true"
            onClick={dismiss}
          />}
          <div
            ref={drawerRef}
            className="ai-assistant-drawer"
            role="dialog"
            aria-modal={isModal}
            aria-label="SwiftDrop Help Assistant"
            tabIndex={-1}
          >
          {/* Header */}
          <div className="ai-drawer-header">
            <div className="ai-header-title-group">
              <span className="ai-status-indicator" aria-hidden="true" />
              <div>
                <h2 className="ai-drawer-title">{mode === 'ai' ? 'SwiftDrop AI Assistant' : 'SwiftDrop Help Assistant'}</h2>
                <p className="ai-drawer-subtitle">
                  {mode === 'ai'
                    ? 'AI answers from live SwiftDrop data · Powered by Gemini · Read-only'
                    : mode === 'checking'
                      ? 'Connecting…'
                      : 'Quick help · Track parcels, check prices and find delivery areas'}
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={dismiss}
              aria-label="Dismiss Help Assistant"
            >
              ✕
            </Button>
          </div>

          {geminiAvailable && (
            <div className="ai-provider-disclosure">
              <p id="assistant-provider-notice">
                Gemini receives the prompts and replies from Gemini mode and summaries of any tracking, pricing or
                recent parcel data it retrieves. SwiftDrop keyword help is available without Gemini.
              </p>
              <Button variant="secondary" size="sm" aria-describedby="assistant-provider-notice" onClick={switchAssistantMode}>
                {mode === 'ai' ? 'Use keyword help' : 'Use Gemini'}
              </Button>
            </div>
          )}

          {/* Chat message body */}
          <div className="ai-drawer-body" role="log" aria-live="polite">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`ai-message-row is-${msg.sender}`}
              >
                <div className="ai-message-bubble">
                  <div className="ai-message-text" style={{ whiteSpace: 'pre-wrap' }}>{msg.text}</div>

                  {/* Render Grounded Tracking Card */}
                  {msg.trackingData && (
                    <div className="ai-result-card tracking-card">
                      <div className="ai-card-header">
                        <Badge variant="brand">{msg.trackingData.currentStatus}</Badge>
                        <span className="text-xs font-mono text-muted">{msg.trackingData.trackingNumber}</span>
                      </div>
                      <div className="ai-route-summary">
                        {msg.trackingData.originCity && <div><strong>From:</strong> {msg.trackingData.originCity}</div>}
                        {msg.trackingData.destinationCity && <div><strong>To:</strong> {msg.trackingData.destinationCity}</div>}
                      </div>
                      {msg.trackingData.timeline.length > 0 && msg.trackingData.timeline[msg.trackingData.timeline.length - 1] && (
                        <div className="text-xs text-muted">
                          Last checkpoint: {formatDateTime(msg.trackingData.timeline[msg.trackingData.timeline.length - 1]!.occurredAt)}
                        </div>
                      )}
                      <Link
                        to={`/tracking/${encodeURIComponent(msg.trackingData.trackingNumber)}`}
                        className="button button-tonal button-sm ai-card-action"
                        onClick={() => setIsOpen(false)}
                      >
                        Open Live Checkpoints ↗
                      </Link>
                    </div>
                  )}

                  {/* Render Grounded Quote Card */}
                  {msg.quoteData && (
                    <div className="ai-result-card quote-card">
                      <div className="ai-card-header">
                        <Badge variant="accent">{msg.quoteData.sizeCategory}</Badge>
                        <span className="text-xs font-mono text-muted">{msg.quoteData.rateVersion}</span>
                      </div>
                      <div className="ai-quote-fee">
                        <span className="ai-fee-amount font-bold text-teal">
                          {formatCurrency(msg.quoteData.totalAmountMinorUnits, msg.quoteData.currency)}
                        </span>
                        <span className="text-xs text-muted">Guaranteed Total</span>
                      </div>
                      <div className="ai-quote-breakdown text-xs text-muted">
                        <div>Base Tariff: {formatCurrency(msg.quoteData.baseFeeMinorUnits, msg.quoteData.currency)}</div>
                        <div>Weight Surcharge: {formatCurrency(msg.quoteData.weightSurchargeMinorUnits, msg.quoteData.currency)}</div>
                        <div>Chargeable Weight: {msg.quoteData.chargeableWeightKg} kg</div>
                      </div>
                      <Link
                        to="/customer/quote"
                        className="button button-primary button-sm ai-card-action"
                        onClick={() => setIsOpen(false)}
                      >
                        Book This Delivery ↗
                      </Link>
                    </div>
                  )}

                  {/* Render Grounded Zone List Card */}
                  {msg.zonesData && (
                    <div className="ai-result-card zones-card">
                      <ul className="ai-zones-list">
                        {msg.zonesData.map((z) => (
                          <li key={z.zoneCode} className="ai-zone-item">
                            <span className="font-mono font-bold text-xs">{z.zoneCode}</span>
                            <span className="ai-zone-name">{z.name}</span>
                            <span className="ai-zone-transit text-xs text-muted">~{z.standardTransitHours}h</span>
                          </li>
                        ))}
                      </ul>
                      <Link
                        to="/customer/quote"
                        className="button button-tonal button-sm ai-card-action"
                        onClick={() => setIsOpen(false)}
                      >
                        Calculate Route Tariff ↗
                      </Link>
                    </div>
                  )}

                  <span className="ai-message-time">{msg.timestamp}</span>
                </div>

                {/* Suggested prompt chips */}
                {msg.suggestedPrompts && (
                  <div className="ai-prompts-tray">
                    {msg.suggestedPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="ai-prompt-chip"
                        onClick={() => void handleSend(prompt)}
                        disabled={isProcessing}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {isProcessing && (
              <div className="ai-message-row is-assistant">
                <div className="ai-message-bubble ai-typing-bubble">
                  <span className="ai-typing-dot" />
                  <span className="ai-typing-dot" />
                  <span className="ai-typing-dot" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Footer input form */}
          <form className="ai-drawer-footer" onSubmit={handleFormSubmit}>
            <input
              ref={inputRef}
              type="text"
              className="ai-input"
              placeholder={mode === 'ai' ? 'Ask anything about your deliveries…' : 'Ask a question or enter tracking #...'}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isProcessing}
              aria-label="Ask SwiftDrop Help Assistant"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isProcessing}
              disabled={!input.trim() || isProcessing}
            >
              Send
            </Button>
          </form>
        </div>
        </>
      )}
    </>
  )
}
