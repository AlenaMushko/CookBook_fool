import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Routes } from '@constants/routes'

import { AuthSplitLayout } from '@pages/auth/AuthSplitLayout'
import { GoogleSignInButton } from '@features/auth/components/GoogleSignInButton'
import { RegisterForm } from '@features/auth/components/RegisterForm'
import { FieldSeparator } from '@components/ui/field'

import registerIllustration from '@/assets/images/register-illustration.webp'

export const RegisterPage = () => {
  const { t } = useTranslation()

  return (
    <AuthSplitLayout illustration={registerIllustration}>
      <p className="text-label font-semibold uppercase tracking-[0.24em] text-brand">
        {t('auth.register.eyebrow')}
      </p>

      <h1 className="mt-4 font-heading text-h2 text-foreground md:text-h1">
        {t('auth.register.title')}
      </h1>

      <p className="mt-3 text-body-large text-muted-foreground">
        {t('auth.register.description')}
      </p>

      <div className="mt-8 flex flex-col gap-6 md:mt-10">
        <RegisterForm
          alternativeSignIn={
            <>
              <FieldSeparator>{t('auth.google.or')}</FieldSeparator>
              <GoogleSignInButton />
            </>
          }
        />
      </div>

      <div className="mt-4 text-center text-[14px]">
        <Link to={Routes.PRIVACY} className="text-muted-foreground underline">
          {t('footer.privacy')}
        </Link>
      </div>
    </AuthSplitLayout>
  )
}
