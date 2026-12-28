import {rpc} from './productionClient'
import type {Certificate} from './placementCertificate'
export const myCertificate=(id?:string)=>rpc<Certificate|null>('student_certificate_my_v1',{p_id:id??null})
export const shareCertificate=(id:string)=>rpc<Certificate>('student_share_placement_certificate_public_v1',{p_id:id})
export const unshareCertificate=(id:string)=>rpc('student_unshare_placement_certificate_v1',{p_id:id})
export const verifyCertificate=(token:string)=>rpc<Certificate|null>('student_verify_placement_certificate_public_v1',{p_token:token})
export const publishCertificate=(id:string,enabled:boolean)=>rpc('student_certificate_publish_v1',{p_id:id,p_enabled:enabled})
