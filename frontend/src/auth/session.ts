import Keycloak from 'keycloak-js'
import { saveReturnTarget } from './redirect'
import type { AuthIntegration, AuthSnapshot, SwiftDropRole } from './contracts'
import { getApiGatewayUrl, getKeycloakUrl, getKeycloakRealm, getKeycloakClientId, getAppOrigin } from '../config/env'

export type AuthProblem = 'cancelled' | 'invalid-callback' | 'provider-unavailable' | 'session-expired' | null
export type LogoutStage = 'idle' | 'clearing' | 'provider-pending' | 'provider-unavailable'
const roles: readonly SwiftDropRole[] = ['CUSTOMER', 'MERCHANT', 'COURIER', 'DISPATCHER', 'ADMIN']
const anonymous: AuthSnapshot = { status: 'unauthenticated', subject: null, roles: [] }
export type SessionState = { snapshot: AuthSnapshot; problem: AuthProblem; sessionGeneration: number; logoutStage: LogoutStage }

export type AuthSyncMessage =
  | {
      // Carries no tokens: every tab obtains its own from Keycloak, so tokens stay in one tab's memory.
      type: 'AUTH_SYNC_LOGIN'
      subject: string
    }
  | {
      type: 'AUTH_SYNC_LOGOUT'
    }


export interface AuthSessionOptions {
  redirectUri?: string
  postLogoutRedirectUri?: string
}

export interface OidcConfig {
  url: string
  realm: string
  clientId: string
  redirectUri?: string
  postLogoutRedirectUri?: string
}

