# OneLogin Shared Backend

ใช้ร่วมกันสำหรับ `../web` และ `../mobile` โค้ดอยู่ `../../shared/backend/src` และการทดสอบอยู่ `../../shared/backend/test` ไม่แยก business service ตาม client

```bash
npm --prefix ../../shared/backend ci
cp .env.example .env.local
# ตั้งค่าตาม runbook จากนั้น
npm run dev
```

ดู [API contract](../../docs/shared-api.md) และ [tenant setup](../../docs/final-poc-runbook.md) OneLogin API Number Matching ยังคืน hosted-required และ management token ไม่ถูกออกหรือ refresh โดย source ตัวอย่างนี้
