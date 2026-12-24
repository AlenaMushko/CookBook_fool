import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LoginPage } from '@pages/auth/LoginPage'
import {
  dropGoogleReturn,
  parseGoogleReturnCode,
  resolveGoogleReturn,
  type GoogleReturnCode,
} from '@features/auth/lib/google-sign-in'
import { hasAuthSession } from '@/lib/auth-session'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { showToast } from '@/lib/toast'

const GOOGLE_NOTICE_TIMEOUT_MS = 10_000

type LoginSearch = {
  redirect?: string
  google?: GoogleReturnCode
}

export const Route = createFileRoute('/(auth)/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({
    redirect: safeRedirectPath(search.redirect),
    google: parseGoogleReturnCode(search.google),
  }),
  component: LoginRoutePage,
})

function LoginRoutePage() {
  const { redirect, google } = Route.useSearch()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const { t } = useTranslation()
  const hasEntered = useRef(false)

  // Kept from the first render: the code is removed from the address below.
  const [outcome] = useState(() =>
    resolveGoogleReturn({
      code: google,
      redirect,
      hasSession: hasAuthSession(),
    }),
  )

  useEffect(() => {
    if (outcome.kind !== 'message') return
    void navigate({ search: dropGoogleReturn, replace: true })
  }, [outcome, navigate])

  useEffect(() => {
    if (outcome.kind !== 'enter' || hasEntered.current) return
    hasEntered.current = true

    const { to, noticeKey } = outcome
    if (noticeKey) {
      // The toaster is a parent and subscribes in its own effect, which runs
      // after this one. A toast added right now would be lost.
      queueMicrotask(() =>
        showToast(t(noticeKey), 'info', GOOGLE_NOTICE_TIMEOUT_MS),
      )
    }
    router.history.replace(to)
  }, [outcome, router, t])

  if (outcome.kind === 'enter') return null

  return (
    <LoginPage
      redirect={redirect}
      messageKey={
        outcome.kind === 'message' ? outcome.messageKey : undefined
      }
    />
  )
}
