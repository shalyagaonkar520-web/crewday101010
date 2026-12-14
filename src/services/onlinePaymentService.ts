import { auth } from '@/firebase/config'
import { isNativeApp } from '@/platform'
import type { Registration } from '@/types'

/**
 * Online payment through Razorpay Checkout.
 *
 * Nothing here decides that a payment succeeded. The browser asks
 * `/api/razorpay-order` for an order (the route reads the price from the
 * event, so no amount is ever sent from here), shows Razorpay's checkout, and
 * forwards the signed callback payload to `/api/razorpay-verify`. Only the
 * server — via callback verification or the signed `/api/razorpay-webhook` —
 * marks the registration paid and unlocks the QR ticket.
 */

const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js'

/**
 * Where the `/api` routes live. On the website they are same-origin. The
 * Android app serves its pages from https://localhost, which has no API, so it
 * calls the deployed site instead (that route allows the app's origin).
 */
const API_ORIGIN = isNativeApp
  ? (import.meta.env.VITE_API_ORIGIN as string | undefined) || 'https://crewday.nirmaansolutions.in'
  : ''

export interface RazorpayOrder {
  orderId: string
  amount: number
  currency: string
  keyId: string
}

export interface RazorpayCheckoutSuccess {
  razorpay_payment_id: string
  razorpay_order_id: string
  razorpay_signature: string
}

export type CheckoutOutcome =
  | { status: 'paid'; response: RazorpayCheckoutSuccess | null }
  | { status: 'dismissed' }
  | { status: 'failed' }

interface CheckoutOptions {
  key: string
  amount: number
  currency: string
  order_id: string
  name: string
  description: string
  prefill: { name: string; email: string; contact: string }
  notes: Record<string, string>
  theme: { color: string }
  config: typeof CHECKOUT_DISPLAY
  handler: (response?: Partial<RazorpayCheckoutSuccess>) => void
  modal: { ondismiss: () => void }
}

/**
 * Checkout layout: a "Pay using UPI" block first, naming Google Pay, PhonePe
 * and Paytm (on a phone these open the app directly; on a computer Razorpay
 * offers a QR or UPI ID instead), with Razorpay's usual cards, netbanking and
 * wallets below. This only changes what Checkout shows first; Razorpay still
 * decides what the account can accept.
 */
export const CHECKOUT_DISPLAY = {
  display: {
    blocks: {
      upi: {
        name: 'Pay using UPI',
        instruments: [
          { method: 'upi', flows: ['intent', 'qr', 'collect'], apps: ['google_pay', 'phonepe', 'paytm'] },
        ],
      },
    },
    sequence: ['block.upi'],
    preferences: { show_default_blocks: true },
  },
}

interface CheckoutInstance {
  open: () => void
  on: (event: 'payment.failed', handler: (response: unknown) => void) => void
}

declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => CheckoutInstance
  }
}

export class OnlinePaymentError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
    this.name = 'OnlinePaymentError'
  }
}

let scriptPromise: Promise<void> | null = null

/** Load Razorpay's checkout script once; reject (and allow a retry) if it is blocked. */
export function loadCheckoutScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = CHECKOUT_SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      scriptPromise = null
      script.remove()
      reject(new OnlinePaymentError('script-blocked', 'Could not load the payment window.'))
    }
    document.head.appendChild(script)
  })
  return scriptPromise
}

