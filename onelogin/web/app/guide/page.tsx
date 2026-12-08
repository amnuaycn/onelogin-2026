import type {Metadata} from "next";
import Link from "next/link";
import {snippet, wholeFile, type Snippet} from "./source";
import {Sequence} from "./Sequence";

export const metadata: Metadata = {title: "คู่มือนักพัฒนา | OneLogin Final POC"};

const B = "shared/backend/src";
const M = "onelogin/mobile/src";
const W = "onelogin/web/app";

function Code({s, title}: {s: Snippet; title?: string}) {
  return <figure className="code">
    <figcaption><span>{title || "โค้ดจริง"}</span><code>{s.file}:{s.line}</code></figcaption>
    <pre><code>{s.code}</code></pre>
  </figure>;
}

function Example({title, children}: {title: string; children: string}) {
  return <figure className="code example">
    <figcaption><span>ตัวอย่าง · {title}</span></figcaption>
    <pre><code>{children.trim()}</code></pre>
  </figure>;
}

function Steps({items}: {items: string[]}) {
  return <ol className="steps">{items.map(i => <li key={i}>{i}</li>)}</ol>;
}

type Tunable = [name: string, current: string, range: string, where: string, note: string];
// Numeric values that control timing and limits. Keep in sync with the code when a value changes.
const envTunables: Tunable[] = [
  ["SESSION_TTL_SECONDS", "1800 (ค่าเริ่มต้นในโค้ด 3600)", "60–86400 วินาที", ".env.local", "อายุสูงสุดของ Web session (ไม่เกินอายุ token จาก IdP)"],
  ["MFA_OTP_DIGITS", "6", "6–10 หลัก", ".env.local", "ความยาวรหัส TOTP ที่ยอมรับ ต้องตรงกับ factor ใน OneLogin"],
  ["MFA_PUSH_LIMIT", "10 (ค่าเริ่มต้น 3)", "1–20 ครั้ง (ปิดไม่ได้)", ".env.local", "จำนวน Push สูงสุดต่อผู้ใช้ต่อช่วงเวลา (กัน push fatigue)"],
  ["MFA_PUSH_WINDOW_SECONDS", "300", "60–3600 วินาที", ".env.local", "ช่วงเวลาที่ใช้นับ MFA_PUSH_LIMIT"],
  ["PORT", "4102", "1–65535", ".env.local", "port ของ Backend (loopback) ถ้าเปลี่ยนต้องแก้ BACKEND_ORIGIN ของ Web และ poc.sh"],
  ["APP_ORIGIN (port)", "https://localhost:3102", "ต้องตรงกับ Redirect URI ใน OneLogin", ".env.local", "ถ้าเปลี่ยน port/โปรโตคอล ต้องลงทะเบียน callback ใหม่ที่ OneLogin"],
];
const codeTunables: Tunable[] = [
  ["อายุคำขอ login (state/nonce/verifier)", "600 วินาที", "—", "shared/backend/src/app.ts (/auth/login)", "ต้อง login ให้จบภายในเวลานี้"],
  ["อายุ state ของ logout", "120 วินาที", "—", "shared/backend/src/app.ts (/auth/logout)", "IdP ต้อง redirect กลับภายในเวลานี้"],
  ["อายุ RelayState / AuthnRequest ของ SAML", "300 วินาที", "—", "shared/backend/src/app.ts, saml.ts", "requestIdExpirationPeriodMs"],
  ["อายุ SAML session", "≤ 300 วินาที", "≤ SESSION_TTL_SECONDS", "shared/backend/src/app.ts (/saml/acs)", "SAML ไม่มี token expiry จึงจำกัดสั้น"],
  ["SAML clock skew / อายุ assertion", "5 วินาที / 300 วินาที", "—", "shared/backend/src/saml.ts", "acceptedClockSkewMs, maxAssertionAgeMs"],
  ["อายุ protected action (prepare)", "180 วินาที", "—", "shared/backend/src/mfa-service.ts (prepare)", "ต้องเริ่ม MFA และ commit ภายในเวลานี้"],
  ["อายุ MFA transaction", "120 วินาที (ไม่เกินอายุ action)", "—", "shared/backend/src/mfa-service.ts (start)", "เกินแล้วเป็น EXPIRED"],
  ["อายุ Push ที่ OneLogin (expires_in)", "120 วินาที", "OneLogin: สูงสุด 900", "shared/backend/src/mfa-provider.ts (start)", "ควรเท่ากับอายุ transaction"],
  ["ระยะ poll ผล Push", "2500 ms", "AGENTS.md: 2–3 วินาที", "mfa-service.ts (nextPollAt, nextPollAfterMs)", "Web poll ตาม nextPollAfterMs; ถ้า error รอ 5000 ms"],
  ["จำนวนครั้งตรวจ OTP ต่อ transaction", "5 ครั้ง", "—", "shared/backend/src/mfa-service.ts (verify)", "เกินแล้ว MFA_TOO_MANY_ATTEMPTS"],
  ["timeout เรียก OneLogin API / token", "10 วินาที", "—", "mfa-provider.ts, management-token.ts", "เกินแล้ว MFA_SERVICE_UNAVAILABLE (log: timeout)"],
  ["ต่ออายุ management token ก่อนหมด", "5 นาที", "—", "shared/backend/src/management-token.ts (RENEW_BEFORE_MS)", "ถ้า OneLogin ไม่ส่ง expires_in ใช้ 3600 วินาที"],
  ["เพดาน Retry-After ที่ส่งให้ UI", "3600 วินาที", "—", "shared/backend/src/mfa-provider.ts", "ค่าจริงมาจาก OneLogin"],
  ["timeout ดึง JWKS (Mobile API)", "5000 ms", "—", "shared/backend/src/mobile-auth.ts", ""],
  ["ขนาด request body สูงสุด", "16 KB (SAML 1 MB)", "—", "shared/backend/src/app.ts (body)", "เกินแล้ว REQUEST_TOO_LARGE"],
  ["ความจุ store ใน memory", "1000 รายการ", "—", "store.ts, mfa-service.ts", "เกินแล้ว MFA_CAPACITY_EXCEEDED / CAPACITY_EXCEEDED"],
  ["Audit log ที่เก็บใน memory", "50 รายการ", "—", "shared/backend/src/audit.ts", "แสดงในหน้า /status"],
  ["Web: timeout ของ API call", "15000 ms", "—", "shared/web/Dashboard.tsx (api)", ""],
  ["Web: JSON viewer ต่อการ์ด", "8 รายการล่าสุด", "—", "shared/web/Dashboard.tsx", ""],
  ["Web: รีเฟรชหน้า /status", "5000 ms", "—", "shared/web/StatusPage.tsx", ""],
  ["Mobile: ตรวจ token หมดอายุ", "ทุก 5000 ms", "—", "shared/mobile/App.tsx", "หมดแล้วล้าง Keychain และกลับหน้า login"],
];
const idpTunables: Tunable[] = [
  ["Access Token (API Access Management)", "10 นาที", "ตาม OneLogin", "OneLogin → Developers → API Access Management", "อายุ session บน Mobile"],
  ["Refresh Token (API Access Management)", "30 นาที", "ตาม OneLogin", "OneLogin → Developers → API Access Management", "Mobile ยังไม่ใช้ refresh token"],
  ["Management token (API Credential)", "36000 วินาที", "OneLogin กำหนด", "OneLogin (client credentials)", "Backend ต่ออายุเอง"],
  ["OTP verify rate limit", "Retry-After ~612 วินาที (ที่พบ)", "OneLogin กำหนด", "OneLogin", "ปรับไม่ได้จากฝั่งเรา"],
];
function TunableTable({rows}: {rows: Tunable[]}) {
  return <div className="table-wrap"><table><thead><tr><th>ค่า</th><th>ค่าปัจจุบัน</th><th>ช่วงที่อนุญาต</th><th>ปรับที่</th><th>ผล / หมายเหตุ</th></tr></thead><tbody>
    {rows.map(([name, current, range, where, note]) => <tr key={name}><td><code>{name}</code></td><td>{current}</td><td>{range}</td><td><code>{where}</code></td><td>{note}</td></tr>)}
  </tbody></table></div>;
}

