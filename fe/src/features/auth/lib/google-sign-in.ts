import { ApiRoutes } from '@api/apiRoutes'
import { safeRedirectPath } from '@/lib/safe-redirect'

const GOOGLE_RETURN_CODES = [
  'success',
  'password_removed',
  'cancelled',
  'failed',
  'email_unverified',
  'identity_mismatch',
  'confirm_link',
  'rate_limited',
] as const

export type GoogleReturnCode = (typeof GOOGLE_RETURN_CODES)[number]

export type GoogleReturnOutcome =
  | { kind: 'none' }
  | { kind: 'enter'; to: string; noticeKey?: string }
  | { kind: 'message'; messageKey: string }
  | { kind: 'confirm_link' }

const DEFAULT_DESTINATION = '/recipes'

const FAILURE_MESSAGE_KEYS = {
  cancelled: 'auth.google.cancelled',
  failed: 'auth.google.failed',
  email_unverified: 'auth.google.emailUnverified',
  identity_mismatch: 'auth.google.identityMismatch',
  rate_limited: 'error.rateLimited',
} as const

function isGoogleReturnCode(value: string): value is GoogleReturnCode {
  return (GOOGLE_RETURN_CODES as readonly string[]).includes(value)
}

export function parseGoogleReturnCode(
  value: unknown,
): GoogleReturnCode | undefined {
  if (typeof value !== 'string' || !value) return undefined

  return isGoogleReturnCode(value) ? value : 'failed'
}

export function resolveGoogleReturn({
  code,
  redirect,
  hasSession,
  origin,
}: {
  code?: GoogleReturnCode
  redirect?: string
  hasSession: boolean
  origin?: string
}): GoogleReturnOutcome {
  if (!code) return { kind: 'none' }
  if (code === 'confirm_link') return { kind: 'confirm_link' }

  if (code !== 'success' && code !== 'password_removed') {
    return { kind: 'message', messageKey: FAILURE_MESSAGE_KEYS[code] }
  }

  if (!hasSession) {
    return { kind: 'message', messageKey: FAILURE_MESSAGE_KEYS.failed }
  }

  const to = safeRedirectPath(redirect, origin) ?? DEFAULT_DESTINATION

  return code === 'password_removed'
    ? { kind: 'enter', to, noticeKey: 'auth.google.passwordRemoved' }
    : { kind: 'enter', to }
}

export function dropGoogleReturn({
  redirect,
}: {
  google?: GoogleReturnCode
  redirect?: string
}): { redirect?: string } {
  return redirect === undefined ? {} : { redirect }
}

export function buildGoogleStartUrl({
  apiUrl,
  deviceId,
  redirect,
  linkConfirmed,
}: {
  apiUrl: string
  deviceId: string
  redirect?: string
  linkConfirmed?: boolean
}): string {
  const query = new URLSearchParams({ deviceId })
  if (redirect) query.set('redirect', redirect)
  if (linkConfirmed) query.set('linkConfirmed', '1')

  return `${apiUrl}${ApiRoutes.auth.googleStart}?${query}`
}
