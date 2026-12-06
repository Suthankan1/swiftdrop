import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../../auth/context'
import { anonymousAuth } from '../../../test/authFixture'
import { DispatcherOperations } from './DispatcherOperations'
import type { CourierWorkloadItem } from '../api/dispatcher'
import { dashboardFixture, assignmentFixture } from '../testFixtures'

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
const dashboard = (value = dashboardFixture) => json({ data: { dispatcherDashboard: value } })
const workload = (items: CourierWorkloadItem[], page = 0, total = items.length) => json({
  items, currentPage: page, pageSize: 10, totalElements: total, totalPages: Math.ceil(total / 10),
  hasNext: (page + 1) * 10 < total, hasPrevious: page > 0,
})
const auth: AuthContextValue = { ...anonymousAuth, snapshot: { status: 'authenticated', subject: 'dispatcher-1', roles: ['DISPATCHER'] }, getAccessToken: async () => 'test-token' }
function setup(value = auth) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (session: AuthContextValue) => <QueryClientProvider client={client}><AuthContext value={session}><DispatcherOperations key={session.snapshot.subject} /></AuthContext></QueryClientProvider>
  const view = render(tree(value))
  return { ...view, client, switchAccount: (session: AuthContextValue) => view.rerender(tree(session)) }
}
async function select() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Choose courier for SWD-TEST-1' }))
  await user.selectOptions(screen.getByLabelText('Eligible courier'), 'courier-1')
  return user
}
beforeEach(() => vi.stubGlobal('fetch', vi.fn<typeof fetch>()))
afterEach(() => vi.unstubAllGlobals())
describe('Dispatcher operations', () => {
  it('filters by zone on the server, from page zero, and keeps the zone list', async () => {
    vi.mocked(fetch).mockImplementation(async () => dashboard())
    setup()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'GAL' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[1]![1]!.body))
    expect(body.variables).toEqual({ pagination: { page: 0, size: 20 }, zone: 'GAL' })
    expect(body.query).toContain('dispatcherDashboard(pagination: $pagination, zone: $zone)')
    // Zones seen earlier stay selectable after filtering, and All Zones drops the variable again.
    expect(screen.getByRole('button', { name: 'CMB' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'All Zones' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[2]![1]!.body)).variables).toEqual({ pagination: { page: 0, size: 20 } })
  })
  it('keeps unavailable or changed workloads distinct from an empty result', async () => {
    let attempts = 0
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url).endsWith('/graphql')) return dashboard()
      if (String(url).includes('/assignments/workload?')) {
        attempts++
        return attempts === 1 ? json({}, 503) : workload([{ ...assignmentFixture, parcel: null }])
      }
      return json({}, 503)
    })
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByRole('button', { name: 'View 2 parcels' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this courier’s parcels')
    expect(screen.queryByText('No active parcels for this courier.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Refresh workload' }))
    expect(await screen.findByText('Parcel details unavailable')).toBeInTheDocument()
    expect(screen.getByText(/workload and parcel list have changed/)).toBeInTheDocument()
  })
  it('shows zero parcels only after a successful empty workload read', async () => {
    vi.mocked(fetch).mockImplementation(async url => String(url).endsWith('/graphql')
      ? dashboard({ ...dashboardFixture, availableCouriers: [{ ...dashboardFixture.availableCouriers[0]!, activeAssignmentsCount: 0 }] })
      : workload([]))
    setup()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'View 0 parcels' }))
    expect(await screen.findByText('No active parcels for this courier.')).toBeInTheDocument()
  })

  it('pages one selected courier and renders its inline summary without parcel requests', async () => {
    const item = (index: number): CourierWorkloadItem => ({
      ...assignmentFixture, assignmentId: `assignment-${index}`, parcelId: `parcel-${index}`,
      parcel: { trackingNumber: `SWD-WORKLOAD-${index}`, currentStatus: 'PICKED_UP',
        pickupAddress: 'Fixture pickup', dropoffAddress: 'Fixture stop', weightKg: 2.5 },
    })
    vi.mocked(fetch).mockImplementation(async input => {
      const request = new URL(String(input))
      if (request.pathname === '/graphql') return dashboard({
        ...dashboardFixture, availableCouriers: [{ ...dashboardFixture.availableCouriers[0]!, activeAssignmentsCount: 11 }],
      })
      if (request.pathname !== '/api/v1/assignments/workload') return json({}, 404)
      expect(request.searchParams.get('courierSub')).toBe('courier-1')
      const page = Number(request.searchParams.get('page'))
      return workload(page ? [item(11)] : Array.from({length: 10}, (_, index) => item(index + 1)), page, 11)
    })
    setup()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'View 11 parcels' }))
    expect(await screen.findByText('SWD-WORKLOAD-10')).toBeInTheDocument()
    expect(screen.getByText('Assigned parcels (11)')).toBeInTheDocument()
    const pager = within(screen.getByRole('navigation', { name: 'Courier workload pagination' }))
    await user.click(pager.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByText('SWD-WORKLOAD-11')).toBeInTheDocument()
    expect(screen.getByText('Fixture pickup → Fixture stop')).toBeInTheDocument()
    expect(screen.queryByText('SWD-WORKLOAD-10')).not.toBeInTheDocument()
    const currentPager = within(screen.getByRole('navigation', { name: 'Courier workload pagination' }))
    expect(currentPager.getByRole('button', { name: 'Next page' })).toBeDisabled()
    expect(vi.mocked(fetch).mock.calls.map(([input]) => new URL(String(input)).pathname))
      .toEqual(['/graphql', '/api/v1/assignments/workload', '/api/v1/assignments/workload'])
  })

  it('aborts an in-flight assignment read when the panel closes', async () => {
    let signal: AbortSignal | null | undefined
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith('/graphql')) return dashboard()
      signal = init?.signal
      return new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Closed', 'AbortError'))))
    })
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByRole('button', { name: 'View 2 parcels' }))
    await waitFor(() => expect(signal?.aborted).toBe(false))
    await user.click(screen.getByRole('button', { name: 'Hide parcels' }))
    expect(signal?.aborted).toBe(true)
  })

  it('shows loading separately from an empty queue', async () => {
    let resolve!: (v: Response) => void
    vi.mocked(fetch).mockImplementation(() => new Promise(r => { resolve = r }))
    setup()
    expect(screen.getByRole('status')).toHaveTextContent('Loading queue')
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await act(async () => resolve(dashboard({ ...dashboardFixture, unassignedParcels: [], availableCouriers: [] })))
    expect(await screen.findByText('No unassigned parcels on this page.')).toBeInTheDocument()
    expect(screen.getByText('No eligible couriers available.')).toBeInTheDocument()
  })
  it('shows workloads, provider eligibility and selected parcel details', async () => {
    vi.mocked(fetch).mockResolvedValue(dashboard())
    setup()
    await select()
    expect(screen.getByText(/Test Courier · 2 of 5 places used · 3 available · Eligible/)).toBeInTheDocument()
    expect(screen.getByText(/Inactive Courier · 0 of 5 places used · 5 available · Not eligible/)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Inactive Courier/ })).toBeDisabled()
    expect(screen.getByText(/Parcel parcel-1 · Version 4/)).toBeInTheDocument()
    expect(screen.getByText('Assign SWD-TEST-1 to Test Courier?')).toBeInTheDocument()
  })
  it('requests next and previous pages from the server', async () => {
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const page = JSON.parse(String(init?.body)).variables.pagination.page
      return dashboard({ ...dashboardFixture, pageInfo: { ...dashboardFixture.pageInfo, currentPage: page, hasNext: page === 0 } })
    })
    setup()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Next page' }))
    expect(await screen.findByText(/Page 2 · 20 per page/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(await screen.findByText(/Page 1 · 20 per page/)).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('waits for acknowledgment, prevents duplicate commands and refreshes both projections', async () => {
    let resolve!: (v: Response) => void
    vi.mocked(fetch).mockResolvedValueOnce(dashboard()).mockImplementationOnce(() => new Promise(r => { resolve = r })).mockResolvedValueOnce(dashboard({ ...dashboardFixture, unassignedParcels: [], availableCouriers: dashboardFixture.availableCouriers.map(c => ({ ...c, activeAssignmentsCount: 3 })) }))
    setup()
    const user = await select()
    await user.dblClick(screen.getByRole('button', { name: 'Confirm assignment' }))
    expect(screen.getByRole('button', { name: 'Assigning…' })).toBeDisabled()
    expect(screen.queryByText('Assigned SWD-TEST-1 to Test Courier.')).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => resolve(json(assignmentFixture)))
    expect(await screen.findByText('Assigned SWD-TEST-1 to Test Courier.')).toBeInTheDocument()
    expect(await screen.findByText(/Test Courier · 3 of 5 places used/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose courier for SWD-TEST-1' })).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it.each([409, 400, 422, 403, 404, 503])('clears selection and refreshes after command rejection %s', async status => {
    vi.mocked(fetch).mockResolvedValueOnce(dashboard()).mockResolvedValueOnce(json({}, status)).mockResolvedValueOnce(dashboard())
    setup()
    const user = await select()
    await user.click(screen.getByRole('button', { name: 'Confirm assignment' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Confirm courier assignment' })).not.toBeInTheDocument())
    expect(fetch).toHaveBeenCalledTimes(3)
    if (status === 409) expect(screen.getByRole('alert')).toHaveTextContent('already assigned')
  })
  it('clears selection on cancel without submitting', async () => {
    vi.mocked(fetch).mockResolvedValue(dashboard())
    setup()
    const user = await select()
    await user.click(screen.getByRole('button', { name: 'Cancel assignment' }))
    expect(screen.queryByLabelText('Eligible courier')).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('requires a selected eligible courier', async () => {
    vi.mocked(fetch).mockResolvedValue(dashboard({ ...dashboardFixture, availableCouriers: [] }))
    setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Choose courier for SWD-TEST-1' }))
    expect(screen.getByRole('button', { name: 'Confirm assignment' })).toBeDisabled()
  })
  it('shows unavailable instead of an empty queue and can retry', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ errors: [{ extensions: { code: 'UNAVAILABLE' } }], data: null })).mockResolvedValueOnce(dashboard())
    setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Operations provider unavailable')
    expect(screen.queryByText('No unassigned parcels on this page.')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Refresh operations' }))
    expect(await screen.findByRole('button', { name: 'Choose courier for SWD-TEST-1' })).toBeInTheDocument()
  })
  it('delegates unauthorized GraphQL responses to shared session expiry', async () => {
    vi.mocked(fetch).mockResolvedValue(json({ errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }))
    const handleSessionExpiry = vi.fn(async () => {})
    setup({ ...auth, handleSessionExpiry })
    expect(await screen.findByRole('alert')).toHaveTextContent('session expired')
    expect(handleSessionExpiry).toHaveBeenCalledOnce()
  })
  it('aborts a pending old-account query and never renders its response', async () => {
    let resolve!: (v: Response) => void
    let oldSignal: AbortSignal | undefined | null
    vi.mocked(fetch).mockImplementationOnce((_url, init) => { oldSignal = init?.signal; return new Promise(r => { resolve = r }) }).mockResolvedValueOnce(dashboard({ ...dashboardFixture, unassignedParcels: [] }))
    const view = setup()
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    view.switchAccount({ ...auth, snapshot: { status: 'authenticated', subject: 'dispatcher-2', roles: ['DISPATCHER'] } })
    await act(async () => resolve(dashboard()))
    expect(oldSignal?.aborted).toBe(true)
    expect(await screen.findByText('No unassigned parcels on this page.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose courier for SWD-TEST-1' })).not.toBeInTheDocument()
  })
  it('aborts an in-flight command on unmount without publishing late success', async () => {
    let resolve!: (v: Response) => void
    let signal: AbortSignal | undefined | null
    vi.mocked(fetch).mockResolvedValueOnce(dashboard()).mockImplementationOnce((_url, init) => { signal = init?.signal; return new Promise(r => { resolve = r }) })
    const view = setup()
    const user = await select()
    await user.click(screen.getByRole('button', { name: 'Confirm assignment' }))
    view.unmount()
    await act(async () => resolve(json(assignmentFixture)))
    expect(signal?.aborted).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('refreshes after a network failure with unknown command outcome without replay', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(dashboard()).mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(dashboard())
    setup()
    const user = await select()
    await user.click(screen.getByRole('button', { name: 'Confirm assignment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('provider unavailable')
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/assignments'))).toHaveLength(1)
    expect(screen.queryByLabelText('Eligible courier')).not.toBeInTheDocument()
  })
  it('does not leave assignment controls enabled when canonical refresh fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(dashboard()).mockResolvedValueOnce(json(assignmentFixture)).mockResolvedValueOnce(json({}, 503))
    setup()
    const user = await select()
    await user.click(screen.getByRole('button', { name: 'Confirm assignment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('provider unavailable')
    expect(screen.queryByLabelText('Eligible courier')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose courier for SWD-TEST-1' })).not.toBeInTheDocument()
  })
  it('allows selecting 0/5 and 4/5 couriers while disabling 5/5 and 6/5 couriers with accurate badges', async () => {
    vi.mocked(fetch).mockResolvedValue(dashboard({
      ...dashboardFixture,
      availableCouriers: [
        { courierSub: 'courier-zero', fullName: 'Zero Courier', activeAssignmentsCount: 0, maxCapacity: 5, eligible: true },
        { courierSub: 'courier-four', fullName: 'Four Courier', activeAssignmentsCount: 4, maxCapacity: 5, eligible: true },
        { courierSub: 'courier-five', fullName: 'Sinthuha Nadesan', activeAssignmentsCount: 5, maxCapacity: 5, eligible: true },
        { courierSub: 'courier-six', fullName: 'Over Courier', activeAssignmentsCount: 6, maxCapacity: 5, eligible: true },
        { courierSub: 'courier-ineligible', fullName: 'Ineligible Over', activeAssignmentsCount: 6, maxCapacity: 5, eligible: false },
      ],
    }))
    setup()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Choose courier for SWD-TEST-1' }))

    // All couriers remain visible in workload monitoring with distinct status badges
    expect(screen.getByText(/Zero Courier · 0 of 5 places used · 5 available · Eligible/)).toBeInTheDocument()
    expect(screen.getByText(/Four Courier · 4 of 5 places used · 1 available · Eligible/)).toBeInTheDocument()
    expect(screen.getByText(/Sinthuha Nadesan · 5 of 5 places used · 0 available · At capacity/)).toBeInTheDocument()
    expect(screen.getByText(/Over Courier · 6 of 5 places used · 0 available · Over capacity/)).toBeInTheDocument()
    expect(screen.getByText(/Ineligible Over · 6 of 5 places used · 0 available · Not eligible/)).toBeInTheDocument()

    expect(screen.getAllByText('Available')).toHaveLength(2)
    expect(screen.getByText('Capacity Reached')).toBeInTheDocument()
    expect(screen.getByText('Over Capacity')).toBeInTheDocument()
    expect(screen.getByText('Not Eligible')).toBeInTheDocument()

    // Full and over-capacity couriers are disabled in the select along with ineligible couriers
    expect(screen.getByRole('option', { name: /Zero Courier/ })).toBeEnabled()
    expect(screen.getByRole('option', { name: /Four Courier/ })).toBeEnabled()
    expect(screen.getByRole('option', { name: /Sinthuha Nadesan/ })).toBeDisabled()
    expect(screen.getByRole('option', { name: /Over Courier/ })).toBeDisabled()
    expect(screen.getByRole('option', { name: /Ineligible Over/ })).toBeDisabled()

    // Selecting 0/5 then 4/5 enables Confirm assignment
    await user.selectOptions(screen.getByLabelText('Eligible courier'), 'courier-zero')
    expect(screen.getByRole('button', { name: 'Confirm assignment' })).toBeEnabled()
    await user.selectOptions(screen.getByLabelText('Eligible courier'), 'courier-four')
    expect(screen.getByRole('button', { name: 'Confirm assignment' })).toBeEnabled()
  })
  it('disables Confirm assignment when all eligible couriers are at or over capacity', async () => {
    vi.mocked(fetch).mockResolvedValue(dashboard({
      ...dashboardFixture,
      availableCouriers: [
        { courierSub: 'courier-five', fullName: 'Sinthuha Nadesan', activeAssignmentsCount: 5, maxCapacity: 5, eligible: true },
        { courierSub: 'courier-six', fullName: 'Over Courier', activeAssignmentsCount: 6, maxCapacity: 5, eligible: true },
      ],
    }))
    setup()
    const user = userEvent.setup()
    expect(await screen.findByText('All eligible couriers have reached capacity.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Choose courier for SWD-TEST-1' }))
    expect(screen.getByRole('option', { name: /Sinthuha Nadesan/ })).toBeDisabled()
    expect(screen.getByRole('option', { name: /Over Courier/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Confirm assignment' })).toBeDisabled()
  })
  it('shows capacity reached message and refreshes when backend returns 409 COURIER_CAPACITY_REACHED', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(dashboard({
        ...dashboardFixture,
        availableCouriers: [
          { courierSub: 'courier-1', fullName: 'Test Courier', activeAssignmentsCount: 4, maxCapacity: 5, eligible: true },
        ],
      }))
      .mockResolvedValueOnce(json({ status: 409, code: 'COURIER_CAPACITY_REACHED', detail: 'Courier capacity reached. Please select another available courier.' }, 409))
      .mockResolvedValueOnce(dashboard({
        ...dashboardFixture,
        availableCouriers: [
          { courierSub: 'courier-1', fullName: 'Test Courier', activeAssignmentsCount: 5, maxCapacity: 5, eligible: true },
        ],
      }))
    setup()
    const user = await select()
    await user.click(screen.getByRole('button', { name: 'Confirm assignment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Courier capacity reached. Please select another available courier.')
    expect(await screen.findByText('Capacity Reached')).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