const sections = [
  ["overview", "ภาพรวมสถาปัตยกรรม"],
  ["config", "1. การตั้งค่า"],
  ["tunables", "1.1 ค่าตัวเลขที่ปรับได้"],
  ["web-login", "2. Web: OIDC Login"],
  ["callback", "3. Callback และตรวจ ID token"],
  ["session", "4. Session, CSRF และ Logout"],
  ["mobile", "5. Mobile: OIDC + PKCE"],
  ["mobile-api", "6. Backend ตรวจ access token ของ Mobile"],
  ["binding", "7. ผูกผู้ใช้กับ OneLogin user ID"],
  ["devices", "8. อุปกรณ์และ Primary"],
  ["push", "9. Protected action + Push"],
  ["totp", "10. TOTP"],
  ["commit", "11. Commit รายการ"],
  ["saml", "12. SAML"],
  ["errors", "13. Error code และการวินิจฉัย"],
  ["ops", "14. รันและตรวจสอบ"],
] as const;

export default function Guide() {
  return <div className="workspace">
    <aside>
      <Link className="brand" href="/">IDENTITY<span>PROOF OF CONCEPT</span></Link>
      <p className="side-label">คู่มือนักพัฒนา</p>
      {sections.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
      <div className="side-note"><Link href="/">← กลับหน้าสาธิต</Link><br/><small>โค้ดทุกบล็อกดึงจาก repo ตอน build</small></div>
    </aside>
    <main className="guide">
      <header><span>Identity Lab <b>/ OneLogin / คู่มือนักพัฒนา</b></span><span className="tag">DEVELOPER GUIDE</span></header>

      <section id="overview" className="section">
        <p className="eyebrow">OVERVIEW</p><h1>คู่มือนักพัฒนา OneLogin POC</h1>
        <p className="muted">อธิบายทีละส่วนว่าโค้ดทำอะไร พร้อมโค้ดจริงและตัวอย่าง request/response เพื่อให้ทีมนำไปพัฒนาต่อ ค่าในตัวอย่างเป็น placeholder ห้ามใส่ secret, token หรือ OTP จริงลงเอกสาร</p>
        <Example title="ลำดับการทำงาน">{`
Browser ──► Next.js (https://localhost:3102)  ── rewrite /auth /api /saml ──► Shared Backend (127.0.0.1:4102)
                                                                                 │  Client Secret, session, MFA transaction
React Native ── system browser ──► OneLogin Hosted Login (OIDC + PKCE)            │
React Native ── Bearer access token (aud = API Resource) ─────────────────────────┤
                                                                                 ▼
                                                     OneLogin OIDC (/oidc/2) · Management/MFA API (/api/2)`}</Example>
        <ul className="rules">
          <li><b>Backend เป็นผู้ตัดสินผล MFA</b> และ commit protected action เท่านั้น — ห้ามเชื่อ status ที่ client ส่งมา</li>
          <li><b>Mobile ไม่มี secret</b> และไม่เรียก OneLogin Management/MFA API โดยตรง</li>
          <li><b>Number Matching ของ OneLogin</b> ใช้ Hosted Login เพราะ API ไม่มี challenge ที่มีเอกสารรองรับ — ไม่สร้างเลขเอง</li>
          <li>Log บันทึกเฉพาะ machine code/โครงสร้าง ไม่บันทึก token, OTP, email หรือ ID</li>
        </ul>
      </section>

      <section id="config" className="section">
        <p className="eyebrow">STEP 1</p><h2>การตั้งค่า</h2>
        <p className="muted">Backend อ่านค่าจาก <code>poc/onelogin/backend/.env.local</code> (gitignored, permission 600) ส่วน Mobile มีเฉพาะค่า public ใน <code>appConfig.ts</code></p>
        <Steps items={[
          "OneLogin: สร้าง Web OIDC app (Basic + Client Secret), Native OIDC app (None/PKCE), API Access Management (scope poc:mfa) และ SAML Custom Connector",
          "คัดลอก .env.example เป็น .env.local แล้วใส่ issuer, client ID และ SAML metadata — Client Secret ให้ผู้มีสิทธิ์ใส่เอง",
          "ขอ management token ด้วย ./fetch-management-token.sh และผูกผู้ทดสอบด้วย ./bind-user.sh",
          "เปิด MFA_API_ENABLED=true หลังทำ tenant spike แล้วรัน ../poc.sh restart backend",
        ]}/>
        <Code s={wholeFile("onelogin/backend/.env.example")} title=".env.example (placeholder)"/>
        <Code s={wholeFile(`${M}/config/appConfig.ts`)} title="Mobile public config"/>
      </section>

      <section id="tunables" className="section">
        <p className="eyebrow">STEP 1.1</p><h2>ค่าตัวเลขที่ปรับได้</h2>
        <p className="muted"><b>ปรับผ่าน .env.local</b> แก้แล้วรัน <code>./poc.sh restart backend</code> ไม่ต้องแก้โค้ด ค่านอกช่วงที่อนุญาต Backend จะไม่ start (fail closed)</p>
        <TunableTable rows={envTunables}/>
        <p className="muted"><b>กำหนดในโค้ด</b> ต้องแก้ไฟล์ แล้วรัน <code>npm --prefix poc/shared/backend run validate</code> (และคัดลอก template web/mobile ไปที่ poc/onelogin) เพราะมี test ครอบค่าบางตัว</p>
        <TunableTable rows={codeTunables}/>
        <p className="muted"><b>ตั้งที่ OneLogin</b> ผู้ดูแล tenant เป็นผู้เปลี่ยน</p>
        <TunableTable rows={idpTunables}/>
      </section>

      <section id="web-login" className="section">
        <p className="eyebrow">STEP 2 · WEB-04</p><h2>Web: OIDC Login (Authorization Code + PKCE + Client Secret)</h2>
        <Sequence title="Web OIDC: Authorization Code + PKCE + Client Secret" actors={["Browser", "Next.js (:3102)", "Backend (:4102)", "OneLogin"]} steps={[
          [0, 1, "GET /auth/login"], [1, 2, "rewrite /auth/*"], [2, 2, "สุ่ม state, nonce, verifier"],
          [2, 0, "303 → /oidc/2/auth + S256", "reply"], [0, 3, "authorize?code_challenge=…"], [3, 3, "Password + MFA"],
          [3, 0, "302 /auth/callback?code&state", "reply"], [0, 2, "GET /auth/callback (ผ่าน Next.js)"],
          [2, 3, "POST /token (Basic + verifier)"], [3, 2, "id_token + access_token", "reply"], [2, 2, "ตรวจ sig, iss, aud, nonce"],
          [2, 0, "Set-Cookie session → /?login=success", "reply"],
        ]}/>
        <p className="muted">ผู้ใช้กด “เข้าสู่ระบบ OIDC” → Backend สร้าง state, nonce, code_verifier แบบสุ่ม ผูกกับ cookie <code>login</code> (HttpOnly, 10 นาที) แล้ว redirect ไป OneLogin <code>?fresh=1</code> บังคับ <code>prompt=login</code> + <code>max_age=0</code> เพื่อให้ยืนยันตัวตนใหม่</p>
        <Code s={snippet(`${B}/app.ts`, "if (url.pathname === '/auth/login' && method === 'GET') {")} title="Route /auth/login"/>
        <Code s={snippet(`${B}/oidc.ts`, "async begin(attempt: LoginAttempt)")} title="สร้าง authorization URL"/>
        <Example title="redirect ที่ได้">{`
HTTP/1.1 303 See Other
Location: https://<tenant>.onelogin.com/oidc/2/auth
  ?client_id=<web-client-id>&response_type=code&scope=openid+profile+email
  &redirect_uri=https%3A%2F%2Flocalhost%3A3102%2Fauth%2Fcallback
  &code_challenge=<S256>&code_challenge_method=S256&state=<random>&nonce=<random>
Set-Cookie: final_onelogin_login=<opaque>; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure`}</Example>
      
        <h3 className="sub">PKCE กับ Client Secret ต่างกันอย่างไร</h3>
        <p className="muted">ทั้งสองแบบใช้ <b>Authorization Code Flow</b> เหมือนกัน (ผู้ใช้ login ที่ OneLogin แล้วได้ <code>code</code> กลับมาแลก token) ต่างกันที่ <b>ตอนแลก code เป็น token ใช้อะไรพิสูจน์ตัวตน</b>: Client Secret พิสูจน์ว่า <i>แอปไหน</i> เป็นผู้แลก ส่วน PKCE พิสูจน์ว่า <i>ผู้แลกคือผู้ที่เริ่ม login รอบนั้นจริง</i> Web ของ POC ใช้ทั้งสองอย่าง (defense in depth) ส่วน Mobile ใช้ PKCE อย่างเดียวเพราะเก็บ secret ในแอปไม่ได้</p>
        <div className="table-wrap"><table><thead><tr><th>หัวข้อ</th><th>Client Secret (Confidential client)</th><th>PKCE (Public client)</th></tr></thead><tbody>
          <tr><td>ใช้ที่</td><td>Web — Backend (:4102) เป็นผู้แลก code</td><td>Mobile (React Native) — แอปแลก code เอง · Web ใช้เสริมด้วย</td></tr>
          <tr><td>ความลับ</td><td><code>client_secret</code> คงที่ ตั้งใน OneLogin เก็บใน <code>.env.local</code> ฝั่ง server เท่านั้น</td><td><code>code_verifier</code> สุ่มใหม่ทุกครั้ง (43 ตัว) ใช้ครั้งเดียวแล้วทิ้ง</td></tr>
          <tr><td>ส่งตอน authorize</td><td><code>client_id</code> (ไม่ส่ง secret)</td><td><code>code_challenge = BASE64URL(SHA256(code_verifier))</code> + <code>code_challenge_method=S256</code></td></tr>
          <tr><td>ส่งตอนแลก token</td><td>Header <code>Authorization: Basic base64(client_id:client_secret)</code></td><td><code>code_verifier</code> ตัวจริงใน body · ไม่มี secret</td></tr>
          <tr><td>OneLogin ตรวจ</td><td>secret ตรงกับ client หรือไม่ (ผิด → <code>invalid_client</code>)</td><td>SHA256(verifier) ตรงกับ challenge ที่ได้ตอน authorize หรือไม่ (ผิด → <code>invalid_grant</code>)</td></tr>
          <tr><td>ป้องกัน</td><td>คนที่ได้ code ไปแต่ไม่มี secret แลก token ไม่ได้ · ยืนยันว่าเป็นแอปที่ลงทะเบียนไว้</td><td>code ที่ถูกดักกลางทาง (เช่นแอปอื่นที่ลงทะเบียน URL scheme เดียวกัน) ใช้ไม่ได้ เพราะไม่มี verifier</td></tr>
          <tr><td>ข้อจำกัด</td><td>ต้องมี server เก็บ secret · ถ้า secret รั่ว ต้อง regenerate</td><td>ไม่ได้ยืนยันว่าเป็นแอปไหน (ใครก็ใช้ client_id ได้) จึงต้องพึ่ง redirect URI ที่ลงทะเบียนไว้</td></tr>
          <tr><td>OneLogin app</td><td>Application Type: Web · Token Endpoint Auth: <b>Basic</b></td><td>Application Type: Native · Token Endpoint Auth: <b>None (PKCE)</b></td></tr>
          <tr><td>ห้าม</td><td>ส่ง secret ไป browser หรือ Mobile</td><td>ใช้ <code>plain</code> challenge · ฝัง client secret ในแอป</td></tr>
        </tbody></table></div>
        <Sequence title="Web: Client Secret + PKCE (แลก code ที่ Backend)" actors={["Browser", "Backend", "OneLogin"]} steps={[
          [1, 1, "สุ่ม verifier · challenge=SHA256"], [1, 0, "303 authorize?client_id&code_challenge", "reply"], [0, 2, "login + MFA"],
          [2, 0, "302 /auth/callback?code", "reply"], [0, 1, "code"], [1, 2, "POST /token · Basic(id:secret) + verifier"],
          [2, 2, "ตรวจ secret และ SHA256(verifier)"], [2, 1, "id_token + access_token", "reply"], [1, 0, "Set-Cookie session (token อยู่ Backend)", "reply"],
        ]}/>
        <Sequence title="Mobile: PKCE อย่างเดียว (แลก code ในแอป ไม่มี secret)" actors={["React Native", "System Browser", "OneLogin"]} steps={[
          [0, 0, "สุ่ม verifier · challenge=SHA256"], [0, 1, "authorize?client_id&code_challenge"], [1, 2, "login + MFA"],
          [2, 1, "scheme://oauth/callback?code", "reply"], [1, 0, "code", "reply"], [0, 2, "POST /token · client_id + verifier (ไม่มี secret)"],
          [2, 2, "ตรวจ SHA256(verifier) = challenge"], [2, 0, "id_token + access_token", "reply"], [0, 0, "เก็บใน Keychain / Keystore"],
        ]}/>
        <Example title="Token request: Web (Client Secret + PKCE)">{`
POST /oidc/2/token
Authorization: Basic base64(<web-client-id>:<client-secret>)
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code&code=<code>&redirect_uri=https://localhost:3102/auth/callback&code_verifier=<43 ตัว>`}</Example>
        <Example title="Token request: Mobile (PKCE อย่างเดียว)">{`
POST /oidc/2/token
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code&code=<code>&redirect_uri=com.example.finalpoc.onelogin:/oauth/callback
&client_id=<native-client-id>&code_verifier=<43 ตัว>`}</Example>
        <Example title="ผลที่ทดสอบกับ tenant จริง (code ปลอม)">{`
Web client  ไม่ส่ง secret        → 401 {"error":"invalid_client"}   ← บังคับ Client Secret
Web client  ส่ง secret ถูก       → 400 {"error":"invalid_grant"}    ← secret ผ่าน, code ปลอมไม่ผ่าน
Native client ไม่มี secret       → 400 {"error":"invalid_grant"}    ← public client ไม่ต้องใช้ secret`}</Example>
      </section>

      <section id="callback" className="section">
        <p className="eyebrow">STEP 3</p><h2>Callback และตรวจ ID token</h2>
        <p className="muted">ตรวจว่า state ตรงกับ cookie (ใช้ได้ครั้งเดียว), OneLogin ไม่ได้ส่ง <code>error</code> แล้วแลก code ด้วย Client Secret Basic + code_verifier และตรวจ ID token (ลายเซ็นจาก JWKS, iss, aud, nonce, exp) ด้วย openid-client — ไม่ผ่านข้อใดจะไม่สร้าง session</p>
        <Code s={snippet(`${B}/app.ts`, "if (url.pathname === '/auth/callback' && method === 'GET') {")} title="Route /auth/callback"/>
        <Code s={snippet(`${B}/oidc.ts`, "async complete(url: URL, attempt: LoginAttempt)")} title="แลก code และตรวจ token"/>
        <Example title="ผลลัพธ์">{`
สำเร็จ        → 303 /?login=success  + Set-Cookie: final_onelogin_session=<opaque>; HttpOnly; Secure
state ผิด/ซ้ำ  → 303 /?error=OIDC_INVALID_CALLBACK
user ไม่ได้ assign app → 303 /?error=OIDC_ACCESS_DENIED   (log: {"event":"oidc_callback_failed","status":"OIDC_ACCESS_DENIED:access_denied"})
token ไม่ผ่าน   → 303 /?error=OIDC_AUTHENTICATION_FAILED`}</Example>
      </section>

      <section id="session" className="section">
        <p className="eyebrow">STEP 4</p><h2>Session, CSRF และ Logout</h2>
        <Sequence title="Web API call และ Logout" actors={["Browser", "Backend", "OneLogin"]} steps={[
          [0, 1, "GET /api/session (cookie)"], [1, 0, "{authenticated, csrfToken, tokens(masked)}", "reply"],
          [0, 1, "POST /api/* + Origin + X-CSRF-Token"], [1, 1, "ตรวจ Origin + CSRF"], [1, 0, "200 JSON", "reply"],
          [0, 1, "POST /auth/logout"], [1, 1, "ลบ session"], [1, 0, "{redirectUrl: end_session}", "reply"],
          [0, 2, "/oidc/2/logout?state"], [2, 0, "302 /auth/logged-out?state", "reply"], [0, 1, "ตรวจ state → /?logout=success"],
        ]}/>
        <p className="muted">Session เก็บฝั่ง Backend (cookie เป็นแค่ opaque ID) อายุไม่เกิน token และ SESSION_TTL_SECONDS ทุก POST จาก Web ต้องมี Origin ตรงและ <code>X-CSRF-Token</code> ตรงกับ session ส่วน Mobile ใช้ Bearer token แทน cookie</p>
        <Code s={snippet(`${B}/app.ts`, "function newSession(")} title="สร้าง session"/>
        <Code s={snippet(`${B}/app.ts`, "if (url.pathname.startsWith('/api/') || url.pathname === '/auth/logout') {", "const user = await binding(principal);")} title="ตรวจสิทธิ์ API + Logout"/>
        <Example title="GET /api/session">{`
{"authenticated":true,"protocol":"OIDC","profile":{"displayName":"<ชื่อ>"},
 "customAttributes":{},"expiresAt":"2026-11-02T09:12:00.000Z","mapped":true,"csrfToken":"<opaque>"}`}</Example>
        <Example title="POST /auth/logout (ต้องมี Origin + X-CSRF-Token)">{`
→ {"redirectUrl":"https://<tenant>.onelogin.com/oidc/2/logout?id_token_hint=...&post_logout_redirect_uri=https%3A%2F%2Flocalhost%3A3102%2Fauth%2Flogged-out&state=<random>"}
OneLogin → /auth/logged-out?state=<random> → 303 /?logout=success`}</Example>
      </section>

      <section id="mobile" className="section">
        <p className="eyebrow">STEP 5 · MOB-01 / MOB-03</p><h2>Mobile: OIDC + PKCE ผ่าน System Browser</h2>
        <Sequence title="Mobile: OIDC + PKCE ผ่าน System Browser" actors={["React Native", "System Browser", "OneLogin", "Keychain"]} steps={[
          [0, 0, "สร้าง verifier + nonce (AppAuth)"], [0, 1, "เปิด ASWebAuthenticationSession"], [1, 2, "authorize + resource + S256"],
          [2, 2, "Login ตาม policy (MFA)"], [2, 1, "redirect scheme://oauth/callback", "reply"], [1, 0, "code", "reply"],
          [0, 2, "POST /token (verifier, ไม่มี secret)"], [2, 0, "id_token + access_token", "reply"], [0, 3, "เก็บ token"], [0, 0, "แสดง token แบบปิดบัง"],
        ]}/>
        <p className="muted">react-native-app-auth เปิด ASWebAuthenticationSession / Chrome Custom Tabs (ไม่ใช่ WebView) ใช้ PKCE + nonce และส่ง <code>resource</code> = API Resource Identifier — OneLogin จะปฏิเสธ scope <code>poc:mfa</code> ด้วย <code>invalid_scope</code> ถ้าไม่ส่ง token เก็บใน Keychain/Keystore เท่านั้น</p>
        <Code s={snippet(`${M}/config/oidc.ts`, "export const oidcConfig: AuthConfiguration = {")} title="AppAuth config"/>
        <Code s={snippet(`${M}/auth/oidcAuth.ts`, "export async function signInWithOidc")} title="Sign in"/>
        <Code s={snippet(`${M}/storage/sessionStorage.ts`, "export async function saveSession")} title="เก็บ token ใน Keychain/Keystore"/>
        <Code s={snippet(`${M}/api/backend.ts`, "export function createBackendClient")} title="เรียก Backend ด้วย Bearer (HTTPS เท่านั้น)"/>
      </section>

      <section id="mobile-api" className="section">
        <p className="eyebrow">STEP 6</p><h2>Backend ตรวจ access token ของ Mobile</h2>
        <Sequence title="Mobile เรียก Shared Backend ด้วย access token" actors={["React Native", "Backend", "OneLogin JWKS"]} steps={[
          [0, 1, "GET /api/devices · Bearer <access token>"], [1, 2, "ดึง JWKS (cache)"], [2, 1, "public keys", "reply"],
          [1, 1, "ตรวจ sig, iss, aud, exp, scope"], [1, 1, "sub → USER_BINDINGS_JSON"], [1, 0, "200 {devices}", "reply"],
        ]}/>
        <p className="muted">ตรวจลายเซ็นจาก JWKS ของ OneLogin, iss, aud (ต้องเป็น API Resource ไม่ใช่ client ID), exp และ scope <code>poc:mfa</code> — ห้ามส่ง ID token มาเรียก API</p>
        <Code s={snippet(`${B}/mobile-auth.ts`, "async verify(header: string)")} title="MobileAuth.verify"/>
        <Example title="claim ที่ต้องมีใน access token">{`
{"iss":"https://<tenant>.onelogin.com/oidc/2","aud":"https://final-poc-api.<tenant>/onelogin",
 "sub":"<OneLogin user ID>","scope":"openid profile email poc:mfa","exp":1793600000,"iat":1793599400}`}</Example>
      </section>

      <section id="binding" className="section">
        <p className="eyebrow">STEP 7</p><h2>ผูกผู้ใช้กับ OneLogin user ID</h2>
        <p className="muted">Backend ไม่ใช้ user ID ที่ client ส่งมาเลือกบัญชีสำหรับ privileged API แต่ใช้ subject จาก token/assertion ที่ตรวจแล้ว มี 2 โหมดตาม <code>USER_BINDING_MODE</code>: <b>allowlist</b> (ค่าเริ่มต้น) ใช้เฉพาะ <code>USER_BINDINGS_JSON</code> ที่เพิ่มด้วย <code>./bind-user.sh</code> · <b>provider-subject</b> ผูกอัตโนมัติทุก user ที่ OneLogin ยอมให้ login เข้า app (การ assign app ที่ OneLogin คือการอนุมัติ): OIDC ใช้ <code>sub</code> ที่เป็นตัวเลข = OneLogin user ID (ยืนยันกับ tenant แล้ว), SAML ค้น user จาก NameID (email) ผ่าน Management API ต้องเจอคนเดียวเท่านั้น (cache 10 นาที) รายการใน <code>USER_BINDINGS_JSON</code> มีลำดับก่อนเสมอ</p>
        <Code s={snippet(`${B}/app.ts`, "const binding = async (p: Principal) => {")} title="แปลง principal → user ID"/>
        <Example title="USER_BINDINGS_JSON">{`USER_BINDINGS_JSON={"OIDC:123456789":"123456789","SAML:tester@example.com":"123456789"}`}</Example>
      </section>

      <section id="devices" className="section">
        <p className="eyebrow">STEP 8 · API-01</p><h2>อุปกรณ์และ Primary</h2>
        <Sequence title="อ่านอุปกรณ์และ Primary" actors={["Browser", "Backend", "OneLogin API"]} steps={[
          [0, 1, "GET /api/devices"], [1, 1, "session → user ID (binding)"], [1, 2, "GET /api/2/mfa/users/{id}/devices"],
          [2, 1, "[{device_id, user_display_name, auth_factor_name, default}]", "reply"], [1, 1, "default:true = Primary"], [1, 0, "{devices:[…primary]}", "reply"],
        ]}/>
        <p className="muted">อ่านจาก OneLogin ทุกครั้ง (ไม่ cache) Primary = <code>default: true</code> ที่ตั้งใน OneLogin จำแนกชนิดด้วย <code>auth_factor_name</code> (<code>OneLogin</code> = Protect) เพราะ <code>type_display_name</code> เป็นชื่อที่ admin แก้ได้ และใช้ <code>user_display_name</code> เป็นชื่อเครื่อง</p>
        <Code s={snippet(`${B}/mfa-provider.ts`, "async devices(userId: string)")} title="RestMfaProvider.devices"/>
        <Example title="OneLogin GET /api/2/mfa/users/{id}/devices → Backend GET /api/devices">{`
OneLogin: [{"device_id":"<id>","user_display_name":"เครื่อง11","type_display_name":"Default Protect","auth_factor_name":"OneLogin","default":true}, ...]
Backend : {"devices":[{"id":"<id>","label":"เครื่อง11","methods":["PUSH","TOTP"],"primary":true,"primarySource":"PROVIDER"}, ...]}`}</Example>
      </section>

      <section id="push" className="section">
        <p className="eyebrow">STEP 9 · API-02</p><h2>Protected action + Push ไปเครื่อง Primary</h2>
        <Sequence title="Protected action + Push ไปเครื่อง Primary" actors={["Browser", "Backend", "OneLogin API", "OneLogin Protect"]} steps={[
          [0, 1, "POST /api/actions/demo/prepare"], [1, 0, "{actionId}", "reply"], [0, 1, "POST /api/mfa/transactions {PUSH}"],
          [1, 1, "เลือก Primary + push limit"], [1, 2, "POST /verifications {device_id}"], [2, 3, "Push notification"], [2, 1, "{id}", "reply"],
          [1, 0, "{transactionId, WAITING_FOR_MFA}", "reply"], [3, 3, "ผู้ใช้กด Accept"],
          [0, 1, "GET /api/mfa/transactions/{id} (ทุก 2.5 วิ)"], [1, 2, "GET /verifications/{id}"], [2, 1, "{status: accepted}", "reply"],
          [1, 0, "{status: APPROVED}", "reply"], [0, 1, "POST /api/actions/{id}/commit"], [1, 0, "{COMMITTED}", "reply"],
        ]}/>
        <Steps items={[
          "POST /api/actions/demo/prepare → ได้ actionId (อายุ 5 นาที ผูกกับผู้ใช้)",
          "POST /api/mfa/transactions {actionId, method:'PUSH'} → Backend เลือก Primary, จำกัด Push ต่อผู้ใช้ (MFA_PUSH_LIMIT) แล้วส่ง Push ครั้งเดียว",
          "GET /api/mfa/transactions/{id} ทุก ~2.5 วินาที → Backend poll OneLogin (ไม่ส่ง Push ซ้ำ)",
          "ได้ APPROVED แล้วจึง commit ได้ — DENIED / EXPIRED / CANCELLED / FAILED commit ไม่ได้",
        ]}/>
        <Code s={snippet(`${B}/mfa-service.ts`, "prepare(user: string)")} title="สร้าง protected action"/>
        <Code s={snippet(`${B}/mfa-service.ts`, "async start(user: string, actionId: string, method: Method)")} title="MfaService.start (เลือก Primary + จำกัด Push)"/>
        <Code s={snippet(`${B}/mfa-provider.ts`, "if (this.runtime.provider === 'onelogin') {")} title="OneLogin: ส่ง Push"/>
        <Code s={snippet(`${B}/mfa-service.ts`, "async poll(user: string, id: string)")} title="MfaService.poll"/>
        <Code s={snippet(`${B}/mfa-provider.ts`, "async poll(userId: string")} title="OneLogin: อ่านผล Push"/>
        <Code s={snippet(`${W}/Dashboard.tsx`, "async function start(method: string)")} title="Web: เริ่มรายการ"/>
        <Code s={snippet(`${W}/Dashboard.tsx`, "if (!transaction || transaction.status !== 'WAITING_FOR_MFA' || transaction.method === 'TOTP') return;", "}, [transaction?.transactionId", 1)} title="Web: poll ผล"/>
        <Example title="request / response">{`
POST /api/actions/demo/prepare                        → 201 {"actionId":"<opaque>","expiresAt":"..."}
POST /api/mfa/transactions {"actionId":"<opaque>","method":"PUSH"}
                                                      → 201 {"transactionId":"<opaque>","method":"PUSH","status":"WAITING_FOR_MFA","expiresAt":"...","nextPollAfterMs":2500}
GET  /api/mfa/transactions/<opaque>                   → 200 {...,"status":"WAITING_FOR_MFA"}   (OneLogin: {"status":"pending"})
GET  /api/mfa/transactions/<opaque>                   → 200 {...,"status":"APPROVED"}          (OneLogin: {"status":"accepted"})`}</Example>
      </section>

      <section id="totp" className="section">
        <p className="eyebrow">STEP 10 · API-03</p><h2>TOTP ของเครื่อง Primary</h2>
        <Sequence title="TOTP ของเครื่อง Primary" actors={["ผู้ใช้", "Browser", "Backend", "OneLogin API"]} steps={[
          [1, 2, "POST /api/mfa/transactions {TOTP}"], [2, 1, "{WAITING_FOR_MFA}", "reply"], [0, 0, "อ่านรหัสจาก Protect (Primary)"],
          [0, 1, "กรอกรหัส 6 หลัก"], [1, 2, "POST /verify {otp}"], [2, 2, "จำกัด 5 ครั้ง · ไม่ log OTP"],
          [2, 3, "POST /verifications/ {device_id, otp}"], [3, 2, "{status: accepted} | 429", "reply"], [2, 1, "{APPROVED} | MFA_INVALID_OTP", "reply"],
        ]}/>
        <p className="muted">OTP ส่งตรงไป Backend ผ่าน HTTPS ใช้กับ transaction ปัจจุบันเท่านั้น ไม่ log ไม่เก็บ จำกัด 5 ครั้งต่อ transaction OneLogin ตอบ <code>{`{status:"accepted"}`}</code> (ต่างจากเอกสาร) — อนุมัติเฉพาะค่านี้หรือ envelope ตามเอกสาร ค่าอื่น fail closed และ OneLogin เองจำกัดการตรวจ OTP (429 + Retry-After)</p>
        <Code s={snippet(`${B}/mfa-service.ts`, "async verify(user: string, id: string, otp: string)")} title="MfaService.verify"/>
        <Code s={snippet(`${B}/mfa-provider.ts`, "async verify(userId: string")} title="OneLogin: ตรวจ OTP"/>
        <Example title="request / response">{`
POST /api/mfa/transactions {"actionId":"<opaque>","method":"TOTP"} → 201 {...,"status":"WAITING_FOR_MFA"}
POST /api/mfa/transactions/<opaque>/verify {"otp":"<6 หลัก>"}
  ถูก     → 200 {...,"status":"APPROVED"}
  ผิด     → 400 {"error":{"code":"MFA_INVALID_OTP"}}
  ถูกจำกัด → 429 {"error":{"code":"MFA_RATE_LIMITED","retryAfterSeconds":612}}`}</Example>
      </section>

      <section id="commit" className="section">
        <p className="eyebrow">STEP 11</p><h2>Commit รายการ (Backend ตัดสิน)</h2>
        <p className="muted">ตรวจว่า transaction เป็นของผู้ใช้และ action เดียวกัน สถานะ APPROVED และยังไม่ commit — เรียกซ้ำได้ผลเดิม (idempotent) จุดนี้คือที่เรียกระบบธุรกิจจริงเมื่อพัฒนาต่อ</p>
        <Code s={snippet(`${B}/mfa-service.ts`, "commit(user: string, actionId: string, transactionId: string)")} title="MfaService.commit"/>
        <Example title="request / response">{`
POST /api/actions/<actionId>/commit {"transactionId":"<opaque>"}
  → 200 {"actionId":"<opaque>","status":"COMMITTED","idempotent":false}
  ซ้ำ → 200 {...,"idempotent":true}
  ยังไม่อนุมัติ → 409 {"error":{"code":"MFA_NOT_APPROVED"}}   ผู้ใช้/action อื่น → 403 MFA_ACTION_MISMATCH`}</Example>
      </section>

      <section id="saml" className="section">
        <p className="eyebrow">STEP 12 · SAML-01/02</p><h2>SAML (SP-initiated)</h2>
        <Sequence title="SAML SP-initiated" actors={["Browser", "Backend", "OneLogin"]} steps={[
          [0, 1, "GET /saml/login"], [1, 1, "AuthnRequest + RelayState"], [1, 0, "303 → SSO (HTTP-Redirect)", "reply"],
          [0, 2, "SAMLRequest"], [2, 2, "Login + MFA"], [2, 0, "HTML auto-POST", "reply"], [0, 1, "POST /saml/acs (SAMLResponse)"],
          [1, 1, "ตรวจ sig, audience, InResponseTo"], [1, 0, "Set-Cookie session → /?login=success", "reply"],
        ]}/>
        <p className="muted">ต้องใช้ HTTPS เพราะ ACS รับ HTTP-POST ข้ามโดเมน (cookie SameSite=None; Secure) ตรวจลายเซ็นทั้ง Response และ Assertion, audience, issuer, InResponseTo และ RelayState ที่ผูกกับ browser ใช้ได้ครั้งเดียว ค่า IdP ดึงจาก Issuer URL (metadata) ของ SAML app</p>
        <Code s={snippet(`${B}/saml.ts`, "private config(): SAML {")} title="ตั้งค่า node-saml"/>
        <Code s={snippet(`${B}/app.ts`, "if (url.pathname === '/saml/acs' && method === 'POST') {")} title="Route /saml/acs"/>
      </section>

      <section id="errors" className="section">
        <p className="eyebrow">STEP 13</p><h2>Error code และการวินิจฉัย</h2>
        <div className="table-wrap"><table><thead><tr><th>Code</th><th>ความหมาย / สิ่งที่ต้องตรวจ</th></tr></thead><tbody>
          {[
            ["SESSION_REQUIRED", "session หมดหรือ backend restart — หน้าเว็บพากลับหน้า landing"],
            ["INVALID_ACCESS_TOKEN", "Mobile token ผิด iss/aud/scope/exp หรือส่ง ID token มาแทน"],
            ["USER_NOT_MAPPED", "ยังไม่ได้ผูก subject ใน USER_BINDINGS_JSON"],
            ["MFA_API_NOT_CONFIGURED", "MFA_API_ENABLED ไม่เป็น true หรือไม่มี management token"],
            ["MFA_PRIMARY_FACTOR_REQUIRED", "ไม่มีเครื่อง default ที่รองรับวิธีนั้น"],
            ["MFA_TOO_MANY_REQUESTS", "เกิน MFA_PUSH_LIMIT ของ backend (กัน push fatigue)"],
            ["MFA_RATE_LIMITED", "OneLogin ตอบ 429 — รอตาม retryAfterSeconds"],
            ["MFA_INVALID_OTP / MFA_TOO_MANY_ATTEMPTS", "รหัสผิด / เกิน 5 ครั้งต่อ transaction"],
            ["NUMBER_MATCHING_HOSTED_REQUIRED", "OneLogin API ไม่มี challenge — ใช้ Hosted Login"],
            ["UPSTREAM_MALFORMED", "response ไม่ตรง schema — ดู log upstream_malformed"],
          ].map(([code, text]) => <tr key={code}><td><code>{code}</code></td><td>{text}</td></tr>)}
        </tbody></table></div>
        <Code s={snippet(`${B}/mfa-provider.ts`, "private async call(path: string")} title="เรียก OneLogin API + แปลง error"/>
        <Example title="audit log (ไม่มีค่า secret/ID)">{`
{"event":"oidc_callback_failed","status":"OIDC_ACCESS_DENIED:access_denied"}
{"event":"upstream_poll","status":"onelogin_push_poll {id:string,status:\\"accepted\\",device_id:number}"}
{"event":"upstream_rate_limited","status":"POST /api/2/mfa/users/:id/verifications/ limit=- remaining=- reset=- retry-after=612"}
{"event":"demo_action_committed","status":"COMMITTED"}`}</Example>
      </section>

      <section id="ops" className="section">
        <p className="eyebrow">STEP 14</p><h2>รันและตรวจสอบ</h2>
        <Example title="คำสั่ง (จาก poc/onelogin)">{`
./poc.sh start | stop | restart | status [backend|web|metro|ios]
./backend/fetch-management-token.sh      # token อายุ ~10 ชม. แล้ว ./poc.sh restart backend
./backend/bind-user.sh                   # ผูกผู้ทดสอบจาก email
npm --prefix ../shared/backend run validate   # typecheck + lint + tests
npm --prefix web run validate
npm --prefix mobile run validate
tail -f .logs/backend.log | grep event   # ดู audit log`}</Example>
        <p className="muted">ระหว่างการตรวจรับที่ TOR ห้ามใช้ AI/agent ให้ทีมใช้ source, build และ runbook นี้ดำเนินการเอง</p>
      </section>
      <footer>OneLogin Final POC · Developer Guide · โค้ดดึงจาก repo ทุกครั้งที่ build</footer>
    </main>
  </div>;
}
