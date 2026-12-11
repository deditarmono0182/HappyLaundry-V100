import {useCallback,useEffect,useMemo,useState} from 'react'
import { loadPayerNames } from '../lib/payerNames'
import { amountMatches } from '../lib/amountSearch'
import type {FormEvent} from 'react'
import {Search} from 'lucide-react'
import {Modal} from './Modal'
import {useAuth} from '../lib/auth'
import {supabase} from '../lib/supabase'
import {formatIDR} from '../lib/format'
import {businessDateKey,businessDateTimeLabel} from '../lib/businessTime'

type Method='cash'|'qris'|'transfer'|'other'
const labels:Record<Method,string>={cash:'Tunai',qris:'QRIS',transfer:'Transfer',other:'Lainnya'}
const methods:Method[]=['cash','transfer','qris','other']
type Pay={id:string;order_id:string;amount:number;method:Method;created_at:string;created_by?:string|null}
type Req={id:string;payment_id:string;order_no:string;customer_name:string|null;amount:number;paid_at:string;old_method:Method;new_method:Method;reason:string;status:'pending'|'approved'|'rejected'|'stale';requester_name:string;requested_at:string;review_note:string|null}
type Info={order_no:string;customer_name:string}

export function PaymentMethodChange(){
 const {profile}=useAuth(),owner=profile?.role==='owner'
 const [pays,setPays]=useState<Pay[]>([]),[info,setInfo]=useState<Record<string,Info>>({}),[reqs,setReqs]=useState<Req[]>([])
 const [payerNames,setPayerNames]=useState<Record<string,string>>({})
 const [query,setQuery]=useState(''),[error,setError]=useState(''),[ok,setOk]=useState(''),[busy,setBusy]=useState(false)
 const [sel,setSel]=useState<Pay|null>(null),[next,setNext]=useState<Method>('cash'),[reason,setReason]=useState('')
 const load=useCallback(async()=>{
  const since=new Date(Date.now()-45*86400000).toISOString()
  const [p,r]=await Promise.all([
   supabase.from('v100_payments').select('id,order_id,amount,method,created_at,created_by').gte('created_at',since).order('created_at',{ascending:false}).limit(300),
   supabase.from('v113178_payment_method_requests').select('id,payment_id,order_no,customer_name,amount,paid_at,old_method,new_method,reason,status,requester_name,requested_at,review_note').order('requested_at',{ascending:false}).limit(50)
  ])
  if(p.error){setError(p.error.message);return}
  const list=(p.data as Pay[])||[]
  setPays(list)
  void loadPayerNames(list.map(x=>x.created_by)).then(setPayerNames)
  setReqs(r.error?[]:((r.data as Req[])||[]))
  if(r.error&&r.error.code!=='42P01'&&r.error.code!=='PGRST205')setError(r.error.message)
  const ids=Array.from(new Set(list.map(x=>x.order_id)))
  if(ids.length){
   const {data}=await supabase.from('v100_orders_view').select('id,order_no,customer_name').in('id',ids)
   const map:Record<string,Info>={}
   ;((data as {id:string;order_no:string;customer_name:string|null}[])||[]).forEach(o=>{map[o.id]={order_no:o.order_no,customer_name:o.customer_name||''}})
   setInfo(map)
  }
 },[])
 useEffect(()=>{void load()},[load])
 const pendingByPayment=useMemo(()=>new Set(reqs.filter(r=>r.status==='pending').map(r=>r.payment_id)),[reqs])
 const filtered=useMemo(()=>{const k=query.toLowerCase().trim();return pays.filter(x=>!k||`${info[x.order_id]?.order_no||''} ${info[x.order_id]?.customer_name||''} ${payerNames[x.created_by||'']||''}`.toLowerCase().includes(k)||amountMatches(query,x.amount)).slice(0,60)},[pays,info,query,payerNames])
 const pending=reqs.filter(r=>r.status==='pending')
 const decided=reqs.filter(r=>r.status!=='pending').slice(0,5)
 const open=(x:Pay)=>{setSel(x);setNext(methods.find(m=>m!==x.method)||'cash');setReason('');setError('');setOk('')}
 const done=async(text:string)=>{setOk(text);setSel(null);window.dispatchEvent(new Event('happylaundry-data-invalidated'));await load()}
 const submit=async(e:FormEvent)=>{
  e.preventDefault();if(!sel)return
  if(reason.trim().length<5){setError('Alasan minimal 5 karakter.');return}
  setBusy(true);setError('')
  const res=owner
   ?await supabase.rpc('v113178_change_payment_method',{p_payment_id:sel.id,p_new_method:next,p_reason:reason.trim()})
   :await supabase.rpc('v113178_request_payment_method_change',{p_request_id:crypto.randomUUID(),p_payment_id:sel.id,p_new_method:next,p_reason:reason.trim()})
  setBusy(false)
  if(res.error){setError(res.error.message.includes('Could not find the function')?'Jalankan SQL 098 terlebih dahulu.':res.error.message);return}
  await done(owner?'Metode pembayaran berhasil diubah.':'Pengajuan terkirim. Metode berubah setelah Owner menyetujui.')
 }
 const review=async(r:Req,approve:boolean)=>{
  const note=window.prompt(approve?'Catatan persetujuan (minimal 5 karakter):':'Alasan menolak (minimal 5 karakter):',approve?'Disetujui, metode sesuai kejadian.':'')
  if(note===null)return
  setBusy(true);setError('')
  const {error:err}=await supabase.rpc('v113178_review_payment_method_change',{p_request_id:r.id,p_approve:approve,p_review_note:note})
  setBusy(false)
  if(err){setError(err.message);return}
  await done(approve?'Pengajuan disetujui dan metode diubah.':'Pengajuan ditolak.')
 }
 const sameDay=sel?businessDateKey(sel.created_at).split('-').reverse().join('/'):''
 return <section className="panel data-panel payment-method-panel">
  <div className="toolbar"><div><b>Ubah Metode Pembayaran</b><small className="pm-sub">Koreksi metode yang salah pilih. Pembayaran 45 hari terakhir.</small></div></div>
  {error&&!sel&&<div className="error-box inline-message">{error}</div>}
  {ok&&<div className="success-box inline-message">{ok}</div>}
  {owner&&pending.length>0&&<div className="pm-requests">{pending.map(r=><article className="pm-request" key={r.id}>
   <div><b>{r.order_no}</b>{r.customer_name&&<span> • {r.customer_name}</span>}<small>{labels[r.old_method]} → {labels[r.new_method]} • {formatIDR(Number(r.amount))} • diajukan {r.requester_name}</small><small>Alasan: {r.reason}</small></div>
   <div className="pm-actions"><button type="button" className="secondary-button" disabled={busy} onClick={()=>void review(r,false)}>Tolak</button><button type="button" className="primary-button" disabled={busy} onClick={()=>void review(r,true)}>Setujui dan Ubah</button></div>
  </article>)}</div>}
  {!owner&&decided.length>0&&<div className="pm-requests">{decided.map(r=><article className="pm-request" key={r.id}><div><b>{r.order_no}</b><small>{labels[r.old_method]} → {labels[r.new_method]} • {r.status==='approved'?'Disetujui':r.status==='rejected'?'Ditolak':'Perlu diajukan ulang'}</small>{r.review_note&&<small>{r.review_note}</small>}</div></article>)}</div>}
  <div className="toolbar"><label className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari nota, pelanggan, atau penginput"/></label></div>
  <div className="table-wrap"><table><thead><tr><th>Nota</th><th>Pelanggan</th><th>Nominal</th><th>Tanggal Bayar</th><th>Metode</th><th/></tr></thead><tbody>
   {filtered.length===0&&<tr><td colSpan={6} className="table-empty">Tidak ada pembayaran.</td></tr>}
   {filtered.map(x=><tr key={x.id}><td><b>{info[x.order_id]?.order_no||'-'}</b></td><td>{info[x.order_id]?.customer_name||'-'}</td><td>{formatIDR(Number(x.amount))}</td><td>{businessDateTimeLabel(x.created_at)}{payerNames[x.created_by||'']&&<><br/><small>oleh {payerNames[x.created_by||'']}</small></>}</td><td>{labels[x.method]||x.method}</td>
    <td>{pendingByPayment.has(x.id)?<span className="pm-tag">Menunggu Owner</span>:<button type="button" className="small-primary" onClick={()=>open(x)}>{owner?'Ubah Metode':'Ajukan Ubah Metode'}</button>}</td></tr>)}
  </tbody></table></div>
  {sel&&<Modal title={`${owner?'Ubah':'Ajukan Ubah'} Metode ${info[sel.order_id]?.order_no||''}`} onClose={()=>setSel(null)}>
   <form className="modal-form" onSubmit={submit}>
    <div className="pm-info">Hanya metode yang berubah. Nominal, tanggal, dan saldo nota tetap.</div>
    <div className="payment-summary">
     <div><span>Pelanggan</span><b>{info[sel.order_id]?.customer_name||'-'}</b></div>
     <div><span>Nominal</span><b>{formatIDR(Number(sel.amount))}</b></div>
     <div><span>Metode saat ini</span><b>{labels[sel.method]}</b></div>
    </div>
    <div className="pm-choices" role="radiogroup" aria-label="Metode yang benar">{methods.filter(m=>m!==sel.method).map(m=><button type="button" key={m} role="radio" aria-checked={next===m} className={`pm-choice ${next===m?'active':''}`} onClick={()=>setNext(m)}>{labels[m]}</button>)}</div>
    <label>Alasan (minimal 5 karakter)<input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Contoh: Salah pilih metode, pelanggan bayar tunai"/></label>
    <div className="pm-warn">Dampak: {formatIDR(Number(sel.amount))} pindah dari {labels[sel.method]} ke {labels[next]} di Kas Harian dan Closing Harian tanggal {sameDay}.{!owner&&' Metode berubah setelah Owner menyetujui.'}</div>
    {error&&<div className="error-box">{error}</div>}
    <button className="primary-button" disabled={busy}>{busy?'Menyimpan...':owner?'Simpan Perubahan':'Kirim Pengajuan'}</button>
   </form>
  </Modal>}
 </section>
}
