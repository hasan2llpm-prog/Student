import {X} from 'lucide-react'

/** Shared compact RTL title for menus that previously lacked a close control. */
export default function StudentPopupHeading({title,onClose}:{title:string;onClose:()=>void}){
 return <header className="student-popup-heading"><strong>{title}</strong><button type="button" aria-label="إغلاق" onClick={onClose}><X size={20}/></button></header>
}
