// Copy to appConfig.ts (gitignored) and fill in the public values of your OneLogin native app.
export const appConfig = {
  label: "OneLogin",
  issuer: "https://<tenant>.onelogin.com/oidc/2",
  clientId: "<native-app-client-id>",
  redirectUrl: "com.example.finalpoc.onelogin:/oauth/callback",
  postLogoutRedirectUrl: "com.example.finalpoc.onelogin:/logout/callback",
  passwordlessAcrValues: "", // Set only a value documented for the approved tenant policy.
  scopes: "openid profile email poc:mfa",
  // OneLogin rejects custom API scopes unless the authorize request names the API Resource Identifier.
  apiResource: "<api-resource-identifier>",
  backendUrl: "https://localhost:3102", // iOS Simulator shares the Mac network; a real device needs an HTTPS origin it can reach.
} as const;
