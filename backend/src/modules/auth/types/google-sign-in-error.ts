export type GoogleSignInFailure =
  | 'cancelled'
  | 'failed'
  | 'email_unverified'
  | 'identity_mismatch'
  | 'confirm_link';

export class GoogleSignInError extends Error {
  constructor(readonly reason: GoogleSignInFailure) {
    super(`Google sign-in: ${reason}`);
    this.name = 'GoogleSignInError';
  }
}
