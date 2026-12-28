// Run with: node --experimental-strip-types scripts/test-chat-scroll.mjs
import assert from 'node:assert/strict'
import {chatNearNewest,scrollToNewest,captureChatAnchor,restoreChatAnchor,centerChatMessage} from '../src/chatScroll.ts'
let writes=0,top=600,height=1000,viewport=400
const offsets=new Map([['msg-old',200],['msg-visible',600],['msg-latest',920]])
const rows=[...offsets.keys()].map(id=>({id,getBoundingClientRect(){return {top:offsets.get(id)-top,bottom:offsets.get(id)-top+80,height:80}}}))
const stream={get scrollTop(){return top},set scrollTop(n){writes++;top=n},get clientHeight(){return viewport},get scrollHeight(){return height},children:rows,ownerDocument:{getElementById:id=>rows.find(row=>row.id===id)},contains:row=>rows.includes(row),getBoundingClientRect:()=>({top:0})}
assert.equal(chatNearNewest(stream),true)
scrollToNewest(stream)
assert.equal(writes,0,'do not restart scroll when already pinned')
viewport=200
scrollToNewest(stream)
assert.equal(top,800,'IME viewport change keeps newest message visible')
height+=90
scrollToNewest(stream)
assert.equal(top,890,'optimistic message commit immediately pins bottom')
scrollToNewest(stream)
assert.equal(writes,2,'ack/re-render with unchanged geometry does not scroll again')
top=600
assert.equal(chatNearNewest(stream),false,'older-history reader is not following newest')
const anchor=captureChatAnchor(stream,'conversation')
assert.equal(anchor.id,'msg-visible')
height+=300
for(const [id,offset] of offsets)offsets.set(id,offset+300)
restoreChatAnchor(stream,anchor)
assert.equal(top,900,'prepend restores same visible message at same offset')
assert.equal(rows[1].getBoundingClientRect().top,0)
assert.equal(centerChatMessage(stream,'old'),true)
assert.equal(top,440,'jumped to older quoted message without scrolling page')
assert.equal(centerChatMessage(stream,'does-not-exist'),false)
assert.equal(top,440)
scrollToNewest(stream)
assert.equal(top,1190,'explicit composer tap jumps quickly back to last message')
console.log('Chat scroll regression passed: IME, send, idempotent acknowledgements, reading history, prepend anchor, quoted message, explicit composer focus')
