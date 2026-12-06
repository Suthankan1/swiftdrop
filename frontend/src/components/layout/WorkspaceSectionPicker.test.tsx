import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { CustomerNav } from '../../features/customer/components/CustomerNav'
import { MerchantNav } from '../../features/merchant/components/MerchantNav'

function CurrentLocation() {
  const { pathname, search } = useLocation()
  return <output aria-label="Current URL">{pathname}{search}</output>
}

describe('workspace section navigation', () => {
  it('represents a customer confirmation child page separately so Send a parcel remains reachable', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/customer/booking/confirmed/synthetic-parcel']}>
        <CustomerNav />
        <CurrentLocation />
      </MemoryRouter>,
    )

    const picker = screen.getByRole('combobox', { name: 'Customer space sections' })
    expect(picker).toHaveValue('/customer/booking/confirmed/synthetic-parcel')
    await user.selectOptions(picker, '/customer/quote')
    expect(picker).toHaveValue('/customer/quote')
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('/customer/quote')
  })

  it('represents a merchant order detail child page separately so My orders and CSV upload remain reachable', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/merchant/orders/synthetic-parcel']}>
        <MerchantNav />
        <CurrentLocation />
      </MemoryRouter>,
    )

    const picker = screen.getByRole('combobox', { name: 'Merchant space sections' })
    expect(picker).toHaveValue('/merchant/orders/synthetic-parcel')
    await user.selectOptions(picker, '/merchant/orders')
    expect(picker).toHaveValue('/merchant/orders')
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('/merchant/orders')
    await user.selectOptions(picker, '/merchant/orders?upload=1')
    expect(picker).toHaveValue('/merchant/orders?upload=1')
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('/merchant/orders?upload=1')
  })
})
