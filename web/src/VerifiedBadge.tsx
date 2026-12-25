import {createContext,useContext,type ReactNode} from 'react'
import './verified-badge.css'
export type VerificationFields={is_verified?:boolean|null;verification_color?:string|null;role?:string|null}
const Visibility=createContext(true)
export function VerificationBadgeProvider({enabled,children}:{enabled:boolean;children:ReactNode}){return <Visibility.Provider value={enabled}>{children}</Visibility.Provider>}
const shades={orange:'#e98210',red:'#dc3b47',blue:'#1688db'} as const
export function verificationColor(person?:VerificationFields|null){const c=person?.verification_color?.toLowerCase();return c==='orange'||c==='red'||c==='blue'?c:person?.role==='admin'?'orange':['teacher','instructor','professor'].includes(person?.role??'')?'red':'blue'}
export default function VerifiedBadge({person,size=16}:{person?:VerificationFields|null;size?:number}){const enabled=useContext(Visibility);if(!enabled||person?.is_verified!==true)return null;const color=verificationColor(person);return <svg className="verified-badge" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="حساب موثّق" fill={shades[color]}><path d="M12 1.5 15 4l3.9-.1 1.1 3.8 3.2 2.4-1.5 3.7.8 3.9-3.7 1.6-2.1 3.4-4-1-3.9 1-2.1-3.4L3 17.7l.8-3.9L2.3 10.1l3.2-2.4 1.1-3.8L10.5 4z"/><path d="m7.7 12 2.8 2.8 5.9-6" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinejoin="round" strokeLinecap="round"/></svg>}
