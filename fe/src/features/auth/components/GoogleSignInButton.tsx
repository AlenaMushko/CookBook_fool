import { useTranslation } from 'react-i18next'

import { Button } from '@components/ui/button'
import CONFIG from '@/config/config'
import { getDeviceId } from '@/lib/device'

import { buildGoogleStartUrl } from '../lib/google-sign-in'

type GoogleSignInButtonProps = {
  redirect?: string
}

export const GoogleSignInButton = ({ redirect }: GoogleSignInButtonProps) => {
  const { t } = useTranslation()

  const handleClick = () => {
    window.location.assign(
      buildGoogleStartUrl({
        apiUrl: CONFIG.API_URL,
        deviceId: getDeviceId(),
        redirect,
      }),
    )
  }

  return (
    <Button
      type="button"
      variant="secondary"
      size="lg"
      className="w-full md:min-h-11"
      onClick={handleClick}
    >
      {t('auth.google.continue')}
    </Button>
  )
}
