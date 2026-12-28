// Small original vector illustrations; no network requests or third-party image assets.
export function PlacementPicture({name}:{name:string}){
 const common={stroke:'#384c66',strokeWidth:4,strokeLinecap:'round' as const,strokeLinejoin:'round' as const}
 return <svg className="pl-picture" viewBox="0 0 240 150" role="img" aria-label="صورة السؤال" {...common}><rect x="2" y="2" width="236" height="146" rx="18" fill="#e9f4fc" stroke="none"/>
 {name==='apple'&&<><path d="M120 55C85 27 47 65 69 106C88 143 108 126 120 123C132 126 152 143 171 106C193 65 155 27 120 55Z" fill="#e84c55"/><path d="M120 54Q117 35 129 21" fill="none"/><path d="M125 37Q151 17 161 35Q140 52 125 37" fill="#4eac65"/></>}
 {name==='bicycle'&&<><circle cx="59" cy="101" r="30" fill="#fff"/><circle cx="182" cy="101" r="30" fill="#fff"/><path d="M59 101L94 58L132 101H59L113 101L164 55L182 101M94 58L84 41H103M164 55L158 40H176" fill="none" stroke="#1976d2" strokeWidth="6"/><circle cx="113" cy="101" r="8" fill="#364b63"/></>}
 {name==='umbrella'&&<><path d="M44 83A76 61 0 0 1 196 83Q172 64 145 83Q120 64 95 83Q68 64 44 83Z" fill="#7656c6"/><path d="M120 22V16M120 82V117Q120 135 136 135Q152 135 152 120" fill="none" strokeWidth="7"/><path d="M95 83Q95 29 120 22Q145 29 145 83" fill="none"/></>}
 {name==='clock'&&<><circle cx="120" cy="75" r="59" fill="#fff" stroke="#1976d2" strokeWidth="8"/>{[0,1,2,3,4,5,6,7,8,9,10,11].map(i=><path key={i} d="M120 28V35" transform={'rotate('+i*30+' 120 75)'} />)}<path d="M120 75V48M120 75L151 88" strokeWidth="6"/><circle cx="120" cy="75" r="4" fill="#384c66"/></>}
 {name==='scissors'&&<><path d="M78 103L174 26L122 96Z" fill="#c8d4de"/><path d="M162 103L66 26L118 96Z" fill="#c8d4de"/><circle cx="75" cy="110" r="22" fill="none" stroke="#df4755" strokeWidth="10"/><circle cx="165" cy="110" r="22" fill="none" stroke="#df4755" strokeWidth="10"/><circle cx="120" cy="78" r="5" fill="#384c66"/></>}
 {name==='lighthouse'&&<><path d="M14 127Q45 111 77 127T141 127T226 127V146H14Z" fill="#58a8cf" stroke="none"/><path d="M91 124L103 51H137L149 124Z" fill="#fff"/><path d="M100 69H140L144 89H96Z" fill="#dc4b54" stroke="none"/><path d="M88 51H152L120 22Z" fill="#dc4b54"/><path d="M108 51V30M132 51V30" stroke="#f9d165"/><path d="M91 37L40 24L40 50ZM149 37L200 24L200 50Z" fill="#f7db74" stroke="none"/><path d="M112 124V108H128V124" fill="#536780"/></>}
 </svg>
}
