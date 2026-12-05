import {forwardRef,useEffect,useImperativeHandle,useRef,useState,type PointerEvent as RPointerEvent} from 'react'

export type SignaturePadHandle={clear:()=>void;toDataUrl:()=>string}
type Props={onChange?:(hasInk:boolean)=>void}

export const SignaturePad=forwardRef<SignaturePadHandle,Props>(function SignaturePad({onChange},ref){
  const wrap=useRef<HTMLDivElement|null>(null),canvas=useRef<HTMLCanvasElement|null>(null)
  const drawing=useRef(false),ink=useRef(false)
  const [has,setHas]=useState(false)
  const context=()=>canvas.current?.getContext('2d')||null
  const setup=()=>{
    const c=canvas.current,w=wrap.current;if(!c||!w)return
    const rect=w.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2)
    c.width=Math.max(1,Math.round(rect.width*dpr));c.height=Math.max(1,Math.round(rect.height*dpr))
    const ctx=c.getContext('2d');if(!ctx)return
    ctx.scale(dpr,dpr);ctx.lineWidth=2.6;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#1f3f7a'
    ink.current=false;setHas(false);onChange?.(false)
  }
  useEffect(()=>{setup()},[])
  const point=(e:RPointerEvent)=>{const r=canvas.current!.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top}}
  const down=(e:RPointerEvent)=>{const ctx=context();if(!ctx)return;drawing.current=true;canvas.current?.setPointerCapture(e.pointerId);const p=point(e);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x+0.1,p.y+0.1);ctx.stroke();if(!ink.current){ink.current=true;setHas(true);onChange?.(true)}}
  const move=(e:RPointerEvent)=>{if(!drawing.current)return;const ctx=context();if(!ctx)return;const p=point(e);ctx.lineTo(p.x,p.y);ctx.stroke()}
  const up=()=>{drawing.current=false}
  useImperativeHandle(ref,()=>({
    clear:setup,
    toDataUrl:()=>ink.current&&canvas.current?canvas.current.toDataURL('image/png'):''
  }))
  return <div ref={wrap} className={`signature-pad${has?' has-ink':''}`}>
    <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Kotak tanda tangan"/>
    {!has&&<span className="signature-pad-hint">Tanda tangan di sini</span>}
  </div>
})