/** Ask the server for an order for this registration. The amount is decided there. */
export async function createRazorpayOrder(registrationId: string): Promise<RazorpayOrder> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => undefined)
  if (!idToken) {
    throw new OnlinePaymentError('unauthenticated', 'Please sign in again to pay online.')
  }

  let response: Response
  try {
    response = await fetch(`${API_ORIGIN}/api/razorpay-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ registrationId }),
    })
  } catch {
    throw new OnlinePaymentError('order-failed', 'Could not start the payment. Please try again.')
  }

  if (response.ok) {
    const order = (await response.json().catch(() => null)) as Partial<RazorpayOrder> | null
    if (
      order &&
      typeof order.orderId === 'string' &&
      typeof order.amount === 'number' &&
      typeof order.currency === 'string' &&
      typeof order.keyId === 'string'
    ) {
      return order as RazorpayOrder
    }
    throw new OnlinePaymentError('order-failed', 'Could not start the payment. Please try again.')
  }
  // 503: payments are not set up on the server; 404: no such registration/event.
  if (response.status === 503 || response.status === 404) {
    throw new OnlinePaymentError(
      'not-available',
      'Online payment is not available right now. Please try again in a few minutes.',
    )
  }
  if (response.status === 401) {
    throw new OnlinePaymentError('unauthenticated', 'Please sign in again to pay online.')
  }
  throw new OnlinePaymentError('order-failed', 'Could not start the payment. Please try again.')
}

function asCallbackSuccess(raw?: Partial<RazorpayCheckoutSuccess>): RazorpayCheckoutSuccess | null {
  if (
    raw &&
    typeof raw.razorpay_payment_id === 'string' &&
    raw.razorpay_payment_id.length > 0 &&
    typeof raw.razorpay_order_id === 'string' &&
    raw.razorpay_order_id.length > 0 &&
    typeof raw.razorpay_signature === 'string' &&
    raw.razorpay_signature.length > 0
  ) {
    return {
      razorpay_payment_id: raw.razorpay_payment_id,
      razorpay_order_id: raw.razorpay_order_id,
      razorpay_signature: raw.razorpay_signature,
    }
  }
  return null
}

/**
 * Open Razorpay's checkout for an order. Resolves `{ status: 'paid', response }`
 * when Checkout's callback runs (still verified on the server before unlocking
 * the QR), `{ status: 'dismissed' }` if closed, or `{ status: 'failed' }` if declined.
 */
export function openCheckout(
  order: RazorpayOrder,
  registration: Registration,
): Promise<CheckoutOutcome> {
  return new Promise((resolve) => {
    const Razorpay = window.Razorpay
    if (!Razorpay) {
      resolve({ status: 'failed' })
      return
    }
    const checkout = new Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      order_id: order.orderId,
      name: 'CrewDay',
      description: registration.eventTitle,
      prefill: {
        name: registration.name,
        email: registration.email,
        contact: registration.phone,
      },
      notes: { registrationId: registration.id },
      theme: { color: '#ec4899' },
      config: CHECKOUT_DISPLAY,
      handler: (response) => resolve({ status: 'paid', response: asCallbackSuccess(response) }),
      modal: { ondismiss: () => resolve({ status: 'dismissed' }) },
    })
    checkout.on('payment.failed', () => resolve({ status: 'failed' }))
    checkout.open()
  })
}

/**
 * Send Razorpay Checkout's signed callback to `/api/razorpay-verify` so the
 * server verifies the signature and Razorpay payment status and unlocks the QR.
 * Transient errors fall back to `'pending_capture'` so the webhook can finish.
 */
export async function verifyRazorpayPayment(
  registrationId: string,
  payment: RazorpayCheckoutSuccess,
): Promise<'confirmed' | 'pending_capture'> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => undefined)
  if (!idToken) {
    throw new OnlinePaymentError('unauthenticated', 'Please sign in again to verify your payment.')
  }

  let response: Response
  try {
    response = await fetch(`${API_ORIGIN}/api/razorpay-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ registrationId, ...payment }),
    })
  } catch {
    return 'pending_capture'
  }

  if (response.status === 200) {
    const data = (await response.json().catch(() => null)) as { status?: string } | null
    if (data?.status === 'confirmed' || data?.status === 'already_processed') return 'confirmed'
    return 'pending_capture'
  }
  if (response.status === 202) return 'pending_capture'

  if (response.status === 401) {
    throw new OnlinePaymentError('unauthenticated', 'Please sign in again to verify your payment.')
  }
  if (response.status === 400 || response.status === 403 || response.status === 409) {
    const data = (await response.json().catch(() => null)) as { error?: string } | null
    throw new OnlinePaymentError(
      'verification-failed',
      data?.error || 'Could not verify your payment. Please contact the organiser.',
    )
  }

  return 'pending_capture'
}
