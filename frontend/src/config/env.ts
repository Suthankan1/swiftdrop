/**
 * SwiftDrop Centralized Environment & Runtime Endpoint Configuration
 *
 * Single source of truth for API Gateway, Keycloak OIDC, and application base URLs.
 * Provides resilient defaults and diagnostic telemetry if production environment variables are missing.
 */

export function getAppOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin
  }
  return 'http://localhost:5173'
}

function isLocalHostname(hostname: string): boolean {
  return hostname === '' || hostname === 'localhost' || hostname === '127.0.0.1'
}

export function resolveServiceUrl(
  configuredUrl: string | undefined,
  localhostFallback: string,
  envVarName: string,
  isProd: boolean = import.meta.env.PROD,
): string {
  if (configuredUrl && typeof configuredUrl === 'string' && configuredUrl.trim().length > 0) {
    return configuredUrl.trim().replace(/\/$/, '')
  }
  if (isProd && typeof window !== 'undefined') {
    const { origin, hostname } = window.location ?? {}
    if (origin && !isLocalHostname(hostname ?? '')) {
      return origin.replace(/\/$/, '')
    }
    console.warn(
      `[SwiftDrop Configuration Warning] ${envVarName} is not defined in this environment. ` +
      `Falling back to default ${localhostFallback}. Check your hosting provider settings.`
    )
  }
  return localhostFallback
}

export function getApiGatewayUrl(): string {
  return resolveServiceUrl(import.meta.env.VITE_API_GATEWAY_URL, 'http://localhost:8080', 'VITE_API_GATEWAY_URL')
}

export function getKeycloakUrl(): string {
  return resolveServiceUrl(
    import.meta.env.VITE_KEYCLOAK_URL || import.meta.env.VITE_KEYCLOAK_ORIGIN,
    'http://localhost:8090',
    'VITE_KEYCLOAK_URL',
  )
}

export function getKeycloakRealm(): string {
  return import.meta.env.VITE_KEYCLOAK_REALM || 'swiftdrop'
}

export function getKeycloakClientId(): string {
  return import.meta.env.VITE_KEYCLOAK_CLIENT_ID || 'swiftdrop-frontend'
}
