# Runbook — ชุด Final หน้า 21–23

ใช้สำหรับเตรียม source/build และให้ทีมทดสอบทำการสาธิตเอง รอบตรวจรับที่ห้าม AI/agent ต้องหยุดการใช้งาน agent ก่อนเริ่มทดสอบ ไม่มีการอ้างว่าผล automated tests เท่ากับผ่าน TOR

## 1. เตรียม OneLogin

1. ติดตั้ง dependencies ตาม `../README.md` ใช้ Node 22.14+ และเก็บ `package-lock.json` ของแต่ละ package
2. คัดลอก `onelogin/backend/.env.example` เป็น `.env.local` ตั้ง permission ให้อ่านได้เฉพาะผู้ใช้งาน ไม่คัดลอกลง web/mobile
3. ขอผู้มีสิทธิ์สร้าง confidential Web OIDC app ใหม่ ใช้ Authorization Code + Client Secret Basic; ตัวอย่างยังใช้ PKCE เสริม ปิด Implicit และ Refresh Token หากไม่จำเป็น Assign เฉพาะผู้ทดสอบที่ได้รับอนุมัติ
4. ตั้ง Web callback `https://localhost:3102/auth/callback` และ logout `https://localhost:3102/auth/logged-out` (ถ้าใช้ http ให้ลงทะเบียน `http://localhost:3102/...` ด้วย) เมื่อใช้ origin อื่น ต้องแก้ registration และ APP_ORIGIN ให้ตรง origin จริงทุกตัว
5. Map custom attributes เช่น department/employeeCode ไปยัง ID token และ allowlist ชื่อเดียวกันใน CUSTOM_ATTRIBUTE_NAMES ค่าใน UI ต้องมาจาก validated IdP response ไม่ hard-code ผลผ่าน
6. Native app register แยก client ID และ None+PKCE ไม่มี client secret; callback `com.example.finalpoc.onelogin:/oauth/callback` และ logout `/logout/callback` ของ scheme เดียวกัน
7. Native API authorization: ใช้ JWT access token สำหรับ API audience/scopes ที่ลงทะเบียนไว้จริง ตั้ง MOBILE_API_ISSUER, MOBILE_API_AUDIENCE, MOBILE_API_JWKS_URI, MOBILE_API_SCOPE และ Native issuer/scopes ให้ตรงกัน หาก provider ออก opaque token ต้องทำ verified introspection adapter เพิ่มก่อนใช้งาน Mobile API ตัวอย่างนี้ไม่ยอมรับ opaque tokenหรือใช้ ID token แทน
8. ผูก validated OIDC subject/SAML NameID กับ provider user ID ใน USER_BINDINGS_JSON ฝั่ง Backend ให้ Web/Mobile ของผู้ใช้เดียวกัน map ไป user เดียวกัน ใช้เฉพาะบัญชีที่ได้รับอนุมัติ
9. เตรียม HTTPS reverse proxy สำหรับ SAML และอุปกรณ์จริง Backend ยังคง bind loopback ไม่เปิด public เอง ห้าม bypass certificate warning

## 2. เปิด Web/Mobile

```bash
cd poc/onelogin
./poc.sh start          # backend :4102, web https://localhost:3102, Metro :8083
./poc.sh status
```

Mobile:

```bash
cd poc/onelogin/mobile
npm ci
cd ios
pod install --no-repo-update
cd ..
npm run ios
# หรือ npm run android หลังตั้ง Android SDK/JDK/NDK ให้ครบ
```

เปลี่ยน appConfig public placeholders ก่อน live login โดยใช้ HTTPS API origin ที่ device เข้าถึงได้จริง localhost ของมือถือไม่ใช่เครื่องพัฒนา Native project ของแต่ละ provider มี bundle/application ID และ callback scheme ต่างกัน แต่ Xcode scheme/React Native registry ยังคงชื่อ OneLoginPOC ตาม template

Android ไม่บรรจุ keystore ใน source หากต้อง build debug ให้สร้าง debug.keystore ภายใต้ android/app ตามขั้นตอน Android development ที่ทีมอนุมัติ (debug key สำหรับ local เท่านั้น) และคงไฟล์ไว้ใน ignore; release signing ต้องใช้กระบวนการของทีม

## 3. Web OIDC และ enrollment — หน้า 21 / หน้า 22 ข้อ 7

