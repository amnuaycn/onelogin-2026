# Development validation — Final POC

วันที่ 2026-10-18 ใช้สำหรับเตรียมงาน ไม่ใช่ผลตรวจรับจริง

Source of truth ของชุดตัวอย่างใหม่: `Attach_PUB_1TOR.pdf` หน้า PDF 21–23 / ผนวก 6 หน้า 2/5–4/5 ตรวจทั้ง extracted text และภาพหน้ากระดาษแล้ว

SHA-256: `a27bc35d7ed2ee1c7c9224ffc200f9545b700727920fb8a1a9cb4b0cfae60442`

| ส่วน | ผลที่ตรวจจริง |
| --- | --- |
| Shared Backend | TypeScript strict + ESLint + build PASS; Node tests 45/45 PASS |
| Okta Next.js | typecheck + lint + production build PASS (Next.js 16.4.2) |
| OneLogin Next.js | typecheck + lint + production build PASS |
| Okta React Native | typecheck + lint PASS; Jest 12/12 PASS |
| OneLogin React Native | typecheck + lint PASS; Jest 12/12 PASS |
| HTTP smoke ของสอง Web apps | หน้าแรก 200, provider title ตรง, proxy /api/capabilities แสดง CLIENT_SECRET; /api/devices ที่ไม่ login คืน 401; OIDC ที่ไม่ configure คืน 303 ไป error ที่กำหนด |
| iOS native สองแอป | CocoaPods install PASS; Xcode 27.1 Simulator build PASS ทั้ง generic simulator และ final arm64 incremental build, deployment target 15.1 |
| iOS JS bundle สองแอป | React Native bundle --platform ios --dev false PASS |
| iOS install/launch | ติดตั้ง bundle ID ใหม่และ simctl launch สำเร็จทั้ง com.example.finalpoc.okta และ com.example.finalpoc.onelogin บน iPhone 17 Pro / iOS 26.5 |
| Android สองแอป | BLOCKED: ใช้ JDK17 แล้วแต่ NDK 27.1.12297006 ไม่มี source.properties (CXX1101) ยังไม่มี APK ที่ยืนยัน build ผ่าน |
| Visual browser/Simulator QA | ยังไม่ครบ: browser preview แยก iab ไม่พร้อมใช้งาน และ native CUA pipe startup failed จึงไม่เก็บภาพหรืออ้างว่าตรวจ UI runtime ครบ |
| Source/config check | ไม่พบ credential/tenant เดิมหรือ private key ใน source ใหม่; .env.example มี placeholders; signing/build artifacts และ node_modules อยู่ ignore |

## หมายเหตุ

- 2026-11-05 ลบ project `poc/okta` (web/mobile/backend ของ Okta) ตามคำขอ สำรอง source ไว้นอก repository ผล Okta ในเอกสารด้านล่างเป็นประวัติ ณ วันที่ทดสอบ โค้ด Okta adapter ยังอยู่ใน `shared/`

## Live tenant runs

- 2026-11-02 OneLogin tenant ชุดที่ 2: Web OIDC/SAML, Shared MFA API (Push/TOTP/Primary), Mobile บน Simulator และ iPhone จริง, Passwordless (development, ไม่ใช่ผลตรวจรับ): [onelogin-tenant2-development.md](test-evidence/onelogin-tenant2-development.md)
- 2026-10-28 OneLogin Web OIDC login/logout กับ tenant จริง (development, ไม่ใช่ผลตรวจรับ): [onelogin-web-oidc-development.md](test-evidence/onelogin-web-oidc-development.md)

## Automated test coverage

- OIDC PKCE/state/nonce, callback/browser binding, replay/duplicate state, actual signed ID-token issuer/audience/expiry/signature checks
- Confidential client ใช้ Client Secret Basic จริงใน adapter พร้อม allowlisted custom attributes
- ชื่อ claim ที่สื่อถึง token/secret/password/OTP ยังถูกปิดบังแม้ตั้ง allowlist ผิด
- Web mutation Origin/CSRF; bearer ที่ผิดไม่ fallback เป็น cookie
- Mobile JWT signature/issuer/API audience/expiry/scope และการปฏิเสธ token ที่ผิด audience หรือไม่มี configuration
- Web/Mobile เรียก MFA service เดียวกันโดย map ไป server-verified user เดียวกันในการทดสอบ HTTP
- Push เริ่มครั้งเดียว, poll ไม่ resend, Deny/Expire/Fail/Cancel ไม่ commit, จำกัด 3 Push ต่อผู้ใช้ต่อ 5 นาที
- TOTP format, attempt limit, transaction/user/action binding และ verify/commit แบบ idempotent
- OneLogin upstream default, direct OTP success mapping, poll mapping และ hosted-required Number Matching
- Okta upstream number challenge และการปฏิเสธ poll URL ที่ไม่ใช่ origin/path ที่คาดไว้
- Rate limit, network failure, malformed response ใช้ stable error codes ไม่ส่งข้อมูล upstream
- SAML one-use browser-bound RelayState, fail-closed เมื่อ config/HTTPS ไม่พร้อม และ actual Node-SAML adapter ปฏิเสธ unsigned malformed response
- Mobile Secure Storage binding/expiry, token ไม่ถูก render, logout cleanup, foreground แล้ว session หมดอายุ และ API client ไม่ส่ง token ผ่าน HTTP

HTTP/OIDC/MFA integration tests ใช้ injected provider หรือ signed test JWT/JWKS ไม่ได้ส่ง Push/OTP หรือเปลี่ยน tenant จริง ผล SAML valid assertion และ rejection ตามเงื่อนไข IdP จริงยังต้องทดสอบแยก ไม่ใช้ fake SAML adapter ของ routing test เป็นหลักฐาน compliance

## Live result ของชุด final

ทุกข้อใน `requirements-matrix.csv` และ `test-evidence/final-live-checklist.csv` เริ่ม NOT_RUN ทั้งสอง provider ยังไม่ได้สร้าง/assign client, ใส่ Client Secret/management credential, enroll สองอุปกรณ์ หรือเปลี่ยน policy/branding สำหรับชุดใหม่นี้ ผล POC เก่าไม่นำมานับเป็นผลชุด final

Hosted Passwordless, PIN/Biometrics + Number Matching, First-use enrollment, Primary semantics, Custom Attribute/SAML และ REST MFA ต้องยืนยันกับ tenant/device จริงตาม runbook โดยเฉพาะข้อจำกัด OneLogin custom Number Matching API และ Okta application Primary

ไม่มีการแก้ source หรือ registration ของ POC เดิมที่ root การเปลี่ยนแปลงนอก poc/ มีเฉพาะ .gitignore เพื่อกัน dependencies/secrets/build artifacts ของชุดใหม่

## คำสั่งตรวจซ้ำ

```bash
node poc/scripts/validate.mjs
```

ให้รันหลัง npm ci ของแต่ละ package ตาม README ส่วน Native build ใช้ Xcode/CocoaPods และ Android SDK/NDK ที่ติดตั้งครบ; ดู runbook สำหรับ environment และวิธีเตรียม debug signing ที่ไม่รวม secret ใน source
