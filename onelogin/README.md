# OneLogin Final POC

ตัวอย่างใหม่ตาม PDF หน้า 21–23: `web/` เป็น Next.js, `mobile/` เป็น React Native และ `backend/` เริ่ม Backend กลางของสองช่องทาง โดยใช้ provider adapter ใน `../shared/backend/`

เริ่มตาม [README กลาง](../README.md) และ [runbook](../docs/final-poc-runbook.md) Web ใช้ localhost:3102, Backend ใช้ loopback:4102; callback native คือ `com.example.finalpoc.onelogin:/oauth/callback`

ต้องสร้าง confidential Web client และ Native PKCE client แยกกัน OneLogin Primary อ่าน `default` จาก enrolled devices ให้ผู้มีสิทธิ์ตั้งค่าที่ provider แล้วโหลดใหม่

ข้อจำกัดสำคัญ: Protect direct OTP endpoint/verb และ response ต้องยืนยันกับ tenant ก่อนเปิด MFA_API_ENABLED; Number Matching ใน custom API ยังปิด ใช้ Hosted Login ตาม policy จนได้ challenge schema ที่รับรอง ไม่สร้างเลขเอง Management access token มีอายุและต้องเตรียมผ่านกระบวนการของทีม Mobile API adapter ต้องการ JWT access token ของ API audience; หาก tenant ออก opaque token ต้องเพิ่ม verified introspection ก่อน

ผลตรวจรับชุดนี้ผ่านทั้ง 19 ข้อ (PASS) ดู [ตารางข้อกำหนด](../docs/requirements-matrix.csv) และ [checklist](../docs/test-evidence/final-live-checklist.csv)

Mobile config: คัดลอก `mobile/src/config/appConfig.example.ts` เป็น `mobile/src/config/appConfig.ts` (ไฟล์นี้ไม่อยู่ใน git) แล้วใส่ issuer, client ID และ API Resource Identifier ของ native app ใน tenant ของคุณ
