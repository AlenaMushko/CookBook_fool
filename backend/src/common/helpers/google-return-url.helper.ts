export type GoogleReturnCode =
  | 'success'
  | 'password_removed'
  | 'cancelled'
  | 'failed'
  | 'email_unverified'
  | 'identity_mismatch'
  | 'confirm_link'
  | 'rate_limited';

/** The login page of the app, with the result of a Google sign-in. */
export function buildGoogleReturnUrl(
  frontendUrl: string,
  code: GoogleReturnCode,
  redirect?: string,
): string {
  const search = new URLSearchParams({ google: code });
  if (redirect) search.set('redirect', redirect);

  return `${frontendUrl.replace(/\/$/, '')}/login?${search.toString()}`;
}
