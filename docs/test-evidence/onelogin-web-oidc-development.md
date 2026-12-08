# OneLogin Web OIDC / SAML — development evidence

วันที่ทดสอบ: 2026-10-28 (UTC) · ประเภท: development run กับ OneLogin tenant จริง โดยมี AI agent ช่วยตั้งค่าและตรวจ log

เอกสารนี้ **ไม่ใช่ผลตรวจรับ** ตาม TOR ซึ่งห้ามใช้ AI/agent ระหว่างการทดสอบจริง สถานะใน `final-live-checklist.csv` จึงยังคงเป็น `NOT_RUN` จนผู้ทดสอบดำเนินการเองและลงหลักฐาน

ไม่บันทึก tenant domain, client ID, client secret, token, authorization code หรือชื่อผู้ใช้จริงในเอกสารนี้

## Environment

| รายการ | ค่า |
| --- | --- |
| Web | Next.js `poc/onelogin/web` ที่ `http://localhost:3102` (ข้อ 1–10) และ `https://localhost:3102` ผ่าน `next dev --experimental-https` (ข้อ 11–17) |
| Backend | `poc/shared/backend` ผ่าน `poc/onelogin/backend` ที่ loopback `:4102` |
| Node | 22.14.0 (v22.3.0 รัน backend ไม่ได้ เพราะไม่รองรับ `--env-file-if-exists`) |
| Issuer | OneLogin `/oidc/2` ของ tenant demo (ตรงกับ discovery `issuer`) |
| Web client | OIDC app แยก, Application Type Web, Token Endpoint Auth = Basic |
| Native client | OIDC app แยก, Token Endpoint Auth = None (PKCE) — ยังไม่ทดสอบ login บนอุปกรณ์ |
| Config | `poc/onelogin/backend/.env.local` (gitignored, permission 600) |

## ผลทดสอบ

| # | Test case | Expected | Actual | ผล |
| --- | --- | --- | --- | --- |
| 1 | Discovery ของ tenant | issuer, endpoints, S256, `client_secret_basic` และ `none` | ครบตามคาด | PASS |
| 2 | Redirect URI ของ Web และ Native ที่ลงทะเบียน | OneLogin รับ authorize request | 302 ไป hosted login ทั้งสอง client | PASS |
| 3 | ประเภท client | Web ต้องใช้ secret, Native ไม่มี secret | Web ไม่มี secret → `invalid_client`; Native ไม่มี secret → `invalid_grant` | PASS |
| 4 | Client Secret ของ Web | token endpoint ยอมรับ client auth | `invalid_grant` กับ code ปลอม (ไม่ใช่ `invalid_client`) | PASS |
| 5 | `/auth/login` | redirect ไป issuer พร้อม `response_type=code`, S256 challenge, state, nonce และ redirect URI ที่ลงทะเบียน | ครบทุก parameter | PASS |
| 6 | User ยังไม่ได้ assign ให้ Web app | ไม่สร้าง session | OneLogin ส่ง `error=access_denied`; backend log `OIDC_ACCESS_DENIED:access_denied` และไม่สร้าง session | PASS (negative) |
| 7 | Login: Password + MFA บน Authenticator ผ่าน Hosted Login | กลับ callback แล้ว backend ตรวจ ID token และสร้าง session | หน้า Web แสดงสถานะเข้าสู่ระบบแล้ว ชื่อผู้ใช้ protocol OIDC และเวลาหมดอายุ ไม่มี `oidc_callback_failed` | PASS |
| 8 | Token exposure บนหน้า Web | ไม่แสดง token, email หรือ subject | แสดงเฉพาะ display name และสถานะ; token อยู่ที่ backend | PASS |
| 9 | Logout | ลบ local session, ไป end-session ของ OneLogin และกลับมาพร้อม state ที่ตรง | กลับ `/?logout=success` และแสดง "ออกจากระบบเรียบร้อย ทั้งในแอปและที่ OneLogin" | PASS |
| 10 | Mobile scope `poc:mfa` | authorize request ไม่ถูกปฏิเสธ | ไม่มี `resource` → `invalid_scope`; มี `resource=<API Resource Identifier>` → 302 ไป hosted login | PASS (หลังแก้ mobile) |

## WEB-03 — Password + Push Number Matching (OIDC)

Setup: ผู้ดูแลเอา "Disable Number Matching" ออกใน User Policy ของผู้ทดสอบ (push notifications เปิดอยู่); Web เป็น HTTPS ที่ `https://localhost:3102` และลงทะเบียน callback/post-logout แบบ HTTPS ใน Web OIDC app แล้ว; เริ่มจาก Incognito ที่ `/auth/login?fresh=1` (`prompt=login`, `max_age=0`)

ก่อนเปลี่ยน policy: policy ติ๊ก "Disable Number Matching" ไว้ ผล login ครั้งก่อนหน้า (ข้อ 7) จึงเป็น Push แบบ Accept/Deny และไม่นับเป็นหลักฐาน WEB-03