/** One runtime per browser document: init/code exchange must survive StrictMode remounts. */
export class AuthSession {
  private state: SessionState = {
    snapshot: { status: 'loading', subject: null, roles: [] }, problem: null, sessionGeneration: 0, logoutStage: 'idle',
  }
  private listeners = new Set<() => void>()
  private initialization?: Promise<void>
  private refresh?: Promise<boolean>
  private generation = 0
  private signingOut = false
  private clearingCredentials = false
  private peerLoginAllowed = true
  private entry?: Promise<void>
  private logoutPromise?: Promise<void>
  private readonly client: Keycloak
  private readonly redirectUri: string
  private readonly postLogoutRedirectUri: string
  private channel?: BroadcastChannel
  constructor(
    client: Keycloak,
    origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost:5173',
    options?: AuthSessionOptions,
  ) {
    this.client = client
    this.redirectUri = options?.redirectUri || `${origin}/auth/callback`
    this.postLogoutRedirectUri = options?.postLogoutRedirectUri || `${origin}/`
    client.onAuthLogout = () => {
      if (!this.signingOut && !this.clearingCredentials) this.expire()
    }
    client.onTokenExpired = () => { void this.getAccessToken() }
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel('swiftdrop_auth_channel')
        this.channel.onmessage = (event: MessageEvent<AuthSyncMessage>) => {
          this.handleChannelMessage(event.data)
        }
      } catch {
        // Fall back gracefully if BroadcastChannel is restricted
      }
    }
  }
  getState = () => this.state
  matchesSession = (status: AuthSnapshot['status'], subject: string | null, generation: number) =>
    !this.signingOut && this.generation === generation &&
    this.state.snapshot.status === status && this.state.snapshot.subject === subject

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private publish(snapshot: AuthSnapshot, problem: AuthProblem = null, logoutStage = this.state.logoutStage) {
    this.state = { snapshot, problem, sessionGeneration: this.generation, logoutStage }
    this.listeners.forEach((listener) => listener())
  }
  private invalidateSession() {
    this.generation++
    this.refresh = undefined
  }
  private handleChannelMessage(data: AuthSyncMessage) {
    if (!data || typeof data !== 'object') return
    if (data.type === 'AUTH_SYNC_LOGOUT') {
      if (!this.peerLoginAllowed && this.state.snapshot.status === 'unauthenticated') return
      this.invalidateSession()
      this.peerLoginAllowed = false
      this.clearCredentials()
      this.publish(anonymous)
      return
    }
    if (data.type !== 'AUTH_SYNC_LOGIN' || typeof data.subject !== 'string' || !data.subject) return
    if (!this.peerLoginAllowed || this.signingOut || this.state.snapshot.status === 'loading') return
    if (this.state.snapshot.subject === data.subject) return
    if (this.state.snapshot.subject) {
      this.invalidateSession()
      this.clearCredentials()
      this.publish(anonymous)
    }
    const generation = this.generation
    // Only an active peer request can start a silent redirect. Each tab exchanges its own code.
    Promise.resolve()
      .then(() => {
        if (generation === this.generation && this.peerLoginAllowed && !this.signingOut) {
          return this.client.login({ prompt: 'none', redirectUri: this.redirectUri })
        }
      })
      .catch(() => undefined)
  }
  private broadcast(msg: AuthSyncMessage) {
    try {
      this.channel?.postMessage(msg)
    } catch {
      // Ignore broadcast errors
    }
  }
  private clearCredentials() {
    this.clearingCredentials = true
    try {
      this.client.clearToken()
      // Also remove partially decoded responses if adapter parsing failed before setting token.
      delete this.client.refreshToken
      delete this.client.refreshTokenParsed
      delete this.client.idToken
      delete this.client.idTokenParsed
    } finally {
      this.clearingCredentials = false
    }
  }
  private discardInvalidatedCredentials() {
    if (!this.signingOut && this.state.snapshot.status !== 'authenticated') {
      this.clearCredentials()
    }
  }
  private accept(): boolean {
    const claims = this.client.tokenParsed
    if (!this.client.authenticated || !this.client.token || !claims?.sub || !claims.exp || this.client.isTokenExpired(0)) return false
    const previous = this.state.snapshot
    const generation = this.generation
    const activeRoles = roles.filter((role) => this.client.hasRealmRole(role))
    this.publish({ status: 'authenticated', subject: claims.sub, roles: activeRoles }, null, 'idle')
    if (
      generation === this.generation &&
      (previous.status !== 'authenticated' || previous.subject !== claims.sub)
    ) {
      this.broadcast({ type: 'AUTH_SYNC_LOGIN', subject: claims.sub })
    }
    return generation === this.generation
  }
  initialize = () => {
    this.initialization ??= this.initializeOnce()
    return this.initialization
  }
  private async initializeOnce() {
    const callback = window.location.pathname === '/auth/callback'
    const params = new URLSearchParams(window.location.search || window.location.hash.slice(1))
    const cancelled = params.get('error') === 'access_denied'
    const generation = this.generation
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost:5173'
    const isTestEnv = typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')

    // Each tab restores its own session with Keycloak's silent check-sso below.

    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const initOptions: Record<string, unknown> = {
        flow: 'standard', pkceMethod: 'S256', responseMode: 'query', useNonce: true,
        checkLoginIframe: false, enableLogging: false, logoutMethod: 'POST',
        redirectUri: this.redirectUri, messageReceiveTimeout: 10000,
        silentCheckSsoFallback: false,
      }
      if (!isTestEnv && !callback) {
        initOptions.onLoad = 'check-sso'
        initOptions.silentCheckSsoRedirectUri = `${origin}/silent-check-sso.html`
      }
      const initPromise = this.client.init(initOptions as Parameters<Keycloak['init']>[0]).then((authenticated) => {
        if (generation === this.generation) return authenticated
        this.discardInvalidatedCredentials()
        return false
      })
      // A real callback exchanges the code with Keycloak and may be slow. Silent check gets 10 s.
      const timeoutPromise = new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), callback ? 30_000 : 10_000)
      })
      const authenticated = await Promise.race([initPromise, timeoutPromise])
      if (generation !== this.generation || this.signingOut) return
      if (!authenticated || !this.accept()) {
        this.clearCredentials()
        this.publish(anonymous, callback ? (cancelled ? 'cancelled' : 'invalid-callback') : null)
      }
    } catch {
      if (generation !== this.generation || this.signingOut) return
      this.clearCredentials()
      this.publish(anonymous, callback ? (cancelled ? 'cancelled' : 'invalid-callback') : 'provider-unavailable')
    } finally {
      clearTimeout(timeout)
      // Do not retain authorization codes or provider error details in the address bar.
      if (callback) window.history.replaceState(null, '', '/auth/callback')
    }
  }
  expire = () => {
    this.invalidateSession()
    this.peerLoginAllowed = false
    this.clearCredentials()
    this.publish(anonymous, 'session-expired')
    this.broadcast({ type: 'AUTH_SYNC_LOGOUT' })
  }
  private async renew(force: boolean): Promise<boolean> {
    if (this.signingOut || this.state.snapshot.status !== 'authenticated') return false
    const generation = this.generation
    try {
      if (!this.refresh) {
        const pending = this.client.updateToken(force ? -1 : 30).finally(() => {
          if (this.refresh === pending) this.refresh = undefined
        })
        this.refresh = pending
      }
      await this.refresh
      if (generation !== this.generation || this.signingOut) {
        this.discardInvalidatedCredentials()
        return false
      }
      if (!this.accept()) {
        if (generation === this.generation) this.expire()
        return false
      }
      return true
    } catch {
      if (generation === this.generation && !this.signingOut) this.expire()
      else this.discardInvalidatedCredentials()
      return false
    }
  }
  getAccessToken: AuthIntegration['getAccessToken'] = async (forceRefresh = false) => {
    const generation = this.generation
    const renewed = await this.renew(forceRefresh)
    return renewed && generation === this.generation && !this.signingOut ? this.client.token ?? null : null
  }
  handleSessionExpiry = async () => { this.expire() }
  login = async (returnUrl?: string) => { await this.enter('login', returnUrl) }
  register = async (returnUrl?: string) => { await this.enter('register', returnUrl) }
  googleLogin = async (returnUrl?: string) => { await this.enter('google', returnUrl) }
  private enter(kind: 'login' | 'register' | 'google', returnUrl?: string) {
    this.entry ??= this.enterOnce(kind, returnUrl).finally(() => { this.entry = undefined })
    return this.entry
  }
  private async enterOnce(kind: 'login' | 'register' | 'google', returnUrl?: string) {
    const generation = this.generation
    await this.initialize()
    if (generation !== this.generation || this.signingOut) return
    try {
      const available = await fetch(`${this.client.authServerUrl}/realms/${encodeURIComponent(this.client.realm!)}/.well-known/openid-configuration`, {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      })
      if (generation !== this.generation || this.signingOut) return
      if (!available.ok) throw new Error('Identity provider unavailable')
      saveReturnTarget(returnUrl)
      const options = { redirectUri: this.redirectUri }
      if (kind === 'register') await this.client.register(options)
      else await this.client.login({ ...options, ...(kind === 'google' ? { idpHint: 'google' } : {}) })
    } catch {
      if (generation !== this.generation || this.signingOut) return
      saveReturnTarget()
      this.clearCredentials()
      this.publish(anonymous, 'provider-unavailable')
    }
  }
  logout = () => {
    if (!this.logoutPromise) {
      this.signingOut = true
      this.logoutPromise = Promise.resolve().then(() => this.endSession())
    }
    return this.logoutPromise
  }
  private async endSession() {
    this.publish(this.state.snapshot, this.state.problem, 'clearing')
    // Opening /logout directly starts sign-out while the adapter is still restoring the session. Wait for that
    // first, or keycloak-js cannot reach the end-session endpoint and the Keycloak session survives (re-audit F3).
    await this.initialize()
    this.invalidateSession()
    this.peerLoginAllowed = false
    this.broadcast({ type: 'AUTH_SYNC_LOGOUT' })
    this.publish(anonymous, null, 'provider-pending')
    try {
      // Keep ID token hint intact so Keycloak automatically proceeds with RP-Initiated logout
      const pending = this.client.logout({ redirectUri: this.postLogoutRedirectUri, logoutMethod: 'POST' })
      await pending
    } catch {
      // Logout did not reach Keycloak: stay signed out locally, but let the user sign in again without a reload.
      this.signingOut = false
      this.logoutPromise = undefined
      this.publish(anonymous, 'provider-unavailable', 'provider-unavailable')
    }
    finally { this.clearCredentials() }
  }
  destroy = () => {
    try {
      this.channel?.close()
    } catch {
      // ignore
    }
  }
  /** Restricted to approved idempotent profile reads; never replay arbitrary commands. */
  profileFetch: typeof fetch = async (input, init) => {
    const gatewayUrl = getApiGatewayUrl()
    const allowedUrls = new Set([
      `${gatewayUrl}/api/v1/users/me`,
      `${gatewayUrl}/api/v1/staff/me`,
    ])
    const requestUrl = String(input)
    if (!allowedUrls.has(requestUrl) || (init?.method ?? 'GET') !== 'GET') {
      throw new Error('Unsupported profile request')
    }
    const generation = this.generation
    const response = await fetch(input, init)
    if (generation !== this.generation || init?.signal?.aborted) throw new Error('Session changed')
    if (response.status !== 401) return response
    if (!await this.renew(true)) return response
    if (generation !== this.generation || init?.signal?.aborted) throw new Error('Session changed')
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${this.client.token}`)
    const retried = await fetch(input, { ...init, headers })
    if (generation !== this.generation || init?.signal?.aborted) throw new Error('Session changed')
    if (retried.status === 401) this.expire()
    return retried
  }
}

export function getAuthConfig(): OidcConfig {
  const origin = getAppOrigin()
  const url = getKeycloakUrl()
  const realm = getKeycloakRealm()
  const clientId = getKeycloakClientId()
  const redirectUri = import.meta.env.VITE_AUTH_REDIRECT_URI || `${origin}/auth/callback`
  const postLogoutRedirectUri = import.meta.env.VITE_AUTH_POST_LOGOUT_URI || import.meta.env.VITE_AUTH_POST_LOGOUT_REDIRECT_URI || `${origin}/`
  return { url, realm, clientId, redirectUri, postLogoutRedirectUri }
}

let session: AuthSession | undefined
export function browserSession(config?: OidcConfig): AuthSession {
  const defaultOrigin = getAppOrigin()
  if (config) {
    return new AuthSession(
      new Keycloak({ url: config.url, realm: config.realm, clientId: config.clientId }),
      defaultOrigin,
      { redirectUri: config.redirectUri, postLogoutRedirectUri: config.postLogoutRedirectUri },
    )
  }
  if (!session) {
    const cfg = getAuthConfig()
    session = new AuthSession(
      new Keycloak({ url: cfg.url, realm: cfg.realm, clientId: cfg.clientId }),
      defaultOrigin,
      { redirectUri: cfg.redirectUri, postLogoutRedirectUri: cfg.postLogoutRedirectUri },
    )
  }
  return session
}

export function resetBrowserSessionForTesting(): void {
  session?.destroy()
  session = undefined
}
