# Provider capability / spike ก่อนใช้งานจริง

สถานะ 2026-10-18: ตรวจเอกสารผู้ผลิตและทำ automated tests ด้วย test responses แล้ว ยังไม่มี live tenant spike สำหรับชุด final นี้ ตัวอย่าง `.env.example` ปิด MFA_API_ENABLED ไว้

## Okta

- `GET /api/v1/users/{userId}/factors`: เลือกเฉพาะ OKTA ACTIVE push / token:software:totp
- `POST /api/v1/users/{userId}/factors/{factorId}/verify`: Push `{}`, TOTP `{passCode}`, Number Matching `{useNumberMatchingChallenge:true}`
- Poll `GET /api/v1/users/{userId}/factors/{factorId}/transactions/{transactionId}` จากลิงก์ poll ที่ Backend ตรวจ origin/path ไม่ตาม URL ภายนอก
- ใช้ User-Agent สำหรับ Push; challenge อ่าน `_embedded.challenge.correctAnswer` เท่านั้น ห้ามสร้างเลขเอง ถ้า schema ไม่ตรงต้อง fail และเก็บ payload ที่ redact แล้วเพื่อ spike
- factorResult ที่รองรับ WAITING/SUCCESS/REJECTED/TIMEOUT; อื่น ๆ fail closed
- Primary ในตัวอย่างเป็น preference ของแอปใน server memory ใช้ factor ID เจาะจง ไม่มีการแก้หรืออ้าง upstream primary flag และหนึ่งเครื่องอาจมีหลาย factor ID การพิสูจน์สองเครื่องต้องอาศัย enrollment/device evidence ไม่ใช่จำนวนแถว
- Hosted Login กับ User Factors API เป็นคนละเส้นทาง ต้องทดสอบ Number Matching ทั้งสองเส้นทางแยกกัน และตรวจว่าทั้งสองอุปกรณ์ทำ Push ได้
- API credential: server-only SSWS test API token ที่ได้รับอนุมัติและมีสิทธิ์เฉพาะที่จำเป็น ไม่มีการสร้าง token/เปลี่ยน assignment/policy อัตโนมัติ