1. ตั้ง policy: Password เป็น factor แรก และ Push Number Matching เป็น factor ที่สอง
2. บัญชีใหม่ที่ยังไม่ enroll: กดเข้าสู่ระบบ OIDC ใส่ Password ที่ Hosted Login และลงทะเบียน Authenticator จนสำเร็จ เก็บเฉพาะภาพที่ redact แล้ว ไม่เก็บ QR/activation secret
3. ผู้ใช้เดิม: ยืนยัน Password และเลือกเลขให้ตรงกับ Web บนมือถือ ต้องมีทั้ง prompt และผล callback ประกอบ
4. ตรวจ Session inspector แสดง protocol OIDC และ custom attribute ที่ map จริง ไม่แสดง token
5. ตรวจ source ว่า Client Secret อยู่ Backend และ code exchange ใช้ Client Secret Basic; native bundle ไม่มี secret
6. ทดสอบ logout, callback ผิด state, cancel, network failure และ expired session ตาม test checklist

## 4. สองอุปกรณ์ / REST API — หน้า 22 ข้อ 4–6

1. Enroll Authenticator บนอุปกรณ์จริงอย่างน้อยสองเครื่องของผู้ใช้เดียวกัน ตรวจแต่ละเครื่องทำ Push ได้ ไม่ถือจำนวน factor ID เป็นจำนวนเครื่องอัตโนมัติ
2. OneLogin: กำหนด default ที่ provider แล้วโหลดอุปกรณ์ Okta: เลือก Primary ในแอปและบันทึกว่าเป็น application preference ต้องให้เจ้าหน้าที่ตัดสินความเพียงพอต่อเกณฑ์ Primary ไม่อ้าง parity โดยไม่มีหลักฐาน
3. ทำ tenant spike ตาม provider-capabilities.md ก่อนเปิด MFA_API_ENABLED=true เตรียม management token ที่มีสิทธิ์และอายุเพียงพอ ห้ามใช้ token/user ID ที่ส่งจาก client เพื่อเลือกบัญชี privileged API
4. กดโหลดอุปกรณ์ ตรวจ Primary จาก API จากนั้นเริ่ม PUSH ตรวจว่าไปเครื่องที่เลือก, กด Accept; Backend poll แล้ว APPROVED จึง commit ได้ ทดสอบ Deny/Timeout/Cancel แยกกัน การ poll ไม่ส่ง notification ซ้ำ
5. เริ่ม TOTP กรอกรหัสจากเครื่อง Primary ที่กำหนด ต้องทดสอบรหัสถูก/ผิด/หมดอายุและเกิน 5 ครั้ง รหัสไม่ควรปรากฏใน URL, console, audit หรือ evidence
6. สำหรับ Okta TOTP/Push อาจเป็นคนละ factor ID ให้ยืนยันการผูกกับเครื่องเดียวกันด้วยหลักฐานจริงและเลือก factor Primary ที่ตรงวิธี ห้ามสรุปว่าการเลือกหนึ่ง factor ตั้ง primary ของทุก method แล้ว
7. OneLogin Number Matching API ยังไม่รองรับใน adapter; ใช้ Hosted Login และระบุ limitation ถ้าต้องการ custom API challenge ต้อง spike และทำ adapter/tests เพิ่มก่อน
8. ทดสอบทั้ง Web cookie + CSRF และ Mobile Bearer API รวมถึงห้ามผู้ใช้อื่นหรือ action อื่นใช้ transaction, verify/commit ซ้ำต้องไม่เกิดการอนุมัติซ้ำ

คำว่า TOTP “ไปยังอุปกรณ์หลัก” ในเอกสาร: TOTP ปกติถูกสร้างใน Authenticator ไม่ได้ส่งรหัสผ่าน Push ตัวอย่างตรวจ OTP กับ factor/device Primary ผ่าน REST ให้เจ้าหน้าที่รับรองวิธีทดสอบและความสามารถของ provider จริง

## 5. SAML และ Hosted Branding — หน้า 22–23

1. ตั้ง HTTPS APP_ORIGIN; register SP Entity ID และ ACS `/saml/acs` จากนั้นตั้ง SAML_ENTRY_POINT, SAML_IDP_ISSUER, SAML_IDP_CERT ที่ Backend เท่านั้น
2. ตั้ง IdP ให้ sign ทั้ง Response และ Assertion ด้วย certificate ที่ Backend trust, audience ตรง SP Entity ID, NameID mapping คงที่ และ map custom attributes เช่นเดียวกับ OIDC
3. เปิด `/saml/metadata` หลัง configure แล้วตรวจ SP issuer/ACS ให้ตรงก่อนส่งให้ผู้ดูแล IdP
4. กดเข้าสู่ระบบ SAML → Password + Number Matching → callback กลับ Next.js ตรวจ protocol SAML และ custom attributes
5. ปรับ logo ขององค์กรที่ได้รับอนุมัติ, background และ hyperlink ที่หน้า SSO ของผู้ให้บริการ เก็บภาพ branding จริง ไม่ใช้หน้าจอ Next.js เป็นหลักฐานแทน Hosted SSO
6. ทดสอบ unsigned/wrong signature, wrong audience/issuer, expired assertion, wrong InResponseTo, wrong/replayed RelayState ต้องไม่สร้าง session
7. SAML logout ในตัวอย่างล้างเฉพาะ local session ไม่ทำ Single Logout ของ IdP ต้องระบุในหลักฐานและขยาย adapter ถ้ารอบสาธิตต้องใช้ SLO

