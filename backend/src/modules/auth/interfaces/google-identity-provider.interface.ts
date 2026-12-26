export type GoogleIdentity = {
  sub: string;
  email: string;
  emailVerified: boolean;
  givenName?: string;
  familyName?: string;
};

export abstract class GoogleIdentityProvider {
  abstract isConfigured(): boolean;
  abstract buildAuthorizationUrl(params: {
    state: string;
    nonce: string;
    codeChallenge: string;
  }): string;
  abstract fetchIdentity(params: {
    code: string;
    codeVerifier: string;
    nonce: string;
  }): Promise<GoogleIdentity>;
}
