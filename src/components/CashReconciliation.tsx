import {useEffect,useRef,useState} from 'react'
import {formatRupiah} from '../lib/format'
import {readDashboardPages} from '../lib/dashboardPages'
import {addBusinessDays} from '../lib/businessTime'
import {supabase} from '../lib/supabase'

type PaymentLite={order_id:string;amount:number}
type OrderLite={id:string;status:string;created_at:string}
type Parts={periodPaid:number;old:number;cancelled:number}

// Menjembatani Omzet (tanggal nota) dan Kas Masuk (tanggal bayar). Hanya membaca data.
export function CashReconciliation({from,to,revenue,receivable,cashIn}:{from:string;to:string;revenue:number;receivable:number;cashIn:number}){
  const [parts,setParts]=useState<Parts|null>(null)
  const [error,setError]=useState('')
  const sequence=useRef(0)
  useEffect(()=>{
    const seq=++sequence.current
    setParts(null);setError('')
    ;(async()=>{
      try{
        const startIso=from+'T00:00:00+07:00'
        const p=await readDashboardPages(()=>supabase.from('v100_payments')
          .select('order_id,amount')
          .gte('created_at',startIso).lt('created_at',addBusinessDays(to,1)+'T00:00:00+07:00')
          .order('id',{ascending:true}))
        if(p.error)throw new Error(p.error.message)
        const payments=(p.data||[]) as PaymentLite[]
        const ids=Array.from(new Set(payments.map(row=>row.order_id))),orders:OrderLite[]=[]
        for(let i=0;i<ids.length;i+=100){
          const o=await readDashboardPages(()=>supabase.from('v100_orders_view')
            .select('id,status,created_at').in('id',ids.slice(i,i+100)).order('id',{ascending:true}))
          if(o.error)throw new Error(o.error.message)
          orders.push(...(o.data||[]) as OrderLite[])
        }
        const map=new Map(orders.map(row=>[row.id,row]))
        const start=Date.parse(startIso)
        const next:Parts={periodPaid:0,old:0,cancelled:0}
        for(const row of payments){
          const order=map.get(row.order_id)
          if(!order)throw new Error('Data nota belum lengkap untuk rekonsiliasi.')
          const amount=Number(row.amount||0)
          if(order.status==='cancelled')next.cancelled+=amount
          else if(Date.parse(order.created_at)<start)next.old+=amount
          else next.periodPaid+=amount
        }
        if(seq===sequence.current)setParts(next)
      }catch(e){if(seq===sequence.current)setError(e instanceof Error?e.message:String(e))}
    })()
    return()=>{++sequence.current}
  },[from,to])

  if(error)return <article className="panel pl-card pl-recon-card"><div className="panel-heading"><div><h3>Rekonsiliasi Omzet ke Kas Masuk</h3><p>Tidak dapat dimuat: {error}</p></div></div></article>
  if(!parts)return <article className="panel pl-card pl-recon-card"><div className="panel-heading"><div><h3>Rekonsiliasi Omzet ke Kas Masuk</h3><p>Memuat…</p></div></div></article>
  const paidOnPeriodNotes=Math.max(0,revenue-receivable)
  const after=Math.max(0,paidOnPeriodNotes-parts.periodPaid)
  const total=parts.periodPaid+parts.old+parts.cancelled
  const gap=cashIn-total
  return <article className="panel pl-card pl-recon-card">
    <div className="panel-heading"><div><h3>Rekonsiliasi Omzet ke Kas Masuk</h3><p>Omzet dihitung dari tanggal nota dibuat, Kas Masuk dari tanggal pembayaran dicatat.</p></div></div>
    <div className="pl-row pl-static-row"><span>Omzet <small>dasar: tanggal nota</small></span><b>{formatRupiah(revenue)}</b></div>
    <div className="pl-row pl-static-row"><span>Piutang <small>sisa tagihan nota periode ini</small></span><b>- {formatRupiah(receivable)}</b></div>
    <div className="pl-row pl-static-row pl-recon-sub"><span>Dibayar atas nota periode ini <small>sampai hari ini</small></span><b>{formatRupiah(paidOnPeriodNotes)}</b></div>
    {after>0&&<div className="pl-row pl-static-row"><span>Dibayar setelah periode <small>nota periode ini yang dilunasi sesudah rentang tanggal</small></span><b>- {formatRupiah(after)}</b></div>}
    <div className="pl-row pl-static-row"><span>Pelunasan nota lama <small>nota sebelum periode yang dibayar pada periode ini</small></span><b>+ {formatRupiah(parts.old)}</b></div>
    {parts.cancelled>0&&<div className="pl-row pl-static-row"><span>Pembayaran nota batal <small>ikut dihitung di Kas Masuk, mohon dicek</small></span><b>+ {formatRupiah(parts.cancelled)}</b></div>}
    {Math.abs(gap)>=1&&<div className="pl-row pl-static-row"><span>Selisih belum terjelaskan <small>muat ulang; jika tetap ada, laporkan</small></span><b>{gap>0?'+ ':'- '}{formatRupiah(Math.abs(gap))}</b></div>}
    <div className="pl-row pl-total-row"><span>Kas Masuk <small>dasar: tanggal bayar</small></span><b>{formatRupiah(cashIn)}</b></div>
  </article>
}