## 6. Mobile Passwordless — หน้า 23

1. ใช้ React Native source ของ provider ที่ทดสอบ ตรวจ usePKCE=true/useNonce=true ผ่าน AppAuth และ secure storage ที่แยก service ID
2. ให้ผู้ดูแลตั้ง Passwordless policy: PIN/Biometrics ของ Authenticator เป็น factor แรก และ Push พร้อม Number Matching เป็น factor ที่สอง ตรวจว่า native authorization request ใช้ policy นี้ ถ้าต้องส่ง acr_values ให้ใช้ค่า documented ของ tenant เท่านั้น
3. กด Passwordless ในแอป → system browser → ยืนยัน PIN/Biometrics ตาม IdP → Push จับคู่เลข → native callback → session ตรวจว่ารอบนี้ไม่มีการกรอก Password
4. เก็บหลักฐานแต่ละ factor และผล native callback การปลดล็อก Secure Storage หรือ FastPass/SSO อัตโนมัติเพียงอย่างเดียวไม่ยืนยันว่าตรงเกณฑ์สอง factor ตามข้อนี้
5. ทดสอบ foreground/background, biometric cancel, offline, callback cancel, timeout และ logout cleanup บน iOS/Android และอย่างน้อยอุปกรณ์จริงที่ใช้สาธิต

## 7. รายการภายนอกที่ปรากฏในหน้า 21 และ 23

- VPN Gateway: ให้ผู้มีสิทธิ์ทดสอบ gateway ที่องค์กรเตรียมไว้ รวมถึง first enrollment และ Password + Number Matching ไม่เปลี่ยนไปใช้ผล Web แทน
- Adaptive geographic location และ Tor Network blocking: ตั้ง rule ที่ provider แล้วทดสอบจาก network/location ที่ได้รับอนุมัติ เก็บ policy/audit evidence ไม่ใช้ IP geolocation ที่ frontend หรือ checkbox จำลองตัดสินผ่าน
- เอกสารหน้า 23 ช่องวิธีทดสอบ Mobile ใช้คำว่า Web application แต่ระบุ React Native ชัดเจน ตัวอย่างนี้จึงใช้ React Native สำหรับหมวด Mobile และบันทึกข้อความคลาดเคลื่อนให้ทีมตรวจรับยืนยัน

## Troubleshooting

| อาการ / code | ตรวจสอบ |
| --- | --- |
| OIDC_NOT_CONFIGURED | secret/client ID ของ confidential Web app ไม่ใช่ Native/SPA app เดิม |
| OIDC_AUTHENTICATION_FAILED | issuer, callback, audience/nonce/expiry, client auth method และ clock; ห้าม log raw response |
| USER_NOT_MAPPED | server-only subject mapping แยก OIDC/SAML ไป provider user เดียวกัน |
| INVALID_ACCESS_TOKEN | API JWT issuer/audience/scope/JWKS; access token ต้องไม่ใช่ ID token/opaque token |
| SAML_NOT_CONFIGURED | HTTPS + SSO endpoint/entity IDs/certificate ครบ; cookie SameSite=None;Secure |
| MFA_PRIMARY_FACTOR_REQUIRED | primary device รองรับ method หรือเลือก TOTP factor ให้ตรงเครื่อง |
| MFA_SERVICE_UNAVAILABLE | management token/permissions/expiry, network; ไม่ auto resend Push |
| UPSTREAM_MALFORMED | schema ไม่ตรง spike; หยุดสรุปผลและเก็บ schema ที่ redact เท่านั้น |
| iOS pod autolinking ล้มเหลว | ใช้ Node 22 แล้วรัน pod install จาก ios/ ของแอปนั้นโดยตรง |
| Android NDK source.properties หาย | ติดตั้ง NDK 27.1.12297006 ให้ครบก่อน build ไม่เปลี่ยนเวอร์ชันโดยไม่ตรวจ RN toolchain |
