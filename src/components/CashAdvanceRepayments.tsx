import {useEffect,useRef,useState,type FormEvent} from 'react'
import {businessDateKey} from '../lib/businessTime'
import {supabase} from '../lib/supabase'
import {loadCashAdvanceRepayments,type CashAdvanceRepayment} from '../lib/cashAdvanceRepayments'
import {formatRupiah} from '../lib/format'
import {BUSINESS_TIME_ZONE} from '../lib/businessTime'
import {downloadXls,printPdf} from '../lib/exportData'
export function CashAdvanceRepayments({employee,remaining,onSaved}:{employee:{id:string;full_name:string};remaining:number;onSaved:()=>Promise<void>}){
 const [rows,setRows]=useState<CashAdvanceRepayment[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0)
 const [open,setOpen]=useState(false),[amount,setAmount]=useState(''),[method,setMethod]=useState<'cash'|'transfer'>('cash'),[reference,setReference]=useState(''),[note,setNote]=useState(''),[paidOn,setPaidOn]=useState(()=>businessDateKey()),[busy,setBusy]=useState(false)
 const [cancelId,setCancelId]=useState(''),[cancelReason,setCancelReason]=useState('')
 const [dateId,setDateId]=useState(''),[newDate,setNewDate]=useState(''),[dateReason,setDateReason]=useState('')
 const pending=useRef(false),request=useRef<{key:string;payload:string}|null>(null)
 useEffect(()=>{let alive=true;setLoading(true);setError('');void loadCashAdvanceRepayments(employee.id).then(r=>{if(alive)setRows(r)}).catch(e=>{if(alive)setError(String(e.message||e))}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[employee.id,revision])
 const value=Number(amount),valid=amount.trim()!==''&&Number.isFinite(value)&&value>0&&value<=remaining&&(method!=='transfer'||reference.trim().length>=3)
 const save=async(e:FormEvent)=>{
  e.preventDefault();if(pending.current)return
  if(!valid){setError('Periksa nominal, sisa utang, dan referensi transfer.');return}
  const todayKey=businessDateKey()
  if(!paidOn||paidOn>todayKey){setError('Tanggal pembayaran tidak boleh kosong atau di masa depan.');return}
  const args={p_employee_id:employee.id,p_amount:value,p_method:method,p_reference:reference.trim()||null,p_note:note.trim()||null,...(paidOn!==todayKey?{p_paid_on:paidOn}:{})}
  const payload=JSON.stringify(args)
  if(request.current?.payload!==payload)request.current={key:globalThis.crypto.randomUUID(),payload}
  pending.current=true;setBusy(true);setError('')
  try{
   const r=await supabase.rpc('v113153_receive_cash_advance_repayment',{...args,p_request_id:request.current!.key})
   if(r.error)throw r.error
   await onSaved()
  }catch(e){const code=(e as {code?:string})?.code;setError(code==='PGRST202'&&paidOn!==todayKey?'Fitur tanggal mundur butuh SQL 093 dijalankan dulu di Supabase.':String((e as {message?:string})?.message||e))}
  finally{pending.current=false;setBusy(false)}
 }
 const changeDate=async(e:FormEvent)=>{
  e.preventDefault();if(pending.current)return
  const row=rows.find(r=>r.id===dateId)
  if(!row||!newDate||newDate>businessDateKey()){setError('Pilih tanggal baru yang valid, bukan di masa depan.');return}
  if(dateReason.trim().length<5){setError('Alasan minimal 5 karakter.');return}
  pending.current=true;setBusy(true);setError('')
  try{
   const r=await supabase.rpc('v113174_change_repayment_date',{p_id:dateId,p_new_date:newDate,p_reason:dateReason.trim()})
   if(r.error)throw r.error
   setDateId('');setNewDate('');setDateReason('')
   await onSaved()
  }catch(e){const code=(e as {code?:string})?.code;setError(code==='PGRST202'?'Fitur ubah tanggal butuh SQL 094 dijalankan dulu di Supabase.':String((e as {message?:string})?.message||e))}
  finally{pending.current=false;setBusy(false)}
 }
 const cancel=async(e:FormEvent)=>{
  e.preventDefault();if(pending.current||cancelReason.trim().length<5)return
  pending.current=true;setBusy(true);setError('')
  try{const r=await supabase.rpc('v113153_cancel_cash_advance_repayment',{p_id:cancelId,p_reason:cancelReason.trim()});if(r.error)throw r.error;await onSaved()}
  catch(e){setError(String((e as {message?:string})?.message||e))}
  finally{pending.current=false;setBusy(false)}
 }
 const time=(v:string)=>new Date(v).toLocaleString('id-ID',{timeZone:BUSINESS_TIME_ZONE})
 const options=()=>({title:`Pembayaran Kasbon Tunai / Transfer — ${employee.full_name}`,filename:`bayar-kasbon-${employee.id}`,subtitle:'Seluruh tanggal • Waktu WIB • Pembayaran utang, bukan omzet atau potongan gaji.',headers:['Tanggal Bayar','Metode','Nominal','Referensi','Keterangan','Status','Tanggal Pembatalan','Alasan Pembatalan'],rows:rows.map(r=>[time(r.created_at),r.method==='cash'?'Tunai':'Transfer',Number(r.amount),r.reference||'-',r.note||'-',r.cancelled_at?'Dibatalkan':'Tercatat',r.cancelled_at?time(r.cancelled_at):'-',r.cancel_reason||'-']),summary:[['Total Pembayaran Aktif',rows.filter(r=>!r.cancelled_at).reduce((s,r)=>s+Number(r.amount),0)]] as Array<[string,string|number]>})
 return <section className="deduction-history-section cash-advance-repayments">
  <div className="section-title"><b>Pembayaran Kasbon Tunai / Transfer</b></div>
  <p>Pembayaran ini mengurangi utang kasbon tanpa mengurangi gaji. Tercatat sebagai kas masuk di Kas Harian, bukan omzet laundry. Catat setelah uang diterima; aplikasi tidak menjalankan transfer bank.</p>
  <div className="deduction-history-toolbar">
   <button className="primary-button" disabled={busy||loading||!!error||remaining<=0} onClick={()=>{setOpen(true);setCancelId('')}}>Bayar Tunai / Transfer</button>
   <button className="secondary-button" disabled={busy||loading} onClick={()=>setRevision(v=>v+1)}>Muat Ulang Pembayaran</button>
   <button className="secondary-button" disabled={loading||!!error} onClick={()=>downloadXls(options())}>XLS Pembayaran</button>
   <button className="secondary-button" disabled={loading||!!error} onClick={()=>printPdf(options())}>Print / PDF Pembayaran</button>
  </div>
  {error&&<div className="error-box" role="alert">{error}</div>}
  {open&&<form className="modal-form" onSubmit={save}>
   <label>Metode Pembayaran Kasbon<select aria-label="Metode Pembayaran Kasbon" value={method} disabled={busy} onChange={e=>setMethod(e.target.value as 'cash'|'transfer')}><option value="cash">Tunai</option><option value="transfer">Transfer</option></select></label>
   <label>Nominal Pembayaran Kasbon<input aria-label="Nominal Pembayaran Kasbon" type="number" min="1" max={remaining} step="0.01" value={amount} disabled={busy} required onChange={e=>setAmount(e.target.value)}/></label>
   <label>Referensi / Bukti Transfer<input aria-label="Referensi Pembayaran Kasbon" value={reference} disabled={busy} required={method==='transfer'} minLength={method==='transfer'?3:undefined} onChange={e=>setReference(e.target.value)} placeholder="Nomor referensi transfer atau keterangan penerimaan"/></label>
   <label>Tanggal Pembayaran<input aria-label="Tanggal Pembayaran Kasbon" type="date" value={paidOn} max={businessDateKey()} disabled={busy} required onChange={e=>setPaidOn(e.target.value)}/></label>
   {paidOn&&paidOn<businessDateKey()&&<div className="info-box">Pembayaran dicatat pada <b>{paidOn}</b> (bulan {paidOn.slice(0,7)}), bukan hari ini. Kas Harian dan laporan bulan itu ikut berubah.</div>}
   <label>Keterangan Pembayaran<input aria-label="Keterangan Pembayaran Kasbon" value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
   {valid&&<div className="info-box">Sisa utang setelah pembayaran: <b>{formatRupiah(remaining-value)}</b>. Potongan gaji dan sisa gaji tetap.</div>}
   <div className="form-actions"><button type="button" className="secondary-button" disabled={busy} onClick={()=>setOpen(false)}>Tutup Form Pembayaran</button><button className="primary-button" disabled={busy||!valid}>{busy?'Menyimpan...':'Simpan Pembayaran Kasbon'}</button></div>
  </form>}
  {loading?<p>Memuat pembayaran...</p>:<div className="table-wrap deduction-correction-history"><table>
   <thead><tr><th>Tanggal Bayar (WIB)</th><th>Metode</th><th>Nominal</th><th>Referensi</th><th>Status</th><th>Keterangan</th><th>Aksi</th></tr></thead>
   <tbody>{rows.map(r=><tr key={r.id}><td>{time(r.created_at)}</td><td>{r.method==='cash'?'Tunai':'Transfer'}</td><td>{formatRupiah(Number(r.amount))}</td><td>{r.reference||'-'}</td><td>{r.cancelled_at?'Dibatalkan':'Tercatat'}</td><td>{r.cancel_reason||r.note||'-'}</td><td>{!r.cancelled_at&&<div className="repay-actions"><button className="secondary-button" disabled={busy} onClick={()=>{setDateId(r.id);setNewDate(businessDateKey(r.created_at));setDateReason('');setCancelId('');setOpen(false)}}>Ubah Tanggal</button><button className="secondary-button" disabled={busy} onClick={()=>{setCancelId(r.id);setCancelReason('');setDateId('');setOpen(false)}}>Batalkan Pembayaran</button></div>}</td></tr>)}
    {!rows.length&&!error&&<tr><td colSpan={7}>Belum ada pembayaran tunai / transfer.</td></tr>}
   </tbody></table></div>}
  {dateId&&(()=>{const row=rows.find(r=>r.id===dateId);if(!row)return null
   const oldDay=businessDateKey(row.created_at)
   return <form className="modal-form" onSubmit={changeDate}>
   <div className="info-box">{formatRupiah(Number(row.amount))} · {row.method==='cash'?'Tunai':'Transfer'} · tanggal sekarang <b>{oldDay}</b>. Nominal dan sisa utang kasbon tidak berubah. Tanggal di Kas Harian ikut berubah.</div>
   <label>Tanggal Baru<input aria-label="Tanggal Baru Pembayaran Kasbon" type="date" required value={newDate} max={businessDateKey()} disabled={busy} onChange={e=>setNewDate(e.target.value)}/></label>
   {newDate&&newDate!==oldDay&&<div className="info-box">{newDate.slice(0,7)===oldDay.slice(0,7)?`Tetap di bulan ${oldDay.slice(0,7)}.`:`Pembayaran pindah dari bulan ${oldDay.slice(0,7)} ke bulan ${newDate.slice(0,7)}. Laporan kedua bulan itu ikut berubah.`}</div>}
   <label>Alasan Ubah Tanggal<input aria-label="Alasan Ubah Tanggal Pembayaran" required minLength={5} value={dateReason} disabled={busy} onChange={e=>setDateReason(e.target.value)} placeholder="Contoh: salah input, seharusnya akhir November"/></label>
   <div className="form-actions"><button type="button" className="secondary-button" disabled={busy} onClick={()=>setDateId('')}>Batal</button><button className="primary-button" disabled={busy||!newDate||newDate===oldDay||newDate>businessDateKey()||dateReason.trim().length<5}>{busy?'Menyimpan...':'Simpan Tanggal'}</button></div>
  </form>})()}
  {cancelId&&<form className="modal-form" onSubmit={cancel}>
   <div className="info-box">Pembatalan mengembalikan saldo utang dan mencatat transaksi pembalik pada Kas Harian. Riwayat pembayaran tetap ada. Tidak menjalankan pengembalian uang melalui bank secara otomatis.</div>
   <label>Alasan Pembatalan Pembayaran<input aria-label="Alasan Pembatalan Pembayaran" required minLength={5} value={cancelReason} disabled={busy} onChange={e=>setCancelReason(e.target.value)}/></label>
   <div className="form-actions"><button type="button" className="secondary-button" disabled={busy} onClick={()=>setCancelId('')}>Tutup Pembatalan</button><button className="danger-button" disabled={busy||cancelReason.trim().length<5}>Simpan Pembatalan Pembayaran</button></div>
  </form>}
 </section>
}