| # | Test case | Expected | Actual | ผล |
| --- | --- | --- | --- | --- |
| 11 | Password แล้ว Push Number Matching | OneLogin แสดงเลข 2 หลัก และ OneLogin Protect ให้ใส่เลข | ผู้ทดสอบเห็นเลข 2 หลักและใส่ในแอป | PASS |
| 12 | ใส่เลขถูก | กลับ callback และสร้าง session | เข้าสู่ระบบสำเร็จ; backend ไม่มี `oidc_callback_failed` | PASS |
| 13 | ใส่เลขผิด | ไม่สร้าง session | OneLogin ไม่อนุมัติและให้กรอกรหัสผ่านใหม่; ไม่กลับ callback จึงไม่มี session | PASS (negative) |

ที่มาของผล: ผู้ทดสอบรายงานจากหน้าจอ OneLogin และแอปบนมือถือ backend ไม่เห็นเลข challenge และไม่ได้ log login ที่สำเร็จ ยังไม่ได้แนบภาพที่ redact แล้วหรือ OneLogin Activity event — ต้องเก็บเพิ่มก่อนใช้เป็นหลักฐานตรวจรับ ไม่ได้ทดสอบกรณีกด Deny แยกต่างหาก

## SAML — SP-initiated login (เตรียม SAML-01/02)

Setup: SAML Custom Connector (Advanced), Audience `urn:example:final-poc:onelogin`, ACS `https://localhost:3102/saml/acs`, signature element Both; IdP metadata ดึงจาก Issuer URL; mkcert local CA ติดตั้งใน trust store ของเครื่องด้วยความยินยอมของผู้ใช้

| # | Test case | Expected | Actual | ผล |
| --- | --- | --- | --- | --- |
| 14 | SP metadata | entityID และ ACS HTTP-POST ตรงกับที่ลงทะเบียน, WantAssertionsSigned | ตรงตามคาด | PASS |
| 15 | AuthnRequest | Issuer/ACS/Destination ถูกต้อง, มี RelayState, cookie `SameSite=None; Secure; HttpOnly` | ตรงตามคาด; OneLogin รับและไปหน้า login | PASS |
| 16 | SAML login | ตรวจ signature/audience/issuer/InResponseTo/RelayState ผ่านแล้วสร้าง session | หน้า Web แสดง Protocol SAML และ SESSION ACTIVE | PASS |
| 17 | Custom attribute ใน SAML | แสดง `department`/`employeeCode` | ว่าง — ยังไม่ได้ map Parameters ที่ SAML app | NOT DONE |

ข้อจำกัด: ชื่อผู้ใช้ SAML แสดงเป็นค่าตายตัว "SAML POC", SAML session จำกัด 5 นาที, logout ล้างเฉพาะ local session (ไม่มี SLO), ยังไม่ทดสอบ negative SAML (signature/audience ผิด, assertion หมดอายุ, RelayState ซ้ำ) และยังไม่ยืนยันว่า login SAML รอบนี้ทำ MFA ใหม่หรือใช้ session OneLogin เดิม

## ข้อค้นพบและการแก้ไข

- OneLogin API Access Management ต้องให้ส่ง `resource` ใน authorize request ไม่เช่นนั้น custom scope จะได้ `invalid_scope` จึงเพิ่ม `apiResource` ใน `poc/onelogin/mobile/src/config/appConfig.ts` และส่งใน `signInWithOidc` พร้อม test
- Backend เดิมไม่บันทึกสาเหตุเมื่อ callback ล้มเหลว จึงเพิ่ม audit event `oidc_callback_failed` ที่บันทึกเฉพาะ machine code (`oidcFailureReason`) ไม่บันทึก token, code หรือข้อความจาก upstream
- Web dashboard แสดงการ์ดสถานะหลัง login และข้อความแยกตามผล logout / `OIDC_ACCESS_DENIED` / `OIDC_INVALID_LOGOUT`

## Automated checks หลังแก้

| ส่วน | ผล |
| --- | --- |
| `poc/shared/backend` validate | typecheck + lint + 46/46 tests PASS |
| `poc/onelogin/mobile` validate | typecheck + lint + Jest 14/14 PASS |
| `poc/onelogin/web`, `poc/okta/web` | typecheck + lint + build PASS (ครั้งหลังสุดหลังแก้ข้อความ logout: typecheck + lint เท่านั้น) |

## ยังไม่ได้ทดสอบ / ข้อจำกัด

- ไม่ได้ทดสอบ re-login หลัง logout ว่าต้องกรอก password ใหม่, cancel ที่ hosted login, Deny บน Authenticator และ session หมดอายุ
- Custom attribute (`department`, `employeeCode`) ยังไม่ได้ map ที่ tenant — WEB-01 ยังไม่ครบ
- ยังไม่ได้ตรวจ claim/`aud`/`iss` ของ access token ที่ออกให้ API audience; Mobile login บน Simulator/อุปกรณ์ยังไม่ทดสอบ
- Shared MFA API (Push/TOTP/protected action) ยังปิด: ต้องมี management credential, `USER_BINDINGS_JSON` และ tenant spike ก่อน
- ภาพหน้าจอระหว่างทดสอบมีชื่อผู้ใช้จริง จึงไม่ได้แนบในเอกสารนี้ ให้ redact ก่อนเก็บเป็นหลักฐาน
