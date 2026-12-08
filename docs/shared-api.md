# Shared Backend API ของ Web และ Mobile

แต่ละ provider มี process และ configuration แยกกัน แต่ Web และ Mobile เรียก domain service เดียวกันใน `shared/backend/src/mfa-service.ts`

Web: cookie `final_<provider>_session` แบบ HttpOnly, SameSite=Lax, Secure บน HTTPS ทุก mutation ต้องมี Origin ตรง APP_ORIGIN และ X-CSRF-Token จาก GET /api/session

Mobile: `Authorization: Bearer <access-token>` ผ่าน TLS Backend ใช้ JWKS ตรวจ signature, issuer, API audience, expiry และ `poc:mfa` scope ไม่มี cookie fallback เมื่อ bearer ผิด ตั้ง API issuer/JWKS จาก provider ที่ได้รับอนุมัติ ไม่ใช้ ID token หรือ native client ID เป็น API audience

ทั้งสองช่องทางผูก validated subject ผ่าน server-only USER_BINDINGS_JSON เช่น `{"OIDC:<subject>":"<provider-user-id>","SAML:<nameid>":"<same-provider-user-id>"}` อย่าให้ client ส่ง user ID เพื่อเลือกบัญชี API เอง ข้อมูล mapping จริงอยู่เฉพาะ ignored local environment

| Endpoint | หน้าที่ |
| --- | --- |
| GET /api/capabilities | สถานะ configuration ไม่มี secret; ไม่ใช่ผล compliance |
| GET /api/session | สถานะและ allowlisted custom attributes ไม่คืน token/raw subject |
| GET /auth/login | OIDC confidential Code + PKCE/state/nonce ของ Web |
| GET /auth/callback | one-use browser binding และ library token validation |
| POST /auth/logout | ล้าง Web session แล้ว RP logout; id_token_hint อาจอยู่ redirect ชั่วคราว ห้าม log URL/HAR ที่ไม่ redact |
| GET /auth/logged-out | one-use logout state |
| GET /saml/login | SP-initiated SAML พร้อม browser-bound RelayState |
| POST /saml/acs | รับ signed assertion/response; ตรวจ InResponseTo, audience/issuer/time/signature |
| GET /saml/metadata | SP metadata เมื่อ configure แล้ว |
| GET /api/devices | devices/factors ที่ API รองรับของผู้ใช้ที่ map แล้ว |
| POST /api/devices/primary | `{deviceId}`: Okta application preference เท่านั้น; OneLogin คืน PRIMARY_CHANGE_REQUIRES_PROVIDER_ADMIN |
| POST /api/actions/demo/prepare | สร้าง protected-action demo แบบสุ่ม อายุ 180 วินาที |
| POST /api/mfa/transactions | `{actionId,method}`: PUSH/TOTP/NUMBER_MATCHING, ผูกอุปกรณ์หลักและ user อายุสูงสุด 120 วินาที |
| GET /api/mfa/transactions/:id | poll ผลอย่างน้อยทุก 2500ms; ไม่ trigger Push ใหม่ |
| POST /api/mfa/transactions/:id/verify | `{otp}` เฉพาะ TOTP, ไม่ log OTP, ไม่เกิน 5 ครั้ง |
| POST /api/mfa/transactions/:id/cancel | ยกเลิก local transaction; ไม่อ้างว่ายกเลิก notification บนมือถือ |
| POST /api/mfa/transactions/:id/resend | ปิด resend ด้วย MFA_RESEND_DISABLED เพื่อป้องกัน push fatigue |
| POST /api/actions/:id/commit | `{transactionId}`: Backend commit demo เฉพาะ APPROVED ที่ผูก user/action ตรงกัน; เรียกซ้ำ idempotent ภายในอายุรายการ |

สถานะ `WAITING_FOR_MFA -> APPROVED | DENIED | EXPIRED | FAILED | CANCELLED` OTP เก็บเฉพาะชั่วคราวในคำขอ ไม่เก็บใน transaction/persistence/audit; client ล้างช่องกรอกหลังส่งและเมื่อ Mobile background

Backend จำกัด Push รวมถึงการเริ่ม action ใหม่ ไม่เกิน 3 ครั้งต่อผู้ใช้ต่อ 5 นาที คืน MFA_TOO_MANY_REQUESTS เมื่อเกิน; resend ปิดไว้ การ retry หลัง network failure ของ poll ไม่ส่ง Push ซ้ำ

Response ของ transaction ไม่ส่ง upstream reference หรือ credential ส่งเฉพาะ opaque transactionId/actionId, method, status, expiresAt, nextPollAfterMs, attemptsRemaining และ numberChallenge เฉพาะเลขที่ provider ส่งกลับ

Error เป็น `{"error":{"code":"..."}}` เช่น SESSION_REQUIRED, INVALID_ACCESS_TOKEN, USER_NOT_MAPPED, MFA_API_NOT_CONFIGURED, MFA_PRIMARY_FACTOR_REQUIRED, MFA_INVALID_OTP, MFA_TOO_MANY_ATTEMPTS, MFA_EXPIRED, MFA_NOT_APPROVED, MFA_ACTION_MISMATCH, MFA_RATE_LIMITED, MFA_SERVICE_UNAVAILABLE, UPSTREAM_MALFORMED และ NUMBER_MATCHING_HOSTED_REQUIRED ไม่ส่ง raw upstream payload/stack trace

ความสามารถนี้ไม่ได้เปลี่ยนวิธี sign-in ของ Mobile: Mobile ยังใช้ AppAuth และ secure storage ส่วน SAML และ Client Secret อยู่ฝั่ง Web/Backend เท่านั้น
