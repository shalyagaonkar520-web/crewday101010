import { Link } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { CreditCard, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { REFUND_CUTOFF_HOURS } from '@/utils/constants'
import { InlineAlert } from '@/components/ui/Feedback'
import {
  createRazorpayOrder,
  loadCheckoutScript,
  openCheckout,
  OnlinePaymentError,
  verifyRazorpayPayment,
} from '@/services/onlinePaymentService'
import { formatPrice } from '@/utils/format'
import type { Registration } from '@/types'

type State =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'confirming'; verified: boolean }
  | { status: 'slow' }
  | { status: 'error'; message: string }

/** The UPI apps Razorpay Checkout lists first (see CHECKOUT_DISPLAY). */
const PAY_WITH = ['Google Pay', 'PhonePe', 'Paytm', 'Any UPI app']

/** How long to wait for the server to confirm before telling the person it is slow. */
const CONFIRM_WAIT_MS = 60_000

/**
 * "Pay online" for a registration waiting for payment.
 *
 * Paying here never confirms the seat on the client. After Razorpay's checkout
 * reports success, the signed callback is sent to `/api/razorpay-verify` (with
 * `/api/razorpay-webhook` as backup) and the parent page's live registration
 * subscription unlocks the QR ticket as soon as the server confirms payment.
 */
export function OnlineCheckoutButton({ registration }: { registration: Registration }) {
  const [state, setState] = useState<State>({ status: 'idle' })
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const start = async () => {
    window.clearTimeout(timer.current)
    setState({ status: 'preparing' })
    try {
      const [order] = await Promise.all([
        createRazorpayOrder(registration.id),
        loadCheckoutScript(),
      ])
      const outcome = await openCheckout(order, registration)
      if (outcome.status === 'paid') {
        setState({ status: 'confirming', verified: false })
        timer.current = window.setTimeout(() => setState({ status: 'slow' }), CONFIRM_WAIT_MS)
        if (outcome.response) {
          const verification = await verifyRazorpayPayment(registration.id, outcome.response)
          if (verification === 'confirmed') {
            window.clearTimeout(timer.current)
            setState({ status: 'confirming', verified: true })
          }
        }
      } else if (outcome.status === 'failed') {
        setState({ status: 'error', message: 'The payment did not go through. You have not been charged; please try again.' })
      } else {
        setState({ status: 'idle' })
      }
    } catch (caught) {
      window.clearTimeout(timer.current)
      setState({
        status: 'error',
        message:
          caught instanceof OnlinePaymentError
            ? caught.message
            : 'Could not start the payment. Please try again.',
      })
    }
  }

  if (state.status === 'confirming' || state.status === 'slow') {
    return (
      <InlineAlert tone={state.status === 'slow' ? 'warning' : 'info'}>
        {state.status === 'slow'
          ? 'Your payment is taking longer than usual to confirm. Keep this page open and do not pay again; your ticket appears here as soon as it is confirmed. If it does not, contact the organiser with your registration ID.'
          : state.verified
            ? 'Payment confirmed! Unlocking your QR ticket…'
            : 'Payment received. Waiting for Razorpay to confirm it; your QR ticket unlocks here automatically.'}
      </InlineAlert>
    )
  }

  const busy = state.status === 'preparing'

  return (
    <div>
      <Button
        fullWidth
        loading={busy}
        icon={<Smartphone size={17} aria-hidden />}
        onClick={() => void start()}
      >
        Pay {formatPrice(registration.price, registration.currency)}
      </Button>
      <ul className="mt-3 flex flex-wrap justify-center gap-2" aria-label="Ways to pay">
        {PAY_WITH.map((name) => (
          <li key={name}>
            <button
              type="button"
              disabled={busy}
              onClick={() => void start()}
              className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink-700 ring-1 ring-ink-100 transition hover:bg-brand-50 hover:text-brand-700 hover:ring-brand-200 disabled:opacity-50"
            >
              {name}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink-700 ring-1 ring-ink-100 transition hover:bg-brand-50 hover:text-brand-700 hover:ring-brand-200 disabled:opacity-50"
          >
            <CreditCard size={13} aria-hidden /> Cards &amp; netbanking
          </button>
        </li>
      </ul>
      <p className="mt-2 text-center text-xs text-ink-500">
        Secure payment through Razorpay. Free cancellation up to {REFUND_CUTOFF_HOURS} hours before
        the event; see the{' '}
        <Link to="/refund-policy" className="font-semibold text-brand-600 hover:underline">
          refund policy
        </Link>
        .
      </p>
      {state.status === 'error' ? (
        <div className="mt-3">
          <InlineAlert tone="danger">{state.message}</InlineAlert>
        </div>
      ) : null}
    </div>
  )
}
