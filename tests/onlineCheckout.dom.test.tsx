/**
 * The online (Razorpay) checkout button.
 *
 * Razorpay itself, the /api/razorpay-* routes and the network are all stubbed:
 * these tests prove what the browser does and, just as important, what it never
 * does (send an amount, or mark anything paid without server verification).
 */

import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Registration } from '@/types'

// The panel links to the refund policy, so it needs a router around it.
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MemoryRouter })

const getPaymentSettings = vi.hoisted(() => vi.fn())
const createRazorpayOrder = vi.hoisted(() => vi.fn())
const openCheckout = vi.hoisted(() => vi.fn())
const loadCheckoutScript = vi.hoisted(() => vi.fn())
const verifyRazorpayPayment = vi.hoisted(() => vi.fn())

vi.mock('@/services/paymentService', () => ({ getPaymentSettings }))
vi.mock('@/utils/constants', async () => ({
  ...(await vi.importActual<typeof import('@/utils/constants')>('@/utils/constants')),
  ONLINE_PAYMENTS: true,
}))
vi.mock('@/services/onlinePaymentService', async () => ({
  ...(await vi.importActual<typeof import('@/services/onlinePaymentService')>(
    '@/services/onlinePaymentService',
  )),
  createRazorpayOrder,
  openCheckout,
  loadCheckoutScript,
  verifyRazorpayPayment,
}))

import { PaymentPanel } from '@/components/payments/PaymentPanel'
import { OnlinePaymentError } from '@/services/onlinePaymentService'

const ORDER = { orderId: 'order_ABC123', amount: 19900, currency: 'INR', keyId: 'rzp_test_public' }
const CALLBACK = {
  razorpay_payment_id: 'pay_XYZ789',
  razorpay_order_id: 'order_ABC123',
  razorpay_signature: 'a'.repeat(64),
}

function registration(overrides: Partial<Registration> = {}): Registration {
  return {
    id: 'event-1__user-1',
    registrationCode: 'CD-2030-8F4A92',
    eventId: 'event-1',
    eventTitle: 'Sunday Guitar Jam',
    eventDate: '2030-09-22',
    eventStartTime: '17:00',
    eventVenue: 'The Humming Tree',
    eventImageURL: '',
    userId: 'user-1',
    name: 'Asha',
    email: 'asha@example.com',
    phone: '9876543210',
    participationType: 'participant',
    price: 199,
    currency: 'INR',
    paymentStatus: 'pending',
    registrationStatus: 'pending_payment',
    qrToken: 'token',
    attendanceStatus: 'not_checked_in',
    registeredAt: null,
    checkInTime: null,
    checkedInBy: '',
    cancelledAt: null,
    updatedAt: null,
    ...overrides,
  }
}