แหล่งทางการ: [User Factor API](https://github.com/okta/okta-sdk-dotnet/blob/master/docs/UserFactorApi.md), [verify request](https://github.com/okta/okta-sdk-dotnet/blob/master/docs/UserFactorVerifyRequest.md), [verify response](https://github.com/okta/okta-sdk-dotnet/blob/master/docs/UserFactorVerifyResponse.md), [factor schema](https://github.com/okta/okta-sdk-dotnet/blob/master/docs/UserFactor.md)

## OneLogin

- `GET /api/2/mfa/users/{userId}/devices`: อ่าน device_id, type_display_name และ default ตัวอย่างรองรับ Protect (Push/TOTP) และ Google Authenticator (TOTP); ไม่ตีความ SMS เป็น Push
- Push: `POST /api/2/mfa/users/{userId}/verifications` ด้วย device_id, expires_in=120 แล้ว `GET /api/2/mfa/users/{userId}/verifications/{id}` รองรับ pending/accepted/rejected
- TOTP ของ Protect: direct `POST /api/2/mfa/users/{userId}/verifications/` ด้วย otp/device_id ไม่เริ่ม Push เพื่อรับ verification ID และต้องตรวจ success envelope ไม่ถือว่า HTTP 200 ผ่านเอง
- เอกสาร direct OTP มีข้อความ POST แต่ cURL เก่าบางส่วนเป็น PUT จึงต้องยืนยัน endpoint/verb กับ tenant จริงก่อนเปิด MFA_API_ENABLED
- Number Matching ไม่มี documented challenge field ใน endpoints ข้างต้น: custom API จึงคืน NUMBER_MATCHING_HOSTED_REQUIRED ใช้ Hosted Login ตาม user policy และไม่สร้างเลขเอง
- default ต้องตั้งที่ provider โดยผู้มีสิทธิ์ ตัวอย่างอ่านผลแต่ไม่สร้าง endpoint เปลี่ยนค่า upstream โดยสมมติ
- Management token: ถ้าตั้ง `MANAGEMENT_CLIENT_ID`/`MANAGEMENT_CLIENT_SECRET` (API Credential ที่ได้รับอนุมัติ ผ่าน `backend/save-management-credentials.sh`) Backend ขอ client-credentials token เองและต่ออายุก่อนหมด 5 นาที หรือเมื่อ API ตอบ 401 (ลองใหม่ 1 ครั้ง เพราะ 401 แปลว่า request ไม่ถูกประมวลผล จึงไม่ส่ง Push ซ้ำ) ถ้าไม่ตั้ง จะใช้ `MANAGEMENT_ACCESS_TOKEN` แบบคงที่ (หมดอายุ ~10 ชม.) token และ secret ไม่ถูก log

### Spike ผล tenant จริง (2026-11-02)

- `GET /api/2/mfa/users/{userId}/devices` → 200, list; schema ที่ได้ (redacted): `{"device_id":"<redacted>","user_display_name":"Default Protect","type_display_name":"Default Protect","auth_factor_name":"OneLogin","default":true}`
- `type_display_name` เป็นชื่อที่ admin ตั้งเองได้ (tenant หนึ่งเป็น "Default Protect" อีก tenant เป็น "<ชื่อ> - OneLogin Protect") จึงจำแนก factor ด้วย `auth_factor_name` (`OneLogin` = Protect, `Google Authenticator` = TOTP) แทน
- API v2 ต้องใช้ header `Authorization: Bearer <token>`; รูปแบบเก่า `bearer:<token>` ได้ 401
- OIDC `sub` ของ OneLogin ตรงกับ user ID (ยืนยันจาก `/api/session` → `mapped: true` หลังผูกด้วย `backend/bind-user.sh`)
- Direct OTP `POST /api/2/mfa/users/{userId}/verifications/` ด้วย `{device_id, otp}` ใช้กับ OneLogin Protect TOTP ได้ แต่ response จริงเป็น `{id:string,status:"accepted",device_id:number}` (รูปแบบเดียวกับ poll) ไม่ใช่ envelope `{status:{type:"success"}}` ตามเอกสาร; adapter อนุมัติเฉพาะ `"accepted"` หรือ envelope ตามเอกสาร ค่าอื่น fail closed
- ยังไม่ยืนยัน: response ของ OTP ที่ผิด และ Push activate/poll payload

แหล่งทางการ: [devices](https://developers.onelogin.com/api-docs/2/multi-factor-authentication/enrolled-factors/), [activate](https://developers.onelogin.com/api-docs/2/multi-factor-authentication/activate-factor/), [poll](https://developers.onelogin.com/api-docs/2/multi-factor-authentication/verify-factor-poll/), [direct OTP](https://developers.onelogin.com/api-docs/2/multi-factor-authentication/verify-factor-post), [PUT limitation](https://developers.onelogin.com/api-docs/2/multi-factor-authentication/verify-factor/)

## SAML / Client Secret / Passwordless

- Web register confidential OIDC client แยกจาก Native และ POC เดิม; Code + Client Secret Basic (พร้อม PKCE เสริม) จะส่ง custom attributes ได้เมื่อ map claim ที่ IdP แล้วเท่านั้น
- SAML ตั้ง SP entity ID, ACS, IdP entity ID และ certificate จริง Require response และ assertion signatures, InResponseTo=always, SHA256, audience, time conditions และ one-use RelayState เปิดผ่าน HTTPS เท่านั้น
- ปรับ logo ขององค์กร, background และ hyperlink บน Hosted SSO ของแต่ละ provider โดยผู้มีสิทธิ์ ใช้ asset ที่ได้รับอนุมัติ ไม่ถือว่าการปรับหน้า Next.js เท่ากับปรับ Hosted Login แล้ว
- Passwordless: configure tenant policy ให้ PIN/Biometrics เป็น factor แรกและ Push Number Matching เป็น factor ที่สอง; Mobile ปุ่ม Passwordless ขอ login ใหม่และส่ง acr_values เฉพาะค่าที่ตั้งไว้ตาม provider documentation ไม่สร้าง PIN screen หรืออ้างว่า local biometric unlock เท่ากับ IdP MFA
- ต้องดู prompt/device และ audit evidence ไม่ใช้ amr หรือ Login สำเร็จอย่างเดียวตัดสินว่าผ่าน Passwordless

แหล่งทางการ: [Next.js](https://nextjs.org/docs/app/getting-started/installation), [Node-SAML](https://github.com/node-saml/node-saml), [openid-client](https://github.com/panva/openid-client)

## Payload schema ที่ต้องยืนยันและเก็บแบบ redact

```json
{"provider":"okta","factorResult":"WAITING","_embedded":{"challenge":{"correctAnswer":"<provider-number>"}},"_links":{"poll":{"href":"<same-origin-factor-transaction-url>"}}}
```

```json
{"provider":"onelogin","devices":[{"device_id":"<redacted>","type_display_name":"OneLogin Protect","default":true}],"poll":[{"id":"<redacted>","status":"accepted"}]}
```

เป็น schema ตัวอย่างจากเอกสารเพื่อออกแบบ parser ไม่ใช่ payload จาก tenant จริง ห้ามเก็บ actual code, token, OTP, assertion, email, subject หรือ device ID จริงใน source/evidence ที่จะส่งต่อ
