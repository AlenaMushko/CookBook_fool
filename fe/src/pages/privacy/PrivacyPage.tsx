import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Routes } from '@constants/routes'

const CONTACT_EMAIL = 'myshko.alona@gmail.com'

const SECTIONS = [
  'collect',
  'use',
  'google',
  'storage',
  'sharing',
  'retention',
  'rights',
] as const

export const PrivacyPage = () => {
  const { t } = useTranslation()

  return (
    <article className="mx-auto w-full max-w-[720px] py-4 md:py-8">
      <Link
        to={Routes.HOME}
        className="inline-flex w-fit items-center gap-1 text-[14px] text-foreground"
      >
        <ChevronLeft className="size-4" strokeWidth={1.5} />
        {t('privacy.back')}
      </Link>

      <h1 className="mt-6 font-heading text-h2 text-foreground md:text-h1">
        {t('privacy.title')}
      </h1>
      <p className="mt-2 text-[14px] text-subtle">{t('privacy.updated')}</p>
      <p className="mt-6 text-body-large text-muted-foreground">
        {t('privacy.intro')}
      </p>

      {SECTIONS.map((section) => {
        const items = t(`privacy.sections.${section}.items`, {
          returnObjects: true,
        })

        return (
          <section key={section} className="mt-8">
            <h2 className="font-heading text-[22px] leading-8 font-semibold text-foreground">
              {t(`privacy.sections.${section}.title`)}
            </h2>
            {Array.isArray(items) ? (
              <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-6 text-foreground">
                {(items as string[]).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        )
      })}

      <section className="mt-8">
        <h2 className="font-heading text-[22px] leading-8 font-semibold text-foreground">
          {t('privacy.contactTitle')}
        </h2>
        <p className="mt-3 text-[15px] leading-6 text-foreground">
          {t('privacy.contact')}{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">
            {CONTACT_EMAIL}
          </a>
        </p>
      </section>
    </article>
  )
}
