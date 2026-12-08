# Onelogin Final Next.js POC

รัน npm ci และ npm run dev; เปิด http://localhost:3102 โดยต้องเริ่ม ../backend ด้วย

Web ใช้ Backend สำหรับ confidential OIDC Client Secret, SAML และ Shared MFA API browser ไม่เก็บ token ใน web storage ดู [runbook](../../docs/final-poc-runbook.md) สำหรับการตั้งค่า tenant และ HTTPS

Dashboard แสดงสถานะการตั้งค่าแยกจากผลตรวจรับ ไม่มี mock authentication mode และไม่แสดงว่าผ่าน TOR ก่อนมีหลักฐานจริง
