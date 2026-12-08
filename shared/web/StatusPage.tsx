'use client';

import Link from 'next/link';
import {useCallback, useEffect, useState} from 'react';

type Status = {
  provider: string; startedAt: string; uptimeSeconds: number;
  config: {oidc: boolean; saml: boolean; mfaApi: boolean; mobileApi: boolean; boundUsers: number; origin: string};
  sessions: {total: number; oidc: number; saml: number};
  pending: {logins: number; logouts: number; saml: number};
  mfa: {actions: {open: number; committed: number}; transactions: Record<string, number>; pushLimit: {max: number; windowSeconds: number; usersInWindow: number}};
  events: {at: string; event: string; status: string}[];
};

const uptime = (seconds: number) => `${Math.floor(seconds / 3600)} ชม. ${Math.floor(seconds % 3600 / 60)} นาที`;
const time = (iso: string) => new Date(iso).toLocaleTimeString('th-TH');

// Read-only view of the Shared Backend for demos: aggregate counts and sanitized audit events, refreshed every 5 s.
export default function StatusPage({provider}: {provider: string}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState('');
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/status', {cache: 'no-store'});
      if (response.status === 401) { setError('กรุณาเข้าสู่ระบบที่หน้าหลักก่อน'); setStatus(null); return; }
      if (!response.ok) { setError(`Backend ตอบ ${response.status}`); return; }
      setStatus(await response.json() as Status); setError(''); setUpdated(new Date().toLocaleTimeString('th-TH'));
    } catch { setError('เชื่อมต่อ Backend ไม่ได้'); }
  }, []);
  useEffect(() => {
    const first = setTimeout(load, 0), timer = setInterval(load, 5000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load]);
  const check = (ok: boolean, label: string) => <li key={label} className={ok ? 'ok' : 'wait'}><span aria-hidden="true">{ok ? '✓' : '•'}</span>{label}</li>;
  return <div className="workspace">
    <aside><Link className="brand" href="/">IDENTITY<span>PROOF OF CONCEPT</span></Link><p className="side-label">เมนู</p><Link href="/">← กลับหน้าหลัก</Link><a href="#overview">ภาพรวม</a><a href="#mfa">MFA</a><a href="#events">Audit log</a><div className="side-note">{provider}<br/><small>รีเฟรชอัตโนมัติทุก 5 วินาที</small></div></aside>
    <main className="status-page"><header><span>Identity Lab <b>/ {provider} / Backend status</b></span><span className="tag">{updated ? `อัปเดต ${updated}` : 'กำลังโหลด…'}</span></header>
      <section id="overview" className="section"><p className="eyebrow">SHARED BACKEND · READ ONLY</p><h1>Backend status</h1>
        <p className="muted">ข้อมูลอยู่ใน memory ของ Backend (ไม่มีฐานข้อมูล) restart แล้วจะเริ่มใหม่ทั้งหมด หน้านี้แสดงเฉพาะจำนวนรวมและ audit event ที่ไม่มี token, OTP, email หรือ ID</p>
        {error && <div role="status" className="notice error">{error}</div>}
        {status && <div className="stat-grid">
          <article><label>Backend</label><strong>ทำงานอยู่</strong><small>uptime {uptime(status.uptimeSeconds)} · เริ่ม {time(status.startedAt)}</small></article>
          <article><label>Session ที่ใช้งาน</label><strong>{status.sessions.total}</strong><small>OIDC {status.sessions.oidc} · SAML {status.sessions.saml}</small></article>
          <article><label>รอ callback</label><strong>{status.pending.logins + status.pending.saml + status.pending.logouts}</strong><small>login {status.pending.logins} · SAML {status.pending.saml} · logout {status.pending.logouts}</small></article>
          <article><label>Protected action</label><strong>{status.mfa.actions.committed}</strong><small>commit แล้ว · ค้างอยู่ {status.mfa.actions.open}</small></article>
        </div>}
        {status && <div className="status-card"><h3>การตั้งค่า</h3><ul className="checks">
          {check(status.config.oidc, 'Web OIDC (Client Secret)')}{check(status.config.saml, 'SAML (HTTPS + IdP certificate)')}{check(status.config.mfaApi, 'Shared MFA API (management token)')}{check(status.config.mobileApi, 'Mobile API (access token audience)')}{check(status.config.boundUsers > 0, `ผูกผู้ใช้แล้ว ${status.config.boundUsers} รายการ`)}
        </ul><p className="fine">Origin: {status.config.origin}</p></div>}
      </section>
      {status && <section id="mfa" className="section"><p className="eyebrow">MFA</p><h2>รายการ MFA ตามสถานะ</h2>
        <div className="table-wrap"><table><thead><tr><th>วิธี</th><th>สถานะ</th><th>จำนวน</th></tr></thead><tbody>
          {Object.entries(status.mfa.transactions).length ? Object.entries(status.mfa.transactions).map(([key, count]) => { const [method, state] = key.split(':'); return <tr key={key}><td>{method}</td><td><span className={`pill ${state!.toLowerCase()}`}>{state}</span></td><td>{count}</td></tr>; }) : <tr><td colSpan={3}>ยังไม่มีรายการตั้งแต่ Backend เริ่มทำงาน</td></tr>}
        </tbody></table></div>
        <p className="muted">จำกัด Push {status.mfa.pushLimit.max} ครั้งต่อ {Math.round(status.mfa.pushLimit.windowSeconds / 60)} นาทีต่อผู้ใช้ · ผู้ใช้ที่อยู่ในช่วงจำกัดตอนนี้ {status.mfa.pushLimit.usersInWindow} คน</p>
      </section>}
      {status && <section id="events" className="section"><p className="eyebrow">AUDIT LOG · ล่าสุด 50 รายการ</p><h2>เหตุการณ์ล่าสุด</h2>
        <div className="table-wrap"><table><thead><tr><th>เวลา</th><th>Event</th><th>รายละเอียด</th></tr></thead><tbody>
          {status.events.length ? status.events.map((e, i) => <tr key={`${e.at}-${i}`}><td>{time(e.at)}</td><td><code>{e.event}</code></td><td className="event-status">{e.status}</td></tr>) : <tr><td colSpan={3}>ยังไม่มีเหตุการณ์</td></tr>}
        </tbody></table></div>
      </section>}
      <footer>{provider} · Backend status (read-only)</footer>
    </main>
  </div>;
}
