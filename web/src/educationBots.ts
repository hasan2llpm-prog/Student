/** Reserved server-issued account namespace; always show an explicit bot identity. */
export function isEducationalBot(person:{username?:string|null;full_name?:string|null}|null|undefined){
 return Boolean(person&&/^studentbot_(0[1-9]|[1-4][0-9]|50)$/i.test(person.username||'')&&person.full_name?.startsWith('بوت تعليمي • '))
}
