import { useTranslation } from 'react-i18next'

import { AuthSplitLayout } from '@pages/auth/AuthSplitLayout'
import { GoogleSignInButton } from '@features/auth/components/GoogleSignInButton'
import { LoginForm } from '@features/auth/components/LoginForm'
import { Alert } from '@components/ui/alert'
import { FieldSeparator } from '@components/ui/field'

import loginIllustration from '@/assets/images/login-illustration.webp'

type LoginPageProps = {
  redirect?: string
  messageKey?: string
}

// A stable reference, so the message takes the focus only when it appears.
const focusOnMount = (node: HTMLDivElement | null) => {
  node?.focus()
}

export const LoginPage = ({ redirect, messageKey }: LoginPageProps) => {
  const { t } = useTranslation()

  return (
    <AuthSplitLayout illustration={loginIllustration}>
      <p className="text-label font-semibold uppercase tracking-[0.24em] text-brand">
        {t('auth.login.eyebrow')}
      </p>

      <h1 className="mt-4 font-heading text-h2 text-foreground md:text-h1">
        {t('auth.login.title')}
      </h1>

      <p className="mt-3 text-body-large text-muted-foreground">
        {t('auth.login.description')}
      </p>

      <div className="mt-8 flex flex-col gap-6 md:mt-10">
        {messageKey ? (
          <Alert
            ref={focusOnMount}
            tabIndex={-1}
            variant={messageKey === 'auth.google.cancelled' ? 'info' : 'error'}
          >
            {t(messageKey)}
          </Alert>
        ) : null}

        <LoginForm
          redirectTo={redirect}
          alternativeSignIn={
            <>
              <FieldSeparator>{t('auth.google.or')}</FieldSeparator>
              <GoogleSignInButton redirect={redirect} />
            </>
          }
        />
      </div>
    </AuthSplitLayout>
  )
}
