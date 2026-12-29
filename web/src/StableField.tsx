import {forwardRef,useCallback,useLayoutEffect,useRef,type ChangeEvent,type FormEvent,type CompositionEvent,type InputHTMLAttributes,type TextareaHTMLAttributes,type ForwardedRef} from 'react'

// Android IMEs may emit native input events before React's synthetic change
// event (and sometimes never emit the latter). Keep the live DOM buffer
// uncontrolled, notify state on input, and only write deliberate state changes.
// No global event interception, storage or logging of typed text/passwords.
type TextField=HTMLInputElement|HTMLTextAreaElement
type Props<E extends TextField>={value?:string|number|readonly string[];defaultValue?:string|number|readonly string[];onInput?:(e:FormEvent<E>)=>void;onChange?:(e:ChangeEvent<E>)=>void;onCompositionStart?:(e:CompositionEvent<E>)=>void;onCompositionEnd?:(e:CompositionEvent<E>)=>void}
function useStableField<E extends TextField>(p:Props<E>,forwarded:ForwardedRef<E>){
 const el=useRef<E|null>(null),composing=useRef(false),lastEvent=useRef<Event|null>(null),reported=useRef(''),lastNode=useRef<E|null>(null);
 const controlled=p.value!==undefined,initial=useRef(p.value??p.defaultValue),previous=useRef(p.value);
 const connect=useCallback((node:E|null)=>{el.current=node;if(node&&node!==lastNode.current){lastNode.current=node;reported.current=node.value;}if(typeof forwarded==='function')forwarded(node);else if(forwarded)forwarded.current=node},[forwarded]);
 useLayoutEffect(()=>{
   // Realtime and timer-driven renders with unchanged model values must not
   // replace an in-flight keyboard composition or move the caret.
   const changed=!Object.is(previous.current,p.value);previous.current=p.value;
   if(!controlled||!changed||composing.current||!el.current)return;
   const next=String(p.value??'');
   if(el.current.value!==next)el.current.value=next;
   reported.current=next;
 },[controlled,p.value]);
 // Some Android keyboards (especially Arabic inline composition) update the
 // DOM after compositionupdate/beforeinput and omit the first input event.
 // Reconcile only this focused field, once the native edit is applied; never
 // infer text from composition data or reset the active composing buffer.
 useLayoutEffect(()=>{
   const node=el.current;if(!node)return;
   let frame=0,timer=0;
   const stop=()=>{if(frame)window.clearTimeout(frame);if(timer)window.clearTimeout(timer);frame=timer=0};
   const reconcile=()=>{
     if(node!==el.current||node!==node.ownerDocument.activeElement||node.value===reported.current)return;
     // Route the changed buffer through the usual React onInput handler.
     // Native input/change that already notified React suppresses this fallback.
     node.dispatchEvent(new Event('input',{bubbles:true}));
   };
   const schedule=()=>{
     stop();frame=window.setTimeout(()=>{frame=0;reconcile()},0);
     timer=window.setTimeout(()=>{timer=0;reconcile()},80);
   };
   const start=()=>{composing.current=true;schedule()};
   const end=()=>{composing.current=false;schedule()};
   const events=['compositionupdate','beforeinput','input','keyup'] as const;
   events.forEach(event=>node.addEventListener(event,schedule));
   node.addEventListener('compositionstart',start);node.addEventListener('compositionend',end);
   node.addEventListener('blur',stop);
   return()=>{stop();events.forEach(event=>node.removeEventListener(event,schedule));node.removeEventListener('compositionstart',start);node.removeEventListener('compositionend',end);node.removeEventListener('blur',stop)};
 },[]);
 function notify(e:FormEvent<E>){
   if(lastEvent.current===e.nativeEvent)return;lastEvent.current=e.nativeEvent;reported.current=e.currentTarget.value;
   if(p.onInput)p.onInput(e);
   else p.onChange?.(e as ChangeEvent<E>);
 }
 return {ref:connect,defaultValue:initial.current,
   onInput(e:FormEvent<E>){if(typeof InputEvent!=='undefined'&&e.nativeEvent instanceof InputEvent)composing.current=e.nativeEvent.isComposing;notify(e)},
   onChange(e:ChangeEvent<E>){if(!p.onInput&&e.nativeEvent.type!=='input')notify(e)},
   onCompositionStart(e:CompositionEvent<E>){composing.current=true;p.onCompositionStart?.(e)},
   onCompositionEnd(e:CompositionEvent<E>){composing.current=false;
     p.onCompositionEnd?.(e);
     // Some keyboards commit a final candidate without a separate input.
     if(e.currentTarget.value!==reported.current)notify(e);
   }
 }
}
export const StableInput=forwardRef<HTMLInputElement,InputHTMLAttributes<HTMLInputElement>>(function StableInput({value,defaultValue,onInput,onChange,onCompositionStart,onCompositionEnd,...rest},ref){
 const live=useStableField({value,defaultValue,onInput,onChange,onCompositionStart,onCompositionEnd},ref);
 return <input {...rest} {...live}/>;
});
export const StableTextarea=forwardRef<HTMLTextAreaElement,TextareaHTMLAttributes<HTMLTextAreaElement>>(function StableTextarea({value,defaultValue,onInput,onChange,onCompositionStart,onCompositionEnd,...rest},ref){
 const live=useStableField({value,defaultValue,onInput,onChange,onCompositionStart,onCompositionEnd},ref);
 return <textarea {...rest} {...live}/>;
});
