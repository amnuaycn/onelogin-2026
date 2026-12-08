# Final POC — OneLogin

ใช้ `docs/Attach_PUB_1TOR.pdf` หน้า PDF 21–23 (ผนวก 6 หน้า 2/5–4/5) เป็นเกณฑ์ แยกจาก POC เดิมที่ root ทั้งหมด

```text
poc/
  docs/                  เอกสาร final, requirement matrix, runbook และผลทดสอบ
  onelogin/
    web/                 Next.js / OIDC Client Secret / SAML / คู่มือนักพัฒนา (/guide) / Backend status (/status)
    mobile/              React Native / OIDC PKCE / Keychain หรือ Keystore
    backend/             ตัวเริ่ม Shared Backend + .env.example + scripts (management token, ผูกผู้ใช้)
    poc.sh               start / stop / restart / status
  shared/
    backend/             โค้ดและ tests ของ Backend กลาง (provider adapter)
    web/                 source template ของ Dashboard / Status page ที่คัดลอกไป onelogin/web
    mobile/              source template ของ App และ token inspector ที่คัดลอกไป onelogin/mobile
  scripts/
```

Backend ใช้ร่วมกันระหว่าง Web/Mobile ใช้ domain service เดียวกันสำหรับอุปกรณ์, MFA transaction และ protected-action demo โดย Web ใช้ HttpOnly cookie + CSRF ส่วน Mobile ใช้ access token สำหรับ API audience ที่ Backend ตรวจลายเซ็น/issuer/audience/expiry/scope ห้ามนำ ID token มาเรียก API

โค้ด Okta adapter ยังอยู่ใน `shared/` แต่ project `poc/okta` ถูกลบแล้ว (สำรองไว้นอก repository)

## เริ่มใช้งาน

ต้องมี Node 22.14+ และ npm; Mobile ใช้ React Native 0.87, Xcode/CocoaPods และ Android SDK/JDK/NDK ตาม native project

```bash
npm --prefix poc/shared/backend ci
npm --prefix poc/onelogin/web ci
npm --prefix poc/onelogin/mobile ci
```

ก่อน live test ให้คัดลอก `poc/onelogin/backend/.env.example` เป็น `.env.local` และตั้งค่าตาม [runbook](docs/final-poc-runbook.md) ค่าใน source เป็น placeholder

```bash
cd poc/onelogin
./poc.sh start            # backend :4102, web https://localhost:3102, Metro :8083
./poc.sh restart backend  # หลังแก้ .env.local
# ตั้ง API Credential ครั้งเดียว: backend/save-management-credentials.sh (Backend ต่ออายุ token เอง)
./poc.sh start ios        # เปิดแอปบน iOS Simulator
./poc.sh start android    # เปิด Android emulator + แอป (build ครั้งแรก: cd mobile/android && ./gradlew :app:installDebug -PreactNativeDevServerPort=8083)
./poc.sh status
./poc.sh logs backend --events   # ติดตาม audit log ของ backend (Ctrl+C เพื่อหยุด)
```

| ส่วน | URL / Port |
| --- | --- |
| Web | https://localhost:3102 (คู่มือ `/guide`, สถานะ `/status`) |
| Backend loopback | http://127.0.0.1:4102 |
| Metro | 8083 |

หน้า UI เปิดได้ก่อนมี credential แต่ Login/API ต้องปฏิเสธจนตั้งค่าครบ Next.js proxy `/auth`, `/api`, `/saml` ไป Shared Backend เพื่อให้ browser ใช้ origin เดียวกัน SAML ต้องใช้ HTTPS origin; ไม่เปิด Backend ออกเครือข่ายเอง

Mobile: แก้เฉพาะ public issuer, Native client ID, scopes, API resource, redirect และ HTTPS API URL ใน `onelogin/mobile/src/config/appConfig.ts` แล้วรัน `npm run ios` หรือ `npm run android` ห้ามนำ Web client secret ไปใส่ Mobile

## ตรวจสอบ

```bash
node poc/scripts/validate.mjs
# หรือแยกส่วน
npm --prefix poc/shared/backend run validate
npm --prefix poc/onelogin/web run validate
npm --prefix poc/onelogin/mobile run validate
```

ดู [ตารางเทียบข้อกำหนด](docs/requirements-matrix.csv), [API contract](docs/shared-api.md), [provider spike](docs/provider-capabilities.md) และ [หลักฐาน development](docs/development-validation.md)

## ขอบเขตที่ต้องยืนยันจริง

- การลงทะเบียนครั้งแรก, branding ของหน้า SSO และ failure path (Deny/Cancel/Timeout, OTP ผิด) ยังต้องเก็บหลักฐานจาก provider/อุปกรณ์จริง
- OneLogin Primary อ่าน `default` จาก provider การยืนยันสองอุปกรณ์ต้องแยกจากการนับจำนวน factor
- OneLogin Number Matching ใช้ Hosted Login; ไม่สร้างเลขเอง
- VPN Gateway, geographic policy และ Tor blocking เป็น integration/policy ภายนอก ไม่สร้างผลทดสอบจำลองในแอป
- State/session/audit อยู่ process memory หรือ stdout แบบไม่บันทึกข้อมูลลับ ไม่ใช่ durable production service; restart จะล้าง state ทั้งหมด รายการ commit เป็น demo ไม่มีการเรียกระบบธุรกิจจริง
- ผลตรวจรับทุกข้อเริ่ม `NOT_RUN` จนผู้ทดสอบลงหลักฐานใหม่ ผล development ที่มี AI ช่วยไม่นับเป็นผลตรวจรับ
- ระหว่างการตรวจรับที่ข้อกำหนดห้าม AI/agent ให้ทีมทดสอบใช้ source/build/runbook ที่เตรียมไว้และดำเนินการเอง
