import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { anonymousAuth, TestProviders as AppProviders } from './authFixture'
import type { AuthContextValue } from '../auth/context'
import type { SwiftDropRole } from '../auth/contracts'
import { AppRoutes } from '../app/router/routes'
import { AppErrorBoundary } from '../components/ui/AppErrorBoundary'
import { customerFixture } from './fixtures'
import entryHtml from '../../index.html?raw'

function renderRoute(path = '/', auth?: AuthContextValue) {
  return render(<AppProviders auth={auth}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AppProviders>)
}

describe('shared application routes', () => {
  it('publishes SwiftDrop in the browser title and description', () => {
    const entry = new DOMParser().parseFromString(entryHtml, 'text/html')

    expect(entry.title).toBe('SwiftDrop — Every parcel has a purpose')
    expect(entry.querySelector('meta[name="description"]')?.getAttribute('content')).toContain('SwiftDrop')
    expect(entry.head.textContent).not.toMatch(/devarom/i)
  })

  it.each(['/', '/login', '/customer', '/merchant', '/merchant/enroll', '/merchant/credentials', '/courier', '/dispatcher', '/admin', '/auth/callback', '/missing-page'])('uses current branding at %s', (path) => {
    const { container } = renderRoute(path)

    expect(screen.getByRole('link', { name: 'SwiftDrop home' })).toHaveAttribute('href', '/')
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'SwiftDrop.' })).toHaveAttribute('href', '/')
    expect(container.textContent).not.toMatch(/devarom/i)
    expect(container.querySelector('[aria-label*="Devarom" i]')).not.toBeInTheDocument()
  })

  it.each([['/login', 'login', 'Opening sign-in'], ['/login?start=register', 'register', 'Opening registration']] as const)(
    'opens Keycloak directly from %s',
    (route, action, title) => {
      const auth = { ...anonymousAuth, [action]: vi.fn() }
      renderRoute(route, auth)
      expect(auth[action]).toHaveBeenCalledOnce()
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    },
  )

  it('uses SwiftDrop on the authenticated Customer page', async () => {
    const auth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: customerFixture.keycloakSub, roles: ['CUSTOMER'] },
      getAccessToken: async () => 'test-only-access',
      profileFetch: async () => new Response(JSON.stringify(customerFixture)),
    }
    const { container } = renderRoute('/customer', auth)

    expect(await screen.findByRole('heading', { name: customerFixture.fullName })).toBeInTheDocument()
    expect(screen.getByText(/book a parcel or follow a delivery/i)).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/devarom/i)
  })

  it('renders the public shell and landing page with semantic landmarks', () => {
    renderRoute()

    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: /main navigation/i })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /skip to/i })).toHaveAttribute('href', '#main-content')
  })

  it('navigates to the customer entry and back home', async () => {
    const user = userEvent.setup()
    renderRoute()

    await user.click(within(screen.getByRole('main')).getByRole('link', { name: /send a parcel/i }))
    expect(screen.getByRole('heading', { name: /opening sign-in/i })).toBeInTheDocument()

    await user.click(within(screen.getByRole('navigation', { name: /main navigation/i })).getByRole('link', { name: /^home$/i }))
    expect(screen.queryByRole('heading', { name: /your profile, kept private/i })).not.toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toBeInTheDocument()
  })

  it('renders the customer structure without fetching or displaying a private profile', () => {
    const request = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', request)
    renderRoute('/customer')

    expect(within(screen.getByRole('main')).getByRole('heading', { name: 'Opening sign-in' })).toBeInTheDocument()
    expect(screen.queryByText(customerFixture.email)).not.toBeInTheDocument()
    expect(screen.queryByText(customerFixture.keycloakSub)).not.toBeInTheDocument()
    expect(screen.queryByText(/logged in successfully/i)).not.toBeInTheDocument()
    expect(request).not.toHaveBeenCalled()
  })

  it('supports opening, dismissing and following the mobile navigation', async () => {
    const user = userEvent.setup()
    renderRoute()
    const toggle = screen.getByRole('button', { name: /open navigation/i })

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()

    await user.click(toggle)
    await user.click(within(screen.getByRole('navigation', { name: /main navigation/i })).getByRole('link', { name: /sign in/i }))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('heading', { name: /opening sign-in/i })).toBeInTheDocument()
  })

  it('provides a not-found experience and a way home', async () => {
    const user = userEvent.setup()
    renderRoute('/not-a-real-swiftdrop-page')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/couldn.t be found/i)
    await user.click(screen.getByRole('link', { name: /back to home/i }))
    expect(screen.queryByRole('heading', { name: /couldn.t be found/i })).not.toBeInTheDocument()
  })

  it('offers a safe fallback after a rendering failure', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    function BrokenPage(): never { throw new Error('Synthetic test-only render failure') }

    render(<AppErrorBoundary><BrokenPage /></AppErrorBoundary>)

    expect(screen.getByRole('alert')).toHaveTextContent(/couldn.t display this page/i)
    expect(screen.getByRole('link', { name: /return home/i })).toHaveAttribute('href', '/')
    expect(screen.queryByText(/synthetic test-only render failure/i)).not.toBeInTheDocument()
  })

  it('shows Merchant navigation only to an authenticated Merchant', () => {
    const merchantAuth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'merchant-test-sub', roles: ['MERCHANT'] },
    }
    const { unmount } = renderRoute('/', merchantAuth)
    expect(
      within(screen.getByRole('navigation', { name: /main navigation/i })).getByRole('link', { name: /merchant space/i }),
    ).toHaveAttribute('href', '/merchant')
    unmount()

    renderRoute('/', anonymousAuth)
    expect(
      within(screen.getByRole('navigation', { name: /main navigation/i })).queryByRole('link', { name: /merchant space/i }),
    ).not.toBeInTheDocument()
  })

  it.each<{ roles: readonly SwiftDropRole[] }>([
    { roles: [] }, { roles: ['CUSTOMER'] }, { roles: ['MERCHANT'] }, { roles: ['COURIER'] },
    { roles: ['DISPATCHER'] }, { roles: ['ADMIN'] }, { roles: ['DISPATCHER', 'ADMIN'] },
    { roles: ['CUSTOMER', 'MERCHANT', 'COURIER', 'DISPATCHER', 'ADMIN'] },
  ])('scopes staff navigation entries to authorized workspaces $roles', async ({ roles }) => {
    const user = userEvent.setup()
    const auth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'synthetic-navigation-subject', roles },
    }
    renderRoute('/login', auth)
    const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }))

    const switcher = nav.queryByRole('button', { name: /switch workspace/i })
    if (switcher) {
      await user.click(switcher)
    }

    for (const [role, label, path] of [
      ['DISPATCHER', 'Dispatcher space', '/dispatcher'], ['ADMIN', 'Admin space', '/admin'],
    ] as const) {
      const visible = roles.includes(role) || (role === 'DISPATCHER' && roles.includes('ADMIN'))
      const item = nav.queryByRole('link', { name: new RegExp(label) }) || nav.queryByRole('menuitem', { name: new RegExp(label) })
      if (visible) expect(item).toHaveAttribute('href', path)
      else expect(item).not.toBeInTheDocument()
    }
  })

  it.each<{ roles: readonly SwiftDropRole[]; visible: boolean }>([
    { roles: ['CUSTOMER'], visible: true }, { roles: ['COURIER'], visible: false },
    { roles: ['DISPATCHER', 'ADMIN'], visible: false }, { roles: ['MERCHANT', 'CUSTOMER'], visible: true },
  ])('shows Customer space only to authorized customer accounts ($roles)', async ({ roles, visible }) => {
    const user = userEvent.setup()
    renderRoute('/login', { ...anonymousAuth, snapshot: { status: 'authenticated', subject: 'nav-subject', roles } })
    const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }))

    const switcher = nav.queryByRole('button', { name: /switch workspace/i })
    if (switcher) {
      await user.click(switcher)
    }

    const item = nav.queryByRole('link', { name: /customer space/i }) || nav.queryByRole('menuitem', { name: /customer space/i })
    if (visible) expect(item).toBeInTheDocument()
    else expect(item).not.toBeInTheDocument()
  })

  it.each(['unauthenticated', 'loading'] as const)('hides both staff navigation entries while %s', (status) => {
    renderRoute('/', { ...anonymousAuth, snapshot: { status, subject: null, roles: [] } })
    const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }))
    expect(nav.queryByRole('link', { name: /dispatcher space/i })).not.toBeInTheDocument()
    expect(nav.queryByRole('link', { name: /admin space/i })).not.toBeInTheDocument()
  })

  it('keeps both genuine staff roles navigable through the existing mobile menu and workspace switcher', async () => {
    const user = userEvent.setup()
    renderRoute('/login', {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'synthetic-multi-role', roles: ['DISPATCHER', 'ADMIN'] },
    })
    const toggle = screen.getByRole('button', { name: 'Open navigation' })
    await user.click(toggle)
    await user.keyboard('{Escape}')
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    // Navigate to Admin workspace (primary)
    await user.click(toggle)
    await user.click(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: /admin space/i }))
    expect(await screen.findByRole('heading', { name: 'Administration workspace' })).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    // Switch to Dispatcher workspace via Switch Workspace menu
    await user.click(toggle)
    const switcher = within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('button', { name: /switch workspace/i })
    await user.click(switcher)
    await user.click(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('menuitem', { name: /dispatcher space/i }))
    expect(await screen.findByRole('heading', { name: 'Dispatcher workspace' })).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('protects /merchant/enroll for authenticated users and redirects unauthenticated to login', async () => {
    const { unmount } = renderRoute('/merchant/enroll', anonymousAuth)
    expect(screen.getByRole('heading', { name: 'Opening sign-in' })).toBeInTheDocument()
    unmount()

    const auth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: customerFixture.keycloakSub, roles: ['CUSTOMER'] },
      getAccessToken: async () => 'test-token',
      profileFetch: async () => new Response(JSON.stringify(customerFixture)),
    }
    renderRoute('/merchant/enroll', auth)
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/register a business/i)
  })

  it('keeps the same Merchant tab bar mounted as the workspace changes sections', async () => {
    const user = userEvent.setup()
    const auth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'merchant-sub', roles: ['MERCHANT'] },
    }
    renderRoute('/merchant', auth)

    const tabs = await screen.findByRole('navigation', { name: 'Merchant space sections' })
    expect(within(tabs).getByRole('link', { name: 'Overview', current: 'page' })).toBeInTheDocument()

    for (const name of ['My orders', 'New Order', 'API Credentials', 'Webhooks', 'Overview']) {
      const link = within(tabs).getByRole('link', { name })
      await user.click(link)
      expect(await screen.findByRole('navigation', { name: 'Merchant space sections' })).toBe(tabs)
      expect(await within(tabs).findByRole('link', { name, current: 'page' })).toBe(link)
    }
  })

  it('protects /merchant/credentials for MERCHANT role only', async () => {
    const customerAuth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'customer-sub', roles: ['CUSTOMER'] },
    }
    const { unmount } = renderRoute('/merchant/credentials', customerAuth)
    expect(screen.getByRole('alert')).toHaveTextContent(/access unavailable/i)
    unmount()

    const merchantAuth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'merch-sub', roles: ['MERCHANT'] },
      getAccessToken: async () => 'test-token',
    }
    renderRoute('/merchant/credentials', merchantAuth)
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/api credentials/i)
  })

  it('renders Register a business on home as a workspace card with an icon only for non-merchant accounts', () => {
    const customerAuth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'customer-home-sub', roles: ['CUSTOMER'] },
    }
    const { unmount } = renderRoute('/', customerAuth)
    const enrollHeading = screen.getByRole('heading', { level: 3, name: 'Register a business' })
    const enrollCard = enrollHeading.closest('article')
    expect(enrollCard).not.toBeNull()
    expect(enrollCard?.querySelector('.workspace-icon svg')).not.toBeNull()
    expect(within(enrollCard!).getByRole('link', { name: 'Register a business' })).toHaveAttribute('href', '/merchant/enroll')
    unmount()

    const merchantAuth: AuthContextValue = {
      ...anonymousAuth,
      snapshot: { status: 'authenticated', subject: 'merchant-home-sub', roles: ['MERCHANT'] },
    }
    renderRoute('/', merchantAuth)
    expect(screen.queryByRole('heading', { level: 3, name: 'Register a business' })).not.toBeInTheDocument()
  })
})
