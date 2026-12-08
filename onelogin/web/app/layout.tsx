import type {Metadata} from "next";
import "./globals.css";
export const metadata: Metadata = {title: "OneLogin | Final POC", description: "Web / Mobile authentication POC ตาม TOR final หน้า 21–23"};
export default function Layout({children}: {children: React.ReactNode}) { return <html lang="th"><body>{children}</body></html>; }
