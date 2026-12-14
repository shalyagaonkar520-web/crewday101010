import {
  appCorsOptions,
  handleVerifyRequest,
  methodNotAllowed,
  withAppCors,
} from './_lib/payments.js'
import { productionOrderDeps } from './_lib/runtime.js'

/**
 * POST /api/razorpay-verify — verify Razorpay Checkout's signed callback
 * (`razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`) and
 * confirm the registration once Razorpay reports the payment as captured.
 */
export async function POST(request: Request): Promise<Response> {
  return withAppCors(request, await handleVerifyRequest(request, productionOrderDeps()))
}

export const OPTIONS = appCorsOptions

// Every other method is refused explicitly.
export const GET = methodNotAllowed
export const PUT = methodNotAllowed
export const PATCH = methodNotAllowed
export const DELETE = methodNotAllowed
