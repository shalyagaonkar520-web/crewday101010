/**
 * QR Ticket locking behaviour and ONLINE_PAYMENTS default.
 *
 * Ensures the QR code is strictly locked (not rendered at all) until
 * registrationStatus === 'confirmed', so paid tickets cannot display or unlock a
 * QR before Razorpay confirmation completes.
 */

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { QRTicket } from '@/components/qr/QRTicket'
import { ONLINE_PAYMENTS } from '@/utils/constants'
import type { Registration } from '@/types'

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
    qrToken: 'secret-token',
    attendanceStatus: 'not_checked_in',
    registeredAt: null,
    checkInTime: null,
    checkedInBy: '',
    cancelledAt: null,
    updatedAt: null,
    ...overrides,
  }
}

afterEach(cleanup)

describe('QRTicket', () => {
  it('locks and hides the QR canvas while payment is pending', () => {
    const { container } = render(<QRTicket registration={registration()} />)
    expect(screen.getByTestId('qr-locked')).toBeTruthy()
    expect(screen.getByText(/qr ticket locked/i)).toBeTruthy()
    expect(screen.getByText(/complete your payment below to unlock/i)).toBeTruthy()
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('locks and hides the QR canvas when cancelled or waitlisted', () => {
    const { container, rerender } = render(
      <QRTicket registration={registration({ registrationStatus: 'cancelled' })} />,
    )
    expect(screen.getByTestId('qr-locked')).toBeTruthy()
    expect(screen.getByText(/ticket cancelled/i)).toBeTruthy()
    expect(container.querySelector('canvas')).toBeNull()

    rerender(<QRTicket registration={registration({ registrationStatus: 'waitlisted' })} />)
    expect(screen.getByTestId('qr-locked')).toBeTruthy()
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('unlocks and renders the QR canvas once registration is confirmed', () => {
    const { container } = render(
      <QRTicket
        registration={registration({
          registrationStatus: 'confirmed',
          paymentStatus: 'paid',
        })}
      />,
    )
    expect(screen.queryByTestId('qr-locked')).toBeNull()
    expect(container.querySelector('canvas')).toBeTruthy()
    expect(screen.getByText(/show this qr code at the venue/i)).toBeTruthy()
  })
})

describe('ONLINE_PAYMENTS flag', () => {
  it('defaults to true when VITE_ONLINE_PAYMENTS is not explicitly false', () => {
    expect(ONLINE_PAYMENTS).toBe(true)
  })
})
