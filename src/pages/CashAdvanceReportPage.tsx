import {businessMonthKey} from '../lib/businessTime'
import {emptyMonthlyCashAdvance,monthlyCashAdvance} from '../lib/monthlyCashAdvance'
import {loadCashAdvanceRepayments,type CashAdvanceRepayment} from '../lib/cashAdvanceRepayments'
import {canAccess} from '../lib/permissions'
import {loadSignStatus,type SignStatus} from '../lib/cashAdvanceSignature'
import {CashAdvanceReceiptButton} from '../components/CashAdvanceReceiptButton'
import {type CashAdvanceLimit} from '../lib/cashAdvanceLimit'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { FileSpreadsheet, Printer, RefreshCw, ChevronLeft } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { formatRupiah } from '../lib/format'
import { downloadXls, printPdf } from '../lib/exportData'

type Employee={id:string;name:string;login_id:string;active:boolean}
type Advance={id:string;employee_id:string;amount:number;remaining_amount:number;note:string|null;issued_at:string;cancelled_at:string|null}
type Deduction={id:string;employee_id:string;cash_advance_id:string;amount:number;payroll_month:string;created_at:string}
type Correction={id:string;employee_id:string;cash_advance_id:string;old_amount:number;new_amount:number;old_remaining:number;new_remaining:number;reason:string;corrected_at:string}
type Report={employees:Employee[];advances:Advance[];deductions:Deduction[];corrections:Correction[]}
type Summary={employee:Employee;total:number;paid:number;remaining:number;count:number}
const date=(value:string)=>new Date(value).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'2-digit',month:'short',year:'numeric'})
const number=(value:unknown)=>Number(value||0)

