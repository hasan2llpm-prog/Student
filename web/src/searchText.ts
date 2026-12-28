// Search display text without changing saved account names or exact login identifiers.
// Match the server's normalization: compatibility forms, Arabic diacritics,
// tatweel, bidi controls, alef/ya variants, ta marbuta and Persian letters/digits.
const marks=/[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu
const variants:Record<string,string>={'أ':'ا','إ':'ا','آ':'ا','ٱ':'ا','ى':'ي','ی':'ي','ک':'ك','ة':'ه'}
export function normalizeSearch(value:string|null|undefined){return (value??'').normalize('NFKC').replace(marks,'').replace(/[أإآٱىیکة]/gu,c=>variants[c]).replace(/[٠-٩۰-۹]/gu,c=>String(c.charCodeAt(0)-(c<='٩'?0x660:0x6f0))).toLowerCase().replace(/\s+/gu,' ').trim().replace(/^@+/u,'').trim()}
export function matchesSearch(query:string,...fields:(string|null|undefined)[]){const q=normalizeSearch(query);return !q||normalizeSearch(fields.map(x=>x??'').join(' ')).includes(q)}
// Same ordering as the database for cached/offline matches.
export function searchRank(query:string,username:string|null|undefined,name:string|null|undefined){const q=normalizeSearch(query),u=normalizeSearch(username),n=normalizeSearch(name);return !q||u===q?0:u.startsWith(q)?1:n.startsWith(q)||n.includes(' '+q)?2:u.includes(q)||n.includes(q)?3:4}
