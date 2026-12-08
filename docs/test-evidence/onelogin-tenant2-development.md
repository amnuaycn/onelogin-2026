# OneLogin tenant ชุดที่ 2 — development evidence (Web, Shared MFA API, Mobile)

วันที่ทดสอบ: 2026-11-02 (UTC) · ประเภท: development run กับ OneLogin tenant จริงชุดที่ 2 โดยมี AI agent ช่วยตั้งค่า ตรวจ log และแก้โค้ด

เอกสารนี้ **ไม่ใช่ผลตรวจรับ** — TOR ห้ามใช้ AI/agent ระหว่างการทดสอบจริง สถานะใน `final-live-checklist.csv` ยังเป็น `NOT_RUN` จนผู้ทดสอบดำเนินการเองและแนบหลักฐานที่ redact แล้ว ผลชุด tenant แรกอยู่ที่ [onelogin-web-oidc-development.md](onelogin-web-oidc-development.md)

ไม่บันทึก tenant domain, client ID, secret, token, OTP, user ID หรือชื่อ/อีเมลผู้ใช้

## Environment

| รายการ | ค่า |
| --- | --- |
| Web | `https://localhost:3102` (Next.js dev + mkcert local CA) |
| Backend | Shared backend loopback `:4102`, `MFA_API_ENABLED=true`, `MFA_PUSH_LIMIT=10/300s` |
| Mobile | React Native: iOS Simulator (iPhone 17 Pro / iOS 26.5) และ iPhone จริง (iOS 27, Release/Debug build ผ่าน Xcode 27.2) |
| OneLogin apps | Web OIDC (Basic), Native OIDC (None/PKCE), API Access Management (`poc:mfa`), SAML Custom Connector |
| Management API | client credentials token (~10 ชม.) จาก `backend/fetch-management-token.sh`; ผู้ทดสอบผูกด้วย `backend/bind-user.sh` |
| Authenticators | OneLogin Protect 2 เครื่อง (Primary = default ที่ OneLogin), WebAuthn (passkey) ลงทะเบียนแล้วแต่ไม่ใช้ในผลด้านล่าง |

## ผลทดสอบ

| ข้อ TOR | Test case | ผลที่ได้ | ผล | ที่มา |
| --- | --- | --- | --- | --- |
| WEB-04 | Web OIDC Authorization Code + PKCE + Client Secret, login/logout | login สำเร็จและ logout กลับ `logout=success` | PASS | ผู้ทดสอบ (A) |
| WEB-03 | Password + Push Number Matching (Hosted Login) | ผู้ทดสอบรายงานผ่าน | PASS | ผู้ทดสอบ (A) |
| SAML-02 | SAML SP-initiated + MFA | ผู้ทดสอบรายงานผ่าน | PASS | ผู้ทดสอบ (B) |
| MOB-01/03 | React Native OIDC + PKCE ผ่าน system browser (Simulator และ iPhone จริง) | SESSION ACTIVE, token อยู่ Keychain ไม่แสดงบนจอ; หน้า OneLogin แสดง “Connecting to POC Native app (OIDC)” | PASS | ภาพหน้าจอ |
| — | Mobile เรียก Shared Backend ด้วย access token (Simulator) | `/api/devices` สำเร็จ → backend ตรวจ signature/iss/aud/scope `poc:mfa` ผ่าน และ `sub` ผูกกับผู้ใช้เดียวกับ Web | PASS | ภาพหน้าจอ |
| API-01 | 2 อุปกรณ์ + Primary จาก OneLogin | เห็น 2 เครื่องพร้อมชื่อที่ผู้ใช้ตั้ง; สลับ default ที่ OneLogin แล้วโหลดใหม่ได้ Primary ใหม่; ทั้งสองเครื่องเคยรับ Push (Last Used ใน OneLogin) | PASS (ต้องเก็บภาพมือถือทั้งสองเครื่อง) | ภาพหน้าจอ + OneLogin |
| API-02 | REST Push ไป Primary → Accept → Backend commit | log: `pending → accepted → demo_action_committed` 2 รอบ | PASS | audit log |
| API-03 | REST TOTP ของ Primary → APPROVED | log: `mfa_verified APPROVED` | PASS | audit log |
| — | Push fatigue limit ของ backend | เกินจำนวน → `MFA_TOO_MANY_REQUESTS` ไม่ส่ง Push | PASS (unit test + ใช้งาน) | test |
| — | OneLogin จำกัดการตรวจ OTP | `POST …/verifications/` → 429 `Retry-After: 612` → `MFA_RATE_LIMITED` ไม่อนุมัติ | PASS (negative) | audit log |
| MOB-02 | Passwordless: Login Flow = Passwordless (ID/MFA), MFA = OneLogin Protect พร้อม Number Matching, Protect เปิด biometric verification | ผู้ทดสอบรายงานว่าสำเร็จหลังแก้การตั้งค่า | PASS ตามรายงาน — ต้องยืนยันด้วยภาพ | ผู้ทดสอบ |