export function CashAdvanceReportPage(){
  const navigate=useNavigate()
  const [searchParams,setSearchParams]=useSearchParams()
  const selectedParam=searchParams.get('employee')
  const {profile}=useAuth()
  const allowed=canAccess(profile,'finance')
  const [data,setData]=useState<Report|null>(null)
  const [repayments,setRepayments]=useState<CashAdvanceRepayment[]>([])
  const [limits,setLimits]=useState<CashAdvanceLimit[]>([])
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [month,setMonth]=useState(businessMonthKey)
  const [query,setQuery]=useState('')
  const [includeClosed,setIncludeClosed]=useState(true)
  const detailsRef=useRef<HTMLElement|null>(null)
  const [tab,setTab]=useState<'sum'|'month'>('sum')
  const [menuOpen,setMenuOpen]=useState(false)
  const load=useCallback(async()=>{
    setLoading(true);setError('')
    try{
      const {data:response,error:rpcError}=await supabase.rpc('v113134_owner_cash_advance_report')
      if(rpcError)throw rpcError
      if(!response||!Array.isArray(response.employees)||!Array.isArray(response.advances)||!Array.isArray(response.deductions)||!Array.isArray(response.corrections))throw new Error('Format laporan tidak valid')
      const limitResponse=await supabase.rpc('v113137_cash_advance_limits')
      if(limitResponse.error)throw limitResponse.error
      if(!Array.isArray(limitResponse.data))throw new Error('Format batas kasbon tidak valid')
      setLimits(limitResponse.data as CashAdvanceLimit[])
      setRepayments(await loadCashAdvanceRepayments())
      setData(response as Report)
    }catch(cause){setError(cause instanceof Error?cause.message:String((cause as {message?:string})?.message||cause));setData(null)}
    finally{setLoading(false)}
  },[])
  useEffect(()=>{if(allowed)void load();else{setData(null);setLimits([])}},[load,allowed])

  const summaries=useMemo<Summary[]>(()=>{
    if(!data)return []
    return data.employees.map(employee=>{
      const rows=data.advances.filter(a=>a.employee_id===employee.id&&!a.cancelled_at)
      const total=rows.reduce((sum,a)=>sum+number(a.amount),0)
      const remaining=rows.reduce((sum,a)=>sum+number(a.remaining_amount),0)
      return {employee,total,remaining,paid:Math.max(0,total-remaining),count:rows.length}
    }).filter(row=>row.count>0).sort((a,b)=>b.remaining-a.remaining||a.employee.name.localeCompare(b.employee.name))
  },[data])
  const filtered=useMemo(()=>summaries.filter(s=>(includeClosed||s.remaining>0)&&`${s.employee.name} ${s.employee.login_id}`.toLowerCase().includes(query.toLowerCase())),[summaries,query,includeClosed])
  const grand=useMemo(()=>summaries.reduce((a,s)=>({total:a.total+s.total,paid:a.paid+s.paid,remaining:a.remaining+s.remaining}),{total:0,paid:0,remaining:0}),[summaries])
  const effectiveSelected=selectedParam
  const currentSelection=useMemo(()=>summaries.find(row=>row.employee.id===effectiveSelected)||null,[summaries,effectiveSelected])
  useEffect(()=>{if(currentSelection&&detailsRef.current)detailsRef.current.scrollIntoView({behavior:'smooth',block:'start'})},[currentSelection?.employee.id])
  const [signMap,setSignMap]=useState<Record<string,SignStatus>>({})
  useEffect(()=>{
    let live=true
    if(!effectiveSelected||!allowed){setSignMap({});return}
    loadSignStatus(effectiveSelected).then(m=>{if(live)setSignMap(m)}).catch(()=>{if(live)setSignMap({})})
    return ()=>{live=false}
  },[effectiveSelected,allowed])
  const advances=useMemo(()=>data?.advances.filter(a=>a.employee_id===effectiveSelected&&!a.cancelled_at)||[],[data,effectiveSelected])
  const events=useMemo(()=>{
    if(!data||!effectiveSelected)return [] as {id:string;date:string;kind:string;amount:number;details:string}[]
    const issue=advances.map(a=>{
      // Nominal setelah koreksi: baris koreksi di bawah hanya informasi, tidak dijumlahkan lagi.
      return {id:'i'+a.id,date:a.issued_at,kind:'Kasbon diberikan',amount:number(a.amount),details:a.note||'—'}
    })
    const deductions=data.deductions.filter(d=>d.employee_id===effectiveSelected&&advances.some(a=>a.id===d.cash_advance_id)).map(d=>({id:'d'+d.id,date:d.created_at,kind:'Potongan gaji',amount:-number(d.amount),details:'Periode gaji '+d.payroll_month}))
    const corrections=data.corrections.filter(c=>c.employee_id===effectiveSelected&&advances.some(a=>a.id===c.cash_advance_id)).map(c=>({id:'c'+c.id,date:c.corrected_at,kind:'Koreksi nominal (info)',amount:0,details:`${c.reason} • ${formatRupiah(number(c.old_amount))} → ${formatRupiah(number(c.new_amount))}`}))
    const payments=repayments.filter(p=>p.employee_id===effectiveSelected).flatMap(p=>[
      {id:'pay'+p.id,date:p.created_at,kind:p.method==='cash'?'Bayar kasbon tunai':'Bayar kasbon transfer',amount:-Number(p.amount),details:[p.reference,p.note].filter(Boolean).join(' • ')||'—'},
      ...(p.cancelled_at?[{id:'void'+p.id,date:p.cancelled_at,kind:'Pembatalan pembayaran kasbon',amount:Number(p.amount),details:p.cancel_reason||'—'}]:[])
    ])
    return [...issue,...deductions,...corrections,...payments].sort((a,b)=>b.date.localeCompare(a.date))
  },[data,effectiveSelected,advances,repayments])
  const limitFor=(id:string)=>limits.find(l=>l.employee_id===id)
  const overLimit=limits.filter(l=>Number(l.excess)>0)
  const exportOptions=(detail=false)=>{
    const current=detail?currentSelection:null
    const totals=filtered.reduce((a,s)=>({total:a.total+s.total,paid:a.paid+s.paid,remaining:a.remaining+s.remaining}),{total:0,paid:0,remaining:0})
    return ({
    title:current?`Rincian Kasbon - ${current.employee.name}`:'Laporan Kasbon Seluruh Karyawan',
    filename:current?`kasbon-${current.employee.login_id}`:'laporan-kasbon-semua-karyawan',
    subtitle:'HappyLaundry Babakan CRB • Saldo kasbon adalah piutang karyawan, bukan biaya operasional',
    headers:current?['Tanggal','Jenis','Kasbon / Perubahan','Potongan / Pembayaran','Saldo Tersisa','Keterangan']:['Karyawan','ID Akun','Total Kasbon','Sudah Dilunasi / Dikoreksi','Sisa Kasbon','Jumlah Kasbon','Gaji Tersedia Bulan Ini','Kelebihan Kasbon'],
    rows:current?[...advances.map(a=>[date(a.issued_at),'Ringkasan kasbon',number(a.amount),Math.max(0,number(a.amount)-number(a.remaining_amount)),number(a.remaining_amount),a.note||'—']),...events.map(e=>[date(e.date),e.kind,e.amount,'','',e.details]),...(limitFor(current.employee.id)?.approvals||[]).map(a=>[date(a.approved_at),'Persetujuan Owner',0,'','',`${a.reason} • Melebihi gaji ${formatRupiah(Number(a.excess))}`])]:filtered.map(s=>[s.employee.name,s.employee.login_id,s.total,s.paid,s.remaining,s.count,Number(limitFor(s.employee.id)?.salary_available||0),Number(limitFor(s.employee.id)?.excess||0)]),
    summary:[['Total Kasbon',current?current.total:totals.total],['Total Terbayar / Selisih Saldo',current?current.paid:totals.paid],['Total Sisa',current?current.remaining:totals.remaining],...(current?[["Gaji Tersedia Bulan Ini",Number(limitFor(current.employee.id)?.salary_available||0)],["Kelebihan Kasbon",Number(limitFor(current.employee.id)?.excess||0)]]:[])] as Array<[string,string|number]>
  })}

  const monthlyRows=useMemo(()=>{
    if(!data||!month)return []
    const values=monthlyCashAdvance(month,data.advances,data.deductions,repayments,data.corrections)
    return data.employees.flatMap(employee=>{
      const row=values.get(employee.id)
      return row&&`${employee.name} ${employee.login_id}`.toLowerCase().includes(query.trim().toLowerCase())?[{employee,...row}]:[]
    }).sort((a,b)=>a.employee.name.localeCompare(b.employee.name,'id'))
  },[data,month,query,repayments])
  const totals=monthlyRows.reduce((a,r)=>({issued:a.issued+r.issued,salary:a.salary+r.salary,cash:a.cash+r.cash,transfer:a.transfer+r.transfer}),emptyMonthlyCashAdvance())
  const paid=(r:typeof totals)=>r.salary+r.cash+r.transfer
  const monthlyHeaders=['Karyawan','Kasbon Baru','Potong Gaji','Tunai','Transfer','Total Dibayar']
  const monthlyExport=()=>({
    title:'Rekap Kasbon Bulanan',filename:`kasbon-bulanan-${month}`,subtitle:`Periode transaksi ${month} (WIB) • Transaksi dibatalkan tidak dihitung`,
    headers:monthlyHeaders,rows:monthlyRows.map(r=>[r.employee.name,r.issued,r.salary,r.cash,r.transfer,paid(r)]),
    summary:[['Kasbon Baru',totals.issued],['Total Dibayar',paid(totals)]] as Array<[string,number]>
  })
  const current=currentSelection
  // Kembali ke halaman asal (Keuangan atau daftar laporan). Tanpa riwayat, tutup rincian saja.
  const goBack=()=>{if(Number((window.history.state as {idx?:number}|null)?.idx||0)>0)navigate(-1);else setSearchParams({})}
  if(!allowed)return <div className="error-box">Laporan kasbon memerlukan akses Keuangan.</div>
  return <>
    <PageHeader eyebrow="KEUANGAN • KASBON" title="Laporan Kasbon Karyawan" description="Ringkasan seluruh karyawan dan riwayat rinci transaksi kasbon. Pengajuan dan persetujuan tersedia langsung di halaman Keuangan." action={<button className="secondary-button" onClick={()=>navigate('/finance')}><ChevronLeft size={16}/>Keuangan</button>}/>
    {!current&&<section className="panel cash-report-main" style={{padding:16}}>
      {error&&<div className="error-box">Gagal mengambil laporan: {error}. Pastikan SQL 071, 072, 073, dan 082 sudah dijalankan.</div>}
      {loading&&<p>Memuat seluruh kasbon...</p>}
      {data&&<>
        <div className="cash-report-stats">
          <div><span>Total Kasbon</span><strong>{formatRupiah(grand.total)}</strong></div>
          <div><span>Sudah dibayar / dipotong gaji</span><strong>{formatRupiah(grand.paid)}</strong></div>
          <div style={{borderColor:'var(--hl-pro-blue,#1e6fd9)'}}><span>Sisa Piutang Karyawan</span><strong style={{color:'var(--hl-pro-blue,#1e6fd9)'}}>{formatRupiah(grand.remaining)}</strong></div>
        </div>
        {overLimit.length>0&&<div role="alert" className="error-box">⚠ {overLimit.length} karyawan memiliki saldo kasbon melebihi gaji tersedia bulan berjalan. Periksa tanda peringatan pada nama karyawan.</div>}
        <div className="cr-tabbar">
          <div className="cr-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab==='sum'} className={tab==='sum'?'on':''} onClick={()=>{setTab('sum');setMenuOpen(false)}}>Per Karyawan</button>
            <button type="button" role="tab" aria-selected={tab==='month'} className={tab==='month'?'on':''} onClick={()=>{setTab('month');setMenuOpen(false)}}>Rekap Bulanan</button>
          </div>
          <div className="cr-tools">
            <button className="secondary-button" disabled={loading} onClick={()=>void load()}><RefreshCw size={16}/>Refresh</button>
            <div className="cr-menu">
              <button type="button" className="secondary-button" aria-expanded={menuOpen} disabled={loading||(tab==='month'&&!month)} onClick={()=>setMenuOpen(o=>!o)}>Ekspor ▾</button>
              {menuOpen&&<div className="cr-pop" role="menu">
                <button type="button" role="menuitem" onClick={()=>{setMenuOpen(false);downloadXls(tab==='sum'?exportOptions():monthlyExport())}}><FileSpreadsheet size={16}/>{tab==='sum'?'Excel':'Excel Bulanan'}</button>
                <button type="button" role="menuitem" onClick={()=>{setMenuOpen(false);printPdf(tab==='sum'?exportOptions():monthlyExport())}}><Printer size={16}/>{tab==='sum'?'Print / PDF':'PDF Bulanan'}</button>
              </div>}
            </div>
          </div>
        </div>
        {tab==='sum'&&<>
          <div className="cash-report-toolbar">
            <input aria-label="Cari karyawan" placeholder="Cari nama / ID karyawan..." value={query} onChange={e=>setQuery(e.target.value)}/>
            <label><input type="checkbox" checked={includeClosed} onChange={e=>setIncludeClosed(e.target.checked)}/> Tampilkan kasbon lunas</label>
          </div>
          <div className="cr-list">
            <div className="cr-row cr-head"><span>Karyawan</span><span>Total</span><span>Dibayar</span><span>Sisa</span><span/></div>
            {filtered.map(s=>{
              const pct=s.total>0?Math.min(100,Math.round(s.paid/s.total*100)):0
              const open=()=>setSearchParams({employee:s.employee.id})
              return <div className="cr-row" key={s.employee.id} role="button" tabIndex={0} onClick={open} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}}}>
                <span className="cr-name"><b>{s.employee.name}</b><small>{s.employee.login_id} • {s.count} transaksi</small>{Number(limitFor(s.employee.id)?.excess)>0&&<small className="cash-advance-over">⚠ Melebihi gaji {formatRupiah(Number(limitFor(s.employee.id)?.excess))}</small>}<span className="cr-bar"><i style={{width:pct+'%'}}/></span></span>
                <span className="cr-total"><em>Total </em>{formatRupiah(s.total)}</span>
                <span className="cr-paid"><em>Dibayar </em>{formatRupiah(s.paid)}</span>
                <span className="cr-rest"><b>{formatRupiah(s.remaining)}</b></span>
                <span className="cr-chev" aria-hidden="true">›</span>
              </div>
            })}
            {filtered.length===0&&<p className="cr-empty">Belum ada kasbon pada filter ini.</p>}
          </div>
          <p className="cash-report-note">Ketuk baris untuk membuka rincian karyawan. Nilai dibayar dihitung dari nominal kasbon dikurangi saldo tersisa. Termasuk potongan gaji dan penyesuaian saldo; bukan otomatis berarti uang kas masuk.</p>
        </>}
        {tab==='month'&&<>
          <div className="cash-report-toolbar">
            <label>Bulan transaksi <input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
            <input aria-label="Cari karyawan" placeholder="Cari nama / ID karyawan..." value={query} onChange={e=>setQuery(e.target.value)}/>
          </div>
          {month&&<>
            <div className="cash-report-stats">
              <div><span>Kasbon Baru</span><strong>{formatRupiah(totals.issued)}</strong></div>
              <div><span>Total Dibayar</span><strong>{formatRupiah(paid(totals))}</strong></div>
            </div>
            <div className="table-wrap"><table><thead><tr>{monthlyHeaders.map(h=><th key={h}>{h}</th>)}</tr></thead>
              <tbody>{monthlyRows.map(r=><tr key={r.employee.id}><td>{r.employee.name}</td>{[r.issued,r.salary,r.cash,r.transfer,paid(r)].map((amount,i)=><td key={i}>{formatRupiah(amount)}</td>)}</tr>)}
                {!monthlyRows.length&&<tr><td colSpan={6}>Tidak ada transaksi pada bulan dan pencarian ini.</td></tr>}
              </tbody></table></div>
            <p className="cash-report-note">Kasbon baru mengikuti tanggal pemberian (nominal setelah koreksi). Potong Gaji mengikuti bulan gaji yang dipilih saat potongan dibuat. Tunai dan Transfer mengikuti tanggal bayar (WIB), termasuk pembayaran atas kasbon bulan sebelumnya. Koreksi saldo dan transaksi yang dibatalkan tidak dihitung sebagai pembayaran.</p>
          </>}
        </>}
      </>}
    </section>}
    {data&&!loading&&selectedParam&&!current&&<div className="error-box">Karyawan ini tidak memiliki kasbon aktif atau lunas yang dapat ditampilkan.</div>}
    {current&&<section ref={detailsRef} className="panel cash-report-employee-detail" style={{padding:16,scrollMarginTop:90}}>
      <div className="cash-report-detail-heading"><div><h3>Riwayat Kasbon — {current.employee.name}</h3></div><div className="cash-report-actions"><button className="secondary-button" disabled={loading} onClick={()=>downloadXls(exportOptions(true))}><FileSpreadsheet size={16}/>Excel Karyawan</button><button className="secondary-button" disabled={loading} onClick={()=>printPdf(exportOptions(true))}><Printer size={16}/>Print Karyawan</button><button className="secondary-button" onClick={goBack}>Kembali</button></div></div>
      {limitFor(current.employee.id)&&<div className={Number(limitFor(current.employee.id)?.excess)>0?'error-box':'info-box'} role="status">Gaji tersedia bulan {limitFor(current.employee.id)?.payroll_month.slice(0,7)}: <b>{formatRupiah(Number(limitFor(current.employee.id)?.salary_available))}</b>. {Number(limitFor(current.employee.id)?.excess)>0?`⚠ Kasbon melebihi gaji sebesar ${formatRupiah(Number(limitFor(current.employee.id)?.excess))}.`:'Saldo kasbon masih dalam batas gaji tersedia.'} Gaji dihitung dari data tercatat, setelah potongan kasbon dan pembayaran gaji.</div>}
      <div className="cash-report-stats cash-advance-detail-stats">
        <div><span>Total kasbon</span><strong>{formatRupiah(current.total)}</strong></div>
        <div><span>Sudah dibayar / dipotong gaji</span><strong>{formatRupiah(current.paid)}</strong></div>
        <div style={{borderColor:'var(--hl-pro-blue,#1e6fd9)'}}><span>Sisa kasbon</span><strong style={{color:'var(--hl-pro-blue,#1e6fd9)'}}>{formatRupiah(current.remaining)}</strong></div>
      </div>
      <h4>Seluruh Kasbon Karyawan</h4>
      <div className="table-wrap"><table><thead><tr><th>Tanggal</th><th>Kasbon (setelah koreksi)</th><th>Keterangan</th><th>Tanda Tangan</th></tr></thead><tbody>
        {advances.map(a=><tr key={a.id}><td>{date(a.issued_at)}</td><td>{formatRupiah(number(a.amount))}</td><td>{a.note||'—'}</td><td>{signMap[a.id]?.signed_at?<CashAdvanceReceiptButton cashAdvanceId={a.id} label="Sudah TTD · Lihat Bukti"/>:signMap[a.id]?.required?'Belum TTD':'Tanpa TTD'}</td></tr>)}
      </tbody><tfoot><tr><td style={{fontWeight:600,borderTop:'2px solid var(--hl-pro-border,#d6deea)'}}>Total seluruh kasbon</td><td style={{fontWeight:600,borderTop:'2px solid var(--hl-pro-border,#d6deea)'}}>{formatRupiah(current.total)}</td><td colSpan={2} style={{borderTop:'2px solid var(--hl-pro-border,#d6deea)'}}/></tr></tfoot></table></div>
      <h4>Riwayat Transaksi & Potongan Gaji</h4>
      <div className="table-wrap"><table><thead><tr><th>Tanggal</th><th>Jenis</th><th>Nominal / Perubahan</th><th>Keterangan</th></tr></thead><tbody>
        {events.map(e=><tr key={e.id}><td>{date(e.date)}</td><td>{e.kind}</td><td>{formatRupiah(e.amount)}</td><td>{e.details}</td></tr>)}
        {events.length===0&&<tr><td colSpan={4}>Belum ada riwayat.</td></tr>}
      </tbody></table></div>
      {!!limitFor(current.employee.id)?.approvals?.length&&<><h4>Persetujuan Owner atas Kelebihan Kasbon</h4><div className="table-wrap"><table><thead><tr><th>Tanggal</th><th>Gaji Saat Disetujui</th><th>Saldo Kasbon Saat Disetujui</th><th>Kelebihan</th><th>Alasan</th></tr></thead><tbody>{limitFor(current.employee.id)?.approvals?.map(a=><tr key={a.id}><td>{date(a.approved_at)}</td><td>{formatRupiah(Number(a.salary_available))}</td><td>{formatRupiah(Number(a.outstanding_after))}</td><td>{formatRupiah(Number(a.excess))}</td><td>{a.reason}</td></tr>)}</tbody></table></div></>}
      <p className="cash-report-note">Nominal potongan gaji ditampilkan negatif; baris koreksi nominal hanya informasi karena nominal kasbon di atas sudah memakai angka setelah koreksi. Saldo tersisa mengikuti catatan kasbon. Selisih saldo di luar potongan gaji tidak memiliki rincian metode/tanggal pembayaran pada data lama dan tidak dianggap otomatis sebagai pembayaran tunai.</p>
    </section>}
  </>
}
