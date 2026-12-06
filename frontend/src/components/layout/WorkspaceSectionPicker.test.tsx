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
  it('selects booking for a customer confirmation and opens a different section', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/customer/booking/confirmed/synthetic-parcel']}>
        <CustomerNav />
        <CurrentLocation />
      </MemoryRouter>,
    )

    const picker = screen.getByRole('combobox', { name: 'Customer space sections' })
    expect(picker).toHaveValue('/customer/quote')
    await user.selectOptions(picker, '/customer/history')
    expect(picker).toHaveValue('/customer/history')
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('/customer/history')
  })

  it('recognizes a merchant detail and opens the CSV action with its query', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/merchant/orders/synthetic-parcel']}>
        <MerchantNav />
        <CurrentLocation />
      </MemoryRouter>,
    )

    const picker = screen.getByRole('combobox', { name: 'Merchant space sections' })
    expect(picker).toHaveValue('/merchant/orders')
    await user.selectOptions(picker, '/merchant/orders?upload=1')
    expect(picker).toHaveValue('/merchant/orders?upload=1')
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('/merchant/orders?upload=1')
  })
})
