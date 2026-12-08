export interface StoredSession {
  issuer: string;
  clientId: string;
  accessToken: string;
  accessTokenExpirationDate: string;
  idToken: string;
  refreshToken: string | null;
  scopes: string[];
  tokenType: string;
}

export interface OidcClaims {
  aud?: string | string[];
  exp?: number;
  iss?: string;
  name?: string;
  preferred_username?: string;
  sub?: string;
}
