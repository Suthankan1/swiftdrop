import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getApiGatewayUrl, getKeycloakUrl, getKeycloakRealm, getKeycloakClientId, getAppOrigin, resolveServiceUrl } from './env'

describe('Centralized Environment Configuration (env.ts)', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    delete (import.meta.env as Record<string, unknown>).VITE_API_GATEWAY_URL
    delete (import.meta.env as Record<string, unknown>).VITE_KEYCLOAK_URL
    delete (import.meta.env as Record<string, unknown>).VITE_KEYCLOAK_ORIGIN
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('returns default http://localhost:8080 when VITE_API_GATEWAY_URL is not set', () => {
    expect(getApiGatewayUrl()).toBe('http://localhost:8080')
  })

  it('returns formatted VITE_API_GATEWAY_URL when provided', () => {
    ;(import.meta.env as Record<string, unknown>).VITE_API_GATEWAY_URL = 'https://api.swiftdrop.example.com/'
    expect(getApiGatewayUrl()).toBe('https://api.swiftdrop.example.com')
  })

  it('returns default http://localhost:8090 when Keycloak URL is not set', () => {
    expect(getKeycloakUrl()).toBe('http://localhost:8090')
  })

  it('returns configured Keycloak URL without trailing slash', () => {
    ;(import.meta.env as Record<string, unknown>).VITE_KEYCLOAK_URL = 'https://auth.swiftdrop.example.com/'
    expect(getKeycloakUrl()).toBe('https://auth.swiftdrop.example.com')
  })

  it('returns standard Keycloak realm and client ID defaults', () => {
    expect(getKeycloakRealm()).toBe('swiftdrop')
    expect(getKeycloakClientId()).toBe('swiftdrop-frontend')
  })

  it('returns origin or fallback in getAppOrigin', () => {
    expect(getAppOrigin()).toBeDefined()
  })

  it('uses window.location.origin in production on non-localhost hosts when VITE_* env vars are unset', () => {
    vi.stubGlobal('window', {
      location: {
        origin: 'https://20.1.2.3.sslip.io',
        hostname: '20.1.2.3.sslip.io',
      },
    })

    expect(resolveServiceUrl(undefined, 'http://localhost:8080', 'VITE_API_GATEWAY_URL', true)).toBe('https://20.1.2.3.sslip.io')
    expect(resolveServiceUrl(undefined, 'http://localhost:8090', 'VITE_KEYCLOAK_URL', true)).toBe('https://20.1.2.3.sslip.io')
  })

  it('keeps localhost defaults in production when served from localhost', () => {
    vi.stubGlobal('window', {
      location: {
        origin: 'http://localhost:3000',
        hostname: 'localhost',
      },
    })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(resolveServiceUrl(undefined, 'http://localhost:8080', 'VITE_API_GATEWAY_URL', true)).toBe('http://localhost:8080')
    expect(resolveServiceUrl(undefined, 'http://localhost:8090', 'VITE_KEYCLOAK_URL', true)).toBe('http://localhost:8090')
    warnSpy.mockRestore()
  })
})
