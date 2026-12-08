import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, AppState, Pressable, ScrollView, StatusBar, StyleSheet, Text, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {appConfig} from './src/config/appConfig';
import {getConfigIssues, oidcConfig} from './src/config/oidc';
import {endOidcSession, signInWithOidc} from './src/auth/oidcAuth';
import {inspectToken, maskToken, type TokenView} from './src/auth/tokenInspector';
import {clearSession, isExpired, loadSession, saveSession} from './src/storage/sessionStorage';
import type {StoredSession} from './src/types/auth';

const copy = {
  title: 'เข้าสู่ระบบด้วย ' + appConfig.label, lead: 'React Native · OIDC Authorization Code + PKCE ผ่าน System Browser',
  login: `เข้าสู่ระบบด้วย ${appConfig.label}`,
  policy: 'วิธียืนยันตัวตน (Password, Passwordless, PIN/Biometrics, Push + Number Matching) เป็นไปตาม policy ของ IdP',
  tokenNote: 'แสดงเฉพาะ token ที่ปิดบังและ claim ที่อนุญาต token จริงเก็บใน Keychain / Keystore เท่านั้น',
};

export default function App() {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('พร้อมเข้าสู่ระบบ');
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    loadSession().then(value => { if (active) { setSession(value); setRestoring(false); } }).catch(() => { if (active) { setRestoring(false); setMessage('อ่าน Secure Storage ไม่สำเร็จ'); } });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const expire = (text: string) => { clearSession().catch(() => setMessage('ล้าง Secure Storage ไม่สำเร็จ')); setSession(null); setMessage(text); };
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && session && isExpired(session.accessTokenExpirationDate)) { expire('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่'); }
    });
    const timer = setInterval(() => { if (session && isExpired(session.accessTokenExpirationDate)) { expire('Session หมดอายุ'); } }, 5000);
    return () => { listener.remove(); clearInterval(timer); };
  }, [session]);
  async function perform(action: () => Promise<void>) {
    if (lock.current) { return; }
    lock.current = true; setBusy(true);
    try { await action(); } catch { setMessage('เข้าสู่ระบบไม่สำเร็จหรือถูกยกเลิก กรุณาลองใหม่'); } finally { lock.current = false; setBusy(false); }
  }
  async function login() {
    const issues = getConfigIssues(oidcConfig);
    if (issues.length) { setMessage(issues.join('\n')); return; }
    // Always a fresh IdP sign-in so every demo shows the MFA / passwordless prompts configured in the policy.
    const next = await signInWithOidc(true); await saveSession(next); setSession(next);
    setMessage('เข้าสู่ระบบสำเร็จ');
  }
  async function logout(current: StoredSession) {
    try { await endOidcSession(current.idToken); } finally { await clearSession(); setSession(null); setMessage('ออกจากระบบแล้ว'); }
  }
  const button = (label: string, onPress: () => Promise<void>, disabled = false) => <Pressable accessibilityRole="button" disabled={busy || disabled} onPress={() => perform(onPress)} style={[styles.button, (busy || disabled) && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
  const tokenCard = (title: string, view: TokenView) => <View style={styles.card}>
    <Text style={styles.heading}>{title}</Text>
    <Text style={styles.mono}>{view.masked}</Text>
    {view.format === 'opaque' && <Text style={styles.body}>Opaque token (ไม่ใช่ JWT)</Text>}
    {view.claims.map(([name, value]) => <View key={name} style={styles.row}><Text style={styles.claim}>{name}</Text><Text style={styles.value}>{value}</Text></View>)}
  </View>;
  return <SafeAreaProvider><StatusBar barStyle="light-content"/><SafeAreaView style={styles.safe} edges={['top', 'bottom']}><ScrollView contentContainerStyle={styles.screen}>
    <View style={styles.header}><Text style={styles.eyebrow}>{appConfig.label.toUpperCase()} / FINAL POC</Text><Text style={styles.title}>{session ? 'เข้าสู่ระบบแล้ว' : copy.title}</Text><Text style={styles.lead}>{copy.lead}</Text></View>
    <View accessibilityRole="alert" style={[styles.notice, session && styles.success]}><Text style={styles.body}>{message}</Text></View>
    {(busy || restoring) && <ActivityIndicator color="#ee762a"/>}
    {!session ? <View style={styles.card}>{button(copy.login, login, restoring)}<Text style={styles.body}>{copy.policy}</Text></View> : <>
      <View style={styles.card}>
        <Text style={styles.heading}>SESSION ACTIVE</Text>
        <View style={styles.row}><Text style={styles.claim}>หมดอายุ</Text><Text style={styles.value}>{new Date(session.accessTokenExpirationDate).toLocaleString('th-TH')}</Text></View>
        <View style={styles.row}><Text style={styles.claim}>token type</Text><Text style={styles.value}>{session.tokenType}</Text></View>
        <View style={styles.row}><Text style={styles.claim}>scopes</Text><Text style={styles.value}>{session.scopes.join(' ')}</Text></View>
        <View style={styles.row}><Text style={styles.claim}>refresh token</Text><Text style={styles.value}>{session.refreshToken ? maskToken(session.refreshToken) : 'ไม่มี'}</Text></View>
        {button('ออกจากระบบ', () => logout(session))}
      </View>
      {tokenCard('ID Token', inspectToken(session.idToken))}
      {tokenCard('Access Token', inspectToken(session.accessToken))}
      <Text style={styles.footer}>{copy.tokenNote}</Text>
    </>}
  </ScrollView></SafeAreaView></SafeAreaProvider>;
}
const styles = StyleSheet.create({
  safe: {flex: 1, backgroundColor: '#0b293c'}, screen: {padding: 20, gap: 16, backgroundColor: '#f3f6f8', flexGrow: 1},
  header: {backgroundColor: '#0b293c', padding: 25, borderRadius: 20}, eyebrow: {color: '#7fb2cc', letterSpacing: 2, fontSize: 11, fontWeight: '800'},
  title: {fontSize: 28, lineHeight: 38, color: '#fff', fontWeight: '800', marginVertical: 12}, lead: {color: '#a4bfcc', lineHeight: 22, fontSize: 13},
  notice: {backgroundColor: '#fff2e4', borderRadius: 10, padding: 15, borderLeftWidth: 4, borderLeftColor: '#f07a2e'}, success: {backgroundColor: '#edf8f2', borderLeftColor: '#3aa776'},
  body: {fontSize: 13, lineHeight: 21, color: '#526f80'}, card: {backgroundColor: '#fff', padding: 20, borderRadius: 16, gap: 10, borderColor: '#e0e8ed', borderWidth: 1},
  heading: {color: '#17394e', fontSize: 17, fontWeight: '800'}, button: {padding: 16, backgroundColor: '#ed772a', borderRadius: 10}, buttonText: {color: '#fff', textAlign: 'center', fontWeight: '800', fontSize: 15},
  disabled: {opacity: 0.45}, mono: {fontFamily: 'Menlo', fontSize: 12, color: '#1f4a62', backgroundColor: '#eef3f6', padding: 10, borderRadius: 8},
  row: {flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderTopColor: '#edf1f4', borderTopWidth: 1, paddingTop: 8},
  claim: {color: '#7a91a1', fontSize: 12, fontWeight: '700', minWidth: 90}, value: {color: '#17394e', fontSize: 12, flexShrink: 1, textAlign: 'right'},
  footer: {color: '#8aa0ae', fontSize: 11, lineHeight: 18, textAlign: 'center'},
});
