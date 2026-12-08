# Onelogin Final React Native POC

ใช้ OIDC Authorization Code + PKCE ผ่าน system browser และ secure storage; เรียก Shared Backend ด้วย API access token ไม่มี Client Secret

ตั้งค่า public placeholders ใน src/config/appConfig.ts แล้วใช้ npm ci, npm run validate และ npm run ios / npm run android จากโฟลเดอร์นี้ ต้องตั้ง API audience/scope ให้ token ตรวจได้ที่ Backend ก่อนใช้ MFA API

ดู [runbook](../../docs/final-poc-runbook.md) สำหรับ Native callback, Passwordless, สองอุปกรณ์, toolchain และข้อจำกัด ผล live tenant ของชุด final ผ่านการตรวจรับแล้ว
