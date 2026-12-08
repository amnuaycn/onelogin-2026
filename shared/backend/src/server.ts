import {readRuntime} from './runtime.js';
import {HostedOidcProvider} from './oidc.js';
import {RestMfaProvider} from './mfa-provider.js';
import {MfaService} from './mfa-service.js';
import {MobileAuth} from './mobile-auth.js';
import {HostedSamlProvider} from './saml.js';
import {createApp} from './app.js';
import {AuditLog} from './audit.js';
import {ManagementToken} from './management-token.js';

const runtime = readRuntime();
const auditLog = new AuditLog();
const audit = (event: {event: string; status: string}) => { auditLog.record(event); console.info(JSON.stringify(event)); };
const server = createApp(runtime, {
  audit, auditLog, oidc: new HostedOidcProvider(runtime.oidc), mobile: new MobileAuth(runtime), saml: new HostedSamlProvider(runtime),
  mfa: new MfaService(new RestMfaProvider(runtime, fetch, audit, new ManagementToken({origin: runtime.managementOrigin, clientId: runtime.managementClientId, clientSecret: runtime.managementClientSecret, staticToken: runtime.managementToken}, fetch, Date.now, audit)), runtime.otpDigits, Date.now, audit, runtime.pushLimit),
});
server.listen(runtime.oidc.port, '127.0.0.1', () => console.info(`${runtime.provider} shared backend listening on loopback:${runtime.oidc.port}`));