beforeEach(() => {
  getPaymentSettings.mockReset().mockResolvedValue({ upiId: 'crewday@okaxis', payeeName: 'CrewDay' })
  createRazorpayOrder.mockReset().mockResolvedValue(ORDER)
  loadCheckoutScript.mockReset().mockResolvedValue(undefined)
  openCheckout.mockReset().mockResolvedValue({ status: 'dismissed' })
  verifyRazorpayPayment.mockReset().mockResolvedValue('pending_capture')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const payButton = () => screen.findByRole('button', { name: /^pay .*199$/i })

describe('online checkout button', () => {
  it('is the only way to pay when online payments are on: no direct UPI to the organiser', async () => {
    render(<PaymentPanel registration={registration()} />)
    expect(await payButton()).toBeTruthy()
    expect(screen.queryByText(/crewday@okaxis/)).toBeNull()
    expect(screen.queryByRole('link', { name: /pay with upi app/i })).toBeNull()
    expect(getPaymentSettings).not.toHaveBeenCalled()
    expect(screen.getByText(/unlocks here automatically as soon as razorpay confirms/i)).toBeTruthy()
  })

  it('names the UPI apps and cards and lets the person tap them directly', async () => {
    render(<PaymentPanel registration={registration()} />)
    const ways = within(await screen.findByRole('list', { name: /ways to pay/i }))
    for (const name of ['Google Pay', 'PhonePe', 'Paytm', 'Any UPI app']) {
      expect(ways.getByText(name)).toBeTruthy()
    }
    expect(ways.getByText(/cards & netbanking/i)).toBeTruthy()

    fireEvent.click(ways.getByRole('button', { name: 'Google Pay' }))
    await waitFor(() => expect(openCheckout).toHaveBeenCalledTimes(1))
  })

  it('does not appear for a confirmed registration', async () => {
    const { container } = render(
      <PaymentPanel registration={registration({ registrationStatus: 'confirmed', paymentStatus: 'paid' })} />,
    )
    await waitFor(() => expect(container.textContent).toBe(''))
  })

  it('asks the server for an order by registration id only, never sending an amount', async () => {
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    await waitFor(() => expect(openCheckout).toHaveBeenCalled())
    expect(createRazorpayOrder).toHaveBeenCalledTimes(1)
    expect(createRazorpayOrder.mock.calls[0]).toEqual(['event-1__user-1'])
    expect(openCheckout.mock.calls[0][0]).toEqual(ORDER)
  })

  it('verifies the Razorpay callback on the server and unlocks once confirmed', async () => {
    openCheckout.mockResolvedValue({ status: 'paid', response: CALLBACK })
    verifyRazorpayPayment.mockResolvedValue('confirmed')
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    expect(await screen.findByText(/payment confirmed! unlocking your qr ticket/i)).toBeTruthy()
    expect(verifyRazorpayPayment).toHaveBeenCalledWith('event-1__user-1', CALLBACK)
    expect(screen.queryByRole('button', { name: /^pay /i })).toBeNull()
  })

  it('waits for the webhook when capture is still pending', async () => {
    openCheckout.mockResolvedValue({ status: 'paid', response: CALLBACK })
    verifyRazorpayPayment.mockResolvedValue('pending_capture')
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    expect(await screen.findByText(/waiting for razorpay to confirm/i)).toBeTruthy()
    // The pay button is gone while confirming, so it cannot be tapped twice.
    expect(screen.queryByRole('button', { name: /^pay /i })).toBeNull()
  })

  it('shows a retryable error if Razorpay callback verification fails', async () => {
    openCheckout.mockResolvedValue({ status: 'paid', response: CALLBACK })
    verifyRazorpayPayment.mockRejectedValue(
      new OnlinePaymentError('verification-failed', 'Payment signature could not be verified.'),
    )
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    expect(await screen.findByText(/signature could not be verified/i)).toBeTruthy()
    expect(await payButton()).toBeTruthy()
  })

  it('tells the person not to pay twice if confirmation is slow', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    openCheckout.mockResolvedValue({ status: 'paid', response: CALLBACK })
    verifyRazorpayPayment.mockResolvedValue('pending_capture')
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    await screen.findByText(/waiting for razorpay to confirm/i)
    await vi.advanceTimersByTimeAsync(61_000)
    expect(await screen.findByText(/do not pay again/i)).toBeTruthy()
  })

  it('goes back to idle quietly when the checkout is closed', async () => {
    openCheckout.mockResolvedValue({ status: 'dismissed' })
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    await waitFor(() => expect(openCheckout).toHaveBeenCalled())
    expect(await payButton()).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(verifyRazorpayPayment).not.toHaveBeenCalled()
  })

  it('reports a declined payment and lets the person try again', async () => {
    openCheckout.mockResolvedValue({ status: 'failed' })
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    expect(await screen.findByText(/did not go through/i)).toBeTruthy()
    expect(await payButton()).toBeTruthy()
    expect(verifyRazorpayPayment).not.toHaveBeenCalled()
  })

  it('explains when online payment is not set up on the server', async () => {
    createRazorpayOrder.mockRejectedValue(
      new OnlinePaymentError('not-available', 'Online payment is not available right now. Please try again in a few minutes.'),
    )
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    expect(await screen.findByText(/not available right now/i)).toBeTruthy()
    expect(openCheckout).not.toHaveBeenCalled()
  })

  it('shows a retryable error when the payment window cannot load', async () => {
    loadCheckoutScript.mockRejectedValue(new OnlinePaymentError('script-blocked', 'Could not load the payment window.'))
    render(<PaymentPanel registration={registration()} />)
    fireEvent.click(await payButton())
    expect(await screen.findByText(/could not load the payment window/i)).toBeTruthy()
    expect(openCheckout).not.toHaveBeenCalled()
    expect(await payButton()).toBeTruthy()
  })
})
