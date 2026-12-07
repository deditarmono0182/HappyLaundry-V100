import {useCallback,useEffect,useMemo,useRef,useState,type FormEvent} from 'react'
import {Modal} from './Modal'
import {supabase} from '../lib/supabase'
import {formatRupiah} from '../lib/format'
import {businessDateTimeLabel} from '../lib/businessTime'

type Loan={id:string;employee_id:string;amount:number;remaining_amount:number;note:string|null;issued_at:string;cancelled_at:string|null}
type Employee={id:string;name:string}
type Request={id:string;cash_advance_id:string;employee_id:string;employee_name:string;amount:number;remaining_amount:number;note:string|null;reason:string;status:'pending'|'approved'|'rejected'|'stale';requester_name:string;requested_at:string;reviewer_name:string|null;reviewed_at:string|null;review_note:string|null}
const labels={pending:'Menunggu Owner',approved:'Disetujui',rejected:'Ditolak',stale:'Perlu diajukan ulang'}

// Pengajuan pembatalan kasbon oleh Keuangan. Hanya Owner yang memutuskan.
// Saat disetujui, server memakai fungsi pembatalan kasbon Owner yang sudah ada.
export function CashAdvanceCancelRequests({loans,employees,isOwner,onChanged,initialShowAll=false,focusRequestId}:{loans:Loan[];employees:Employee[];isOwner:boolean;onChanged:()=>Promise<void>;initialShowAll?:boolean;focusRequestId?:string}){
 const [requests,setRequests]=useState<Request[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[success,setSuccess]=useState('')
 const [selected,setSelected]=useState(''),[all,setAll]=useState(initialShowAll),[target,setTarget]=useState<Loan|null>(null),[review,setReview]=useState<Request|null>(null)
 const [reason,setReason]=useState(''),[decision,setDecision]=useState(''),[busy,setBusy]=useState(false)
 const pending=useRef(false),retry=useRef<{key:string;id:string}|null>(null),sequence=useRef(0)
 const load=useCallback(async()=>{
  const seq=++sequence.current;setLoading(true);setError('')
  try{
   const rows:Request[]=[]
   for(let offset=0;;offset+=100){
    const r=await supabase.from('v113176_cash_advance_cancel_requests').select('*').order('requested_at',{ascending:false}).order('id',{ascending:true}).range(offset,offset+99)
    if(r.error)throw new Error(r.error.message)
    const page=(r.data||[]) as Request[];rows.push(...page);if(page.length<100)break
   }
   if(seq===sequence.current)setRequests(rows)
  }catch(e){if(seq===sequence.current){setRequests([]);setError(`Pengajuan belum dapat dimuat. Pastikan SQL 096 sudah dijalankan. ${e instanceof Error?e.message:String(e)}`)}}
  finally{if(seq===sequence.current)setLoading(false)}
 },[])
 useEffect(()=>{void load();return()=>{++sequence.current}},[load])
 useEffect(()=>{
  if(!loading&&focusRequestId){
   const row=Array.from(document.querySelectorAll<HTMLElement>('[data-request-id]')).find(e=>e.dataset.requestId===focusRequestId)
   row?.scrollIntoView?.({block:'center',inline:'nearest',behavior:'smooth'})
  }
 },[loading,focusRequestId])
 // Hanya kasbon yang belum dipotong/dibayar dan belum punya pengajuan menunggu.
 const choices=useMemo(()=>loans.filter(l=>!l.cancelled_at&&Number(l.remaining_amount)===Number(l.amount)),[loans])
 const loan=choices.find(l=>l.id===selected)
 const hasPending=!!loan&&requests.some(r=>r.cash_advance_id===loan.id&&r.status==='pending')
 const shown=requests.filter(r=>all||r.status==='pending')
 const name=(id:string)=>employees.find(e=>e.id===id)?.name||'Karyawan'
 const open=()=>{if(!loan)return;retry.current=null;setTarget({...loan});setReason('');setError('');setSuccess('')}
 const send=async(event:FormEvent)=>{
  event.preventDefault();if(!target||pending.current)return
  const text=reason.trim()
  if(text.length<5){setError('Alasan minimal 5 karakter.');return}
  const key=JSON.stringify([target.id,text]);if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()}
  pending.current=true;setBusy(true);setError('');setSuccess('')
  try{
   const r=await supabase.rpc('v113176_request_cash_advance_cancel',{p_request_id:retry.current.id,p_cash_advance_id:target.id,p_reason:text})
   if(r.error)throw new Error(r.error.message)
   setTarget(null);setSelected('');setSuccess('Pengajuan terkirim. Saldo kasbon dan Kas Harian belum berubah; menunggu keputusan Owner.');await load()
  }catch(e){setError(e instanceof Error?e.message:'Pengajuan belum dapat dikonfirmasi. Muat ulang riwayat sebelum mencoba lagi.')}
  finally{pending.current=false;setBusy(false)}
 }
 const decide=async(approve:boolean)=>{
  if(!review||!isOwner||pending.current)return
  if(decision.trim().length<5){setError('Catatan keputusan minimal 5 karakter.');return}
  pending.current=true;setBusy(true);setError('');setSuccess('')
  try{
   const r=await supabase.rpc('v113176_review_cash_advance_cancel',{p_request_id:review.id,p_approve:approve,p_review_note:decision.trim()})
   if(r.error)throw new Error(r.error.message)
   const result=r.data as Request
   setReview(null);setDecision('');setSuccess(result.status==='stale'?'Data kasbon sudah berubah. Pengajuan ditandai perlu diajukan ulang.':result.status==='approved'?'Pembatalan disetujui. Kasbon sudah dibatalkan.':'Pengajuan ditolak. Kasbon tidak berubah.')
   await load();await onChanged()
  }catch(e){setError(e instanceof Error?e.message:'Keputusan belum dapat dikonfirmasi. Muat ulang riwayat sebelum mencoba lagi.')}
  finally{pending.current=false;setBusy(false)}
 }
 return <section className="panel" id="cancel-requests" style={{padding:16,marginTop:16}}>
  <h3>Pengajuan Batal Kasbon</h3>
  <p>Pembatalan kasbon harus disetujui Owner. Hanya kasbon yang belum dipotong dan belum dibayar yang bisa diajukan. Pengajuan tidak mengubah saldo atau Kas Harian.</p>
  <div className="cash-correction-request-tools">
   <select aria-label="Pilih kasbon yang dibatalkan" value={loan?selected:''} onChange={e=>setSelected(e.target.value)} disabled={loading||!!error||busy}>
    <option value="">Pilih catatan kasbon...</option>
    {choices.map(l=><option key={l.id} value={l.id}>{name(l.employee_id)} • {businessDateTimeLabel(l.issued_at)} • {formatRupiah(Number(l.amount))}</option>)}
   </select>
   <button className="secondary-button" disabled={!loan||loading||!!error||busy||hasPending} onClick={open}>Ajukan Batal Kasbon</button>
   <button className="secondary-button" disabled={busy||loading} onClick={()=>void load()}>Muat Ulang Pengajuan</button>
   <label><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> Tampilkan riwayat keputusan</label>
  </div>
  {loan&&hasPending&&<div className="info-box">Kasbon ini sudah memiliki pengajuan batal yang menunggu Owner.</div>}
  {!loading&&!error&&!choices.length&&<p className="hint">Tidak ada kasbon yang memenuhi syarat. Kasbon yang sudah dipotong atau dibayar dikoreksi lewat Pengajuan Koreksi Kasbon.</p>}
  {loading&&<p role="status">Memuat pengajuan...</p>}{error&&<div className="error-box" role="alert">{error}</div>}{success&&<div className="success-box" role="status">{success}</div>}
  <div className="table-wrap"><table><thead><tr><th>Tanggal / Pengaju</th><th>Karyawan</th><th>Nominal</th><th>Alasan</th><th>Status / Keputusan</th>{isOwner&&<th>Aksi</th>}</tr></thead><tbody>
   {shown.map(r=><tr key={r.id} data-request-id={r.id} className={r.id===focusRequestId?'cash-request-highlight':undefined}>
    <td>{businessDateTimeLabel(r.requested_at)}<small style={{display:'block'}}>{r.requester_name}</small></td>
    <td>{r.employee_name}</td><td>{formatRupiah(Number(r.amount))}</td><td>{r.reason}</td>
    <td>{labels[r.status]}{r.reviewed_at&&<small style={{display:'block'}}>{r.reviewer_name||'Owner'} • {businessDateTimeLabel(r.reviewed_at)}</small>}{r.review_note&&<small style={{display:'block'}}>{r.review_note}</small>}</td>
    {isOwner&&<td>{r.status==='pending'&&<button className="secondary-button" disabled={busy} onClick={()=>{setReview(r);setDecision('');setError('')}}>Tinjau</button>}</td>}
   </tr>)}
   {!loading&&!shown.length&&<tr><td colSpan={isOwner?6:5}>Tidak ada pengajuan pada pilihan ini.</td></tr>}
  </tbody></table></div>
  {target&&<Modal title="Ajukan Batal Kasbon" onClose={()=>{if(!busy)setTarget(null)}}><form className="modal-form" onSubmit={send}>
   <p>{name(target.employee_id)} • Kasbon {formatRupiah(Number(target.amount))} • {businessDateTimeLabel(target.issued_at)}</p>
   <label>Alasan Pembatalan<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={5} required disabled={busy} placeholder="Contoh: salah input, seharusnya karyawan lain"/></label>
   <div className="info-box">Saldo kasbon dan Kas Harian belum berubah sampai Owner menyetujui.</div>
   {error&&<div className="error-box">{error}</div>}
   <div className="form-actions"><button type="button" className="secondary-button" disabled={busy} onClick={()=>setTarget(null)}>Batal</button><button className="primary-button" disabled={busy}>{busy?'Mengirim...':'Kirim ke Owner'}</button></div>
  </form></Modal>}
  {review&&<Modal title={`Tinjau Pembatalan — ${review.employee_name}`} onClose={()=>!busy&&setReview(null)}><div className="modal-form">
   <p className="cash-correction-request-reason">Kasbon: {formatRupiah(Number(review.amount))}<br/>Pengaju: {review.requester_name}<br/>Alasan: {review.reason}<br/>Keterangan kasbon: {review.note||'—'}</p>
   <div className="warning-box">Jika disetujui, kasbon dibatalkan dengan fungsi Batalkan Kas Bon yang sudah ada, termasuk penyesuaian Kas Harian.</div>
   <label>Catatan Keputusan Owner<textarea value={decision} onChange={e=>setDecision(e.target.value)} minLength={5} disabled={busy}/></label>
   {error&&<div className="error-box">{error}</div>}
   <div className="form-actions"><button className="secondary-button" disabled={busy} onClick={()=>setReview(null)}>Tutup</button><button className="secondary-button" disabled={busy} onClick={()=>void decide(false)}>Tolak Pengajuan</button><button className="primary-button" disabled={busy} onClick={()=>void decide(true)}>Setujui dan Batalkan</button></div>
  </div></Modal>}
 </section>
}