### MOB-02 — สิ่งที่ต้องยืนยันด้วยภาพก่อนนับผล

1. หน้า OneLogin ไม่มีช่องรหัสผ่าน (ถามแค่ username)
2. OneLogin Protect ขอ Face ID/PIN ก่อนอนุมัติ (ไม่ใช่แผ่น iOS Password AutoFill “Sign in with your password”)
3. ต้องใส่เลข 2 หลักที่ตรงกับหน้า login
4. แอปกลับมา SESSION ACTIVE
5. OneLogin Activity event ของรอบนั้น

ข้อสังเกตสำหรับผู้ตรวจรับ: Login Flow แบบ Passwordless ของ OneLogin มีขั้น MFA ขั้นเดียว จึงใช้ biometric verification ของ OneLogin Protect เป็น “Factor ที่หนึ่ง (PIN/Biometrics บนมือถือ)” และ Push + Number Matching เป็น “Factor ที่สอง” — เป็นการตีความ TOR ข้อ 10.14 ที่ต้องให้ทีมตรวจรับยืนยัน ทางเลือก passkey (WebAuthn) เป็น factor แรกแล้วตามด้วย Push ทำไม่ได้ใน flow นี้ ค่า biometric/screen lock ตั้งที่ factor จึงมีผลกับผู้ใช้ทุกคนที่ใช้ factor นั้น

## ข้อค้นพบจาก tenant จริงและการแก้ไข

| ข้อค้นพบ | การแก้ |
| --- | --- |
| OneLogin API v2 ปฏิเสธ header `bearer:<token>` (401) | ใช้ `Authorization: Bearer <token>` |
| `type_display_name` เป็นชื่อที่ admin แก้ได้ (เช่น “Default Protect”) adapter จึงไม่เห็นเครื่อง | จำแนกด้วย `auth_factor_name` (`OneLogin` = Protect) และใช้ `user_display_name` เป็นชื่อเครื่อง |
| Direct OTP ตอบ `{id, status:"accepted", device_id}` ไม่ใช่ envelope ตามเอกสาร | อนุมัติเฉพาะ `"accepted"` หรือ envelope ตามเอกสาร ค่าอื่น fail closed |
| Push poll ตอบ `{id, status:"pending"|"accepted", device_id}` ตรงเอกสาร | — |
| OIDC `sub` = OneLogin user ID | ผูกด้วย `bind-user.sh` |
| OneLogin 429 + `Retry-After` สำหรับการตรวจ OTP | ส่ง `retryAfterSeconds` ให้ UI และ log endpoint แบบไม่มี ID |
| iOS 27 SDK บังคับ UIScene lifecycle (แอป crash บน iPhone จริง) | เพิ่ม `SceneDelegate` + `UIApplicationSceneManifest`; callback OIDC ผ่าน scene ยืนยันบน iPhone จริงแล้ว |
| Xcode 27: pod AppAuth ตั้ง iOS 12.0 | `post_install` ยก deployment target ของ pods |
| OneLogin custom API ไม่มี challenge ของ Number Matching | ใช้ Hosted Login; เอาการ์ด Number Matching ออกจาก UI ฝั่ง OneLogin |

## Automated checks หลังแก้

| ส่วน | ผล |
| --- | --- |
| `poc/shared/backend` | typecheck + lint + 55/55 tests PASS |
| `poc/onelogin/mobile` | typecheck + lint + Jest 14/14 PASS; xcodebuild Release (device) + Debug (simulator) PASS |
| `poc/onelogin/web`, `poc/okta/web` | typecheck + lint PASS (ยังไม่ได้รัน `next build` หลังเพิ่มหน้า `/guide` เพราะ dev server ใช้ `.next` อยู่) |

## ยังไม่ได้ทดสอบ / ข้อจำกัด

- ยังไม่มีภาพหลักฐานที่ redact แล้วสำหรับแต่ละข้อ และ OneLogin Activity events
- Push Deny / Cancel / Timeout และ TOTP รหัสผิด / รหัสจากเครื่อง Secondary ยังไม่ทดสอบแยก
- Custom attribute (WEB-01, SAML-01) และ Hosted SSO branding (SAML-03/04/05) ยังไม่ตั้งค่า
- Mobile เรียก MFA API บน iPhone จริงไม่ได้ เพราะ `backendUrl` เป็น localhost (TOR ไม่ได้บังคับในหมวด Mobile)
- Android ยังไม่ build (NDK); VPN, Geographic Location, Tor blocking ยังไม่ทดสอบ
- State ทั้งหมดอยู่ใน memory ของ backend — restart แล้ว session/transaction หาย
