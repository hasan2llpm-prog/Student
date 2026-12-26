import {createContext,useContext,type ReactNode} from 'react'
import './verified-badge.css'
export type VerificationFields={is_verified?:boolean|null;verification_color?:string|null;role?:string|null}
const Visibility=createContext(true)
export function VerificationBadgeProvider({enabled,children}:{enabled:boolean;children:ReactNode}){return <Visibility.Provider value={enabled}>{children}</Visibility.Provider>}
export function verificationColor(person?:VerificationFields|null){const c=person?.verification_color?.toLowerCase();return c==='orange'||c==='red'||c==='blue'?c:person?.role==='admin'?'orange':['teacher','instructor','professor'].includes(person?.role??'')?'red':'blue'}
// The shared seal uses eight rounded scallops, with the visual color fixed to blue.
export function VerificationSeal({size=16,label='شارة التوثيق'}:{size?:number;label?:string}){return <svg className="verified-badge verification-seal" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={label} fill="#1689e7"><path d="M8.67 3.96Q12 -.7 15.33 3.96Q20.98 3.02 20.04 8.67Q24.7 12 20.04 15.33Q20.98 20.98 15.33 20.04Q12 24.7 8.67 20.04Q3.02 20.98 3.96 15.33Q-.7 12 3.96 8.67Q3.02 3.02 8.67 3.96Z"/><path d="m7.5 12 3 3 6.1-6.1" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/></svg>}
export default function VerifiedBadge({person,size=16,visible=true}:{person?:VerificationFields|null;size?:number;visible?:boolean}){const enabled=useContext(Visibility);if(!enabled||!visible||person?.is_verified!==true)return null;return <VerificationSeal size={size} label="حساب موثّق"/>}
