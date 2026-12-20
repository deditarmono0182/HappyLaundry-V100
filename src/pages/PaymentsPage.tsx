import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { amountMatches } from '../lib/amountSearch'
import { CheckCircle2, CircleDollarSign, CreditCard, Eye, Image, PackageCheck, Search, Truck, WalletCards, XCircle } from 'lucide-react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Modal } from '../components/Modal'
import { PaymentMethodChange } from '../components/PaymentMethodChange'
import { PageHeader } from '../components/PageHeader'
import { formatIDR } from '../lib/format'
import { paymentLabels } from '../lib/order'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { readDashboardPages } from '../lib/dashboardPages'
import type { OrderRow } from '../types/order'

type Method='cash'|'qris'|'transfer'|'other'
const methodLabels:Record<Method,string>={cash:'Tunai',qris:'QRIS',transfer:'Transfer',other:'Lainnya'}

type OnlineProof={
  id:string
  order_id:string
  order_no:string
  method:'qris'|'transfer'
  bank_account_id:string|null
  amount:number
  photo_path:string
  status:'pending'|'confirmed'|'rejected'
  submitted_at:string
}

type CourierProof={id:string;order_id:string;order_no:string;photo_url:string|null;photo_path:string|null;note:string|null;confirmed_by_name:string|null;delivered_at:string|null;created_at:string}
type CourierOrder={id:string;customer_name:string|null;customer_phone:string|null;total:number;paid_amount:number}

export function PaymentsPage(){
  const [searchParams]=useSearchParams()
  const {profile}=useAuth()
  const isOwner=profile?.role==='owner'
  const {hash}=useLocation()
  const [courierProofs,setCourierProofs]=useState<CourierProof[]>([])
  const [courierOrders,setCourierOrders]=useState<Record<string,CourierOrder>>({})
  const [courierBusyId,setCourierBusyId]=useState<string|null>(null)
  const [courierPayId,setCourierPayId]=useState<string|null>(null)
  const [courierAmount,setCourierAmount]=useState(0)
  const [courierMethod,setCourierMethod]=useState<Method>('cash')
  const [courierMessage,setCourierMessage]=useState('')
  const scrolledHash=useRef('')
  const [rows,setRows]=useState<OrderRow[]>([])
  const [query,setQuery]=useState('')
  const [selected,setSelected]=useState<OrderRow|null>(null)
  const [amount,setAmount]=useState(0)
  const [method,setMethod]=useState<Method>('cash')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [paymentAction,setPaymentAction]=useState<'pay'|'pickup'>('pay')
  const [success,setSuccess]=useState('')
  const [proofs,setProofs]=useState<OnlineProof[]>([])
  const [proofBusyId,setProofBusyId]=useState<string|null>(null)
  const [proofCustomers,setProofCustomers]=useState<Record<string,{name:string;phone:string}>>({})

  const load=useCallback(async()=>{
    const [ordersResult,proofResult]=await Promise.all([
      readDashboardPages(()=>supabase.from('v100_orders_view').select('*').order('created_at',{ascending:false}).order('id',{ascending:true})),
      supabase.from('v1129_payment_proofs').select('id,order_id,order_no,method,bank_account_id,amount,photo_path,status,submitted_at').eq('status','pending').order('submitted_at',{ascending:true})
    ])
    const error=ordersResult.error||proofResult.error
    if(error)setMessage(error.message)
    else{
      setRows((((ordersResult.data as OrderRow[])||[]).filter(r=>Number(r.paid_amount)<Number(r.total))))
      const proofList=(proofResult.data as OnlineProof[])||[]
      setProofs(proofList)
      const ids=proofList.map(p=>p.order_id).filter(Boolean)
      if(ids.length){
        const {data:custRows}=await supabase.from('v100_orders_view').select('id,customer_name,customer_phone').in('id',ids)
        const map:Record<string,{name:string;phone:string}>={}
        ;((custRows as {id:string;customer_name:string|null;customer_phone:string|null}[])||[]).forEach(c=>{map[c.id]={name:c.customer_name||'',phone:c.customer_phone||''}})
        setProofCustomers(map)
      }else setProofCustomers({})
    }
  },[])
  useEffect(()=>{void load()},[load])

  // Bukti kurir yang belum diperiksa Owner (hanya Owner). Jika SQL 103 belum dijalankan, daftar kosong tanpa pesan galat.
  const loadCourier=useCallback(async()=>{
    if(!isOwner){setCourierProofs([]);setCourierOrders({});return}
    const {data,error}=await supabase.from('v112_delivery_proofs').select('id,order_id,order_no,photo_url,photo_path,note,confirmed_by_name,delivered_at,created_at').is('owner_checked_at',null).order('delivered_at',{ascending:true})
    if(error){if(error.code!=='42703')setCourierMessage('Bukti kurir: '+error.message);setCourierProofs([]);return}
    const list=(data as CourierProof[])||[]
    setCourierProofs(list)
    const ids=list.map(p=>p.order_id).filter(Boolean)
    if(ids.length===0){setCourierOrders({});return}
    const {data:orderRows}=await supabase.from('v100_orders_view').select('id,customer_name,customer_phone,total,paid_amount').in('id',ids)
    const map:Record<string,CourierOrder>={}
    ;((orderRows as CourierOrder[])||[]).forEach(o=>{map[o.id]=o})
    setCourierOrders(map)
  },[isOwner])
  useEffect(()=>{void loadCourier()},[loadCourier])

  // Dibuka dari lonceng / Dashboard (#cek-bukti-kurir, #konfirmasi-online): gulir ke bagian yang dituju satu kali.
  useEffect(()=>{
    if(!hash||scrolledHash.current===hash)return
    const timer=window.setTimeout(()=>{
      const target=document.getElementById(hash.slice(1))
      if(target){target.scrollIntoView({behavior:'smooth',block:'start'});scrolledHash.current=hash}
    },350)
    return()=>window.clearTimeout(timer)
  },[hash,courierProofs.length,proofs.length])

  const courierRemaining=(proof:CourierProof)=>{const o=courierOrders[proof.order_id];return o?Math.max(0,Number(o.total)-Number(o.paid_amount)):0}
  const viewCourierPhoto=(proof:CourierProof)=>{
    const url=proof.photo_url||(proof.photo_path?supabase.storage.from('delivery-proofs').getPublicUrl(proof.photo_path).data.publicUrl:'')
    if(!url){setCourierMessage('Foto tidak ditemukan.');return}
    window.open(url,'_blank','noopener,noreferrer')
  }
  const markCourierChecked=async(proof:CourierProof,result:'delivery_only'|'payment_recorded')=>{
    const {error}=await supabase.rpc('v113190_check_delivery_proof',{p_proof_id:proof.id,p_result:result})
    return error
  }
  const courierDeliveryOnly=async(proof:CourierProof)=>{
    setCourierBusyId(proof.id);setCourierMessage('');setSuccess('')
    const error=await markCourierChecked(proof,'delivery_only')
    if(error)setCourierMessage(error.message)
    else{setSuccess(`Bukti kurir ${proof.order_no} ditandai hanya bukti pengiriman.`);await loadCourier()}
    setCourierBusyId(null)
  }
  const openCourierPay=(proof:CourierProof)=>{setCourierPayId(proof.id);setCourierAmount(courierRemaining(proof));setCourierMethod('cash');setCourierMessage('');setSuccess('')}
  const saveCourierPay=async(proof:CourierProof)=>{
    setCourierBusyId(proof.id);setCourierMessage('');setSuccess('')
    // Ambil sisa tagihan terbaru supaya tidak melebihi tagihan jika nota baru saja dibayar dari tempat lain.
    const fresh=await supabase.from('v100_orders_view').select('total,paid_amount').eq('id',proof.order_id).maybeSingle()
    if(fresh.error||!fresh.data){setCourierMessage(fresh.error?.message||'Nota tidak ditemukan.');setCourierBusyId(null);return}
    const remaining=Math.max(0,Number(fresh.data.total)-Number(fresh.data.paid_amount))
    const pay=Number(courierAmount)
    if(!(pay>0)||pay>remaining){setCourierMessage(remaining<=0?'Nota ini sudah lunas.':`Nominal harus antara Rp 1 dan sisa tagihan ${formatIDR(remaining)}.`);setCourierBusyId(null);return}
    const payment=await supabase.rpc('v100_add_payment',{p_order_id:proof.order_id,p_amount:pay,p_method:courierMethod,p_notes:`Dari bukti kurir ${proof.order_no}`})
    if(payment.error){setCourierMessage(payment.error.message);setCourierBusyId(null);return}
    const error=await markCourierChecked(proof,'payment_recorded')
    if(error)setCourierMessage(`Pembayaran sudah tercatat, tetapi penanda gagal: ${error.message}. Tekan "Hanya bukti kirim" untuk menutup kartu ini. Jangan catat pembayaran lagi.`)
    else setSuccess(`Pembayaran ${proof.order_no} sebesar ${formatIDR(pay)} dicatat dari bukti kurir.`)
    setCourierPayId(null)
    await Promise.all([load(),loadCourier()])
    setCourierBusyId(null)
  }
  useEffect(()=>{
    const orderParam=searchParams.get('order')?.trim()
    if(!orderParam||rows.length===0)return
    setQuery(orderParam)
    const found=rows.find(row=>row.order_no.toLowerCase()===orderParam.toLowerCase())
    if(found)openPay(found)
  },[searchParams,rows])

  const filtered=useMemo(()=>{const k=query.toLowerCase().trim();return !k?rows:rows.filter(r=>`${r.order_no} ${r.customer_name} ${r.customer_phone}`.toLowerCase().includes(k)||amountMatches(query,r.total,r.paid_amount,Math.max(0,Number(r.total)-Number(r.paid_amount))))},[rows,query])
  const receivable=rows.reduce((s,r)=>s+Math.max(0,Number(r.total)-Number(r.paid_amount)),0)

  const openPay=(row:OrderRow)=>{
    setSelected(row)
    setAmount(Number(row.total)-Number(row.paid_amount))
    setMethod('cash')
    setPaymentAction('pay')
    setMessage('')
    setSuccess('')
  }
  const submit=async(e:FormEvent)=>{
    e.preventDefault()
    if(!selected)return

    const remaining=Number(selected.total)-Number(selected.paid_amount)

    // Bayar & Ambil harus melunasi seluruh sisa tagihan.
    const payAmount=paymentAction==='pickup'?remaining:Number(amount)

    if(payAmount<=0||payAmount>remaining){
      setMessage('Nominal pembayaran tidak valid.')
      return
    }

    setBusy(true)
    setMessage('')
    setSuccess('')

    const payment=await supabase.rpc('v100_add_payment',{
      p_order_id:selected.id,
      p_amount:Number(payAmount),
      p_method:method,
      p_notes:paymentAction==='pickup'?'Pembayaran + barang diambil pelanggan':null
    })

    if(payment.error){
      setMessage(payment.error.message)
      setBusy(false)
      return
    }

    if(paymentAction==='pickup'){
      const orderUpdate=await supabase
        .from('v100_orders')
        .update({
          status:'completed',
          updated_at:new Date().toISOString()
        })
        .eq('id',selected.id)

      if(orderUpdate.error){
        setMessage(`Pembayaran berhasil, tetapi status order gagal menjadi Selesai: ${orderUpdate.error.message}`)
        setBusy(false)
        await load()
        return
      }

      setSuccess(`${selected.order_no} sudah LUNAS dan barang tercatat DIAMBIL / SELESAI.`)
    }else{
      setSuccess(`Pembayaran ${selected.order_no} berhasil dicatat.`)
    }

    setSelected(null)
    await load()
    setBusy(false)
  }

  const viewProof=async(proof:OnlineProof)=>{
    const {data,error}=await supabase.storage.from('payment-proofs').createSignedUrl(proof.photo_path,300)
    if(error){setMessage(error.message);return}
    window.open(data.signedUrl,'_blank','noopener,noreferrer')
  }

  const confirmProof=async(proof:OnlineProof,completeOrder=false)=>{
    const order=rows.find(row=>row.id===proof.order_id)
    const custName=proofCustomers[proof.order_id]?.name||order?.customer_name||''
    const confirmation=completeOrder
      ? `${proof.order_no}${custName?` - ${custName}`:''}\nKonfirmasi pembayaran ${formatIDR(Number(proof.amount))} sebagai LUNAS dan barang SUDAH DIAMBIL? Order akan menjadi Selesai.`
      : `${proof.order_no}${custName?` - ${custName}`:''}\nKonfirmasi pembayaran ${formatIDR(Number(proof.amount))} sebagai LUNAS? Status proses laundry TIDAK akan berubah.`

    if(!window.confirm(confirmation))return

    setProofBusyId(proof.id);setMessage('');setSuccess('')
    const {error}=await supabase.rpc('v11326_confirm_payment_proof',{
      p_proof_id:proof.id,
      p_complete_order:completeOrder
    })
    if(error)setMessage(error.message)
    else{
      setSuccess(
        completeOrder
          ? `${proof.order_no} LUNAS dan barang tercatat SUDAH DIAMBIL / SELESAI.`
          : `${proof.order_no} berhasil LUNAS. Status proses laundry tetap tidak berubah.`
      )
      await load()
    }
    setProofBusyId(null)
  }

  const rejectProof=async(proof:OnlineProof)=>{
    const reason=window.prompt('Alasan menolak bukti pembayaran:','Bukti pembayaran belum sesuai.')
    if(reason===null)return
    setProofBusyId(proof.id);setMessage('');setSuccess('')
    const {error}=await supabase.rpc('v1129_reject_payment_proof',{p_proof_id:proof.id,p_reason:reason})
    if(error)setMessage(error.message)
    else{setSuccess(`Bukti ${proof.order_no} ditolak. Pelanggan dapat upload ulang.`);await load()}
    setProofBusyId(null)
  }

  return <>
    <PageHeader eyebrow="KASIR" title="Pembayaran" description="Terima pembayaran atau selesaikan pembayaran sekaligus saat barang diambil pelanggan."/>
    <section className="stats-grid compact-stats">
      <article className="stat-card"><div className="stat-icon"><WalletCards size={22}/></div><div><span>Order Belum Lunas</span><strong>{rows.length}</strong><small>Perlu ditagihkan</small></div></article>
      <article className="stat-card"><div className="stat-icon"><CircleDollarSign size={22}/></div><div><span>Total Piutang</span><strong>{formatIDR(receivable)}</strong><small>Sisa seluruh order</small></div></article>
      <article className="stat-card"><div className="stat-icon"><CreditCard size={22}/></div><div><span>Metode Pembayaran</span><strong>4</strong><small>Tunai, QRIS, transfer, lainnya</small></div></article>
    </section>
    {success&&<div className="success-box payment-success-banner"><CheckCircle2 size={18}/>{success}</div>}
    {isOwner&&<section className="panel online-proof-panel" id="cek-bukti-kurir">
      <div className="online-proof-title">
        <div><b>Cek Bukti Kurir</b><small>Foto dari Konfirmasi Kurir. Periksa apakah itu juga bukti pembayaran.</small></div>
        <span>{courierProofs.length} perlu dicek</span>
      </div>
      {courierMessage&&<div className="error-box inline-message">{courierMessage}</div>}
      {courierProofs.length===0
        ? <div className="mini-empty">Semua bukti kurir sudah dicek.</div>
        : <div className="online-proof-list">{courierProofs.map(proof=>{
            const info=courierOrders[proof.order_id]
            const remaining=courierRemaining(proof)
            const busyNow=courierBusyId===proof.id
            return <article className="online-proof-card" key={proof.id}>
              <div className="online-proof-main">
                <Truck size={20}/>
                <span><b>{proof.order_no}</b>{info?.customer_name&&<em className="online-proof-customer">{info.customer_name}{info.customer_phone?` • ${info.customer_phone}`:''}</em>}<small>Kurir {proof.confirmed_by_name||'-'} • {new Date(proof.delivered_at||proof.created_at).toLocaleString('id-ID')}</small></span>
                <strong>{info?(remaining>0?`Sisa ${formatIDR(remaining)}`:'Lunas'):'—'}</strong>
              </div>
              {proof.note&&<small>Catatan kurir: {proof.note}</small>}
              {courierPayId===proof.id
                ? <div className="modal-form">
                    <label>Nominal Pembayaran<input type="number" min="1" max={remaining} value={courierAmount||''} placeholder="0" onChange={e=>setCourierAmount(Number(e.target.value))}/></label>
                    <label>Metode<select value={courierMethod} onChange={e=>setCourierMethod(e.target.value as Method)}>{Object.entries(methodLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
                    <small>Nominal boleh diubah sesuai yang tertera di foto. Tidak boleh melebihi sisa tagihan.</small>
                    <div className="form-actions">
                      <button type="button" className="secondary-button" disabled={busyNow} onClick={()=>setCourierPayId(null)}>Batal</button>
                      <button type="button" className="primary-button" disabled={busyNow} onClick={()=>void saveCourierPay(proof)}>{busyNow?'Memproses...':'Simpan Pembayaran'}</button>
                    </div>
                  </div>
                : <div className="online-proof-actions">
                    <button type="button" className="secondary-button" onClick={()=>viewCourierPhoto(proof)}><Eye size={15}/>Lihat Foto</button>
                    <button type="button" className="primary-button proof-confirm-button" disabled={busyNow||!info||remaining<=0} title={remaining<=0?'Nota ini sudah lunas':'Foto ini bukti pembayaran: catat pembayaran'} onClick={()=>openCourierPay(proof)}><CheckCircle2 size={15}/>Ini bukti pembayaran, catat</button>
                    <button type="button" className="secondary-button" disabled={busyNow} onClick={()=>void courierDeliveryOnly(proof)}>Hanya bukti kirim, tandai dicek</button>
                  </div>}
            </article>
          })}</div>}
    </section>}
    <section className="panel online-proof-panel" id="konfirmasi-online">
      <div className="online-proof-title">
        <div><b>Konfirmasi Pembayaran Online</b><small>Bukti dari Tracking Pelanggan yang menunggu pengecekan.</small></div>
        <span>{proofs.length} menunggu</span>
      </div>
      {proofs.length===0
        ? <div className="mini-empty">Belum ada bukti pembayaran online yang menunggu konfirmasi.</div>
        : <div className="online-proof-list">{proofs.map(proof=><article className="online-proof-card" key={proof.id}>
            <div className="online-proof-main">
              <Image size={20}/>
              <span><b>{proof.order_no}</b>{(proofCustomers[proof.order_id]?.name||rows.find(r=>r.id===proof.order_id)?.customer_name)&&<em className="online-proof-customer">{proofCustomers[proof.order_id]?.name||rows.find(r=>r.id===proof.order_id)?.customer_name}{(proofCustomers[proof.order_id]?.phone||rows.find(r=>r.id===proof.order_id)?.customer_phone)?` • ${proofCustomers[proof.order_id]?.phone||rows.find(r=>r.id===proof.order_id)?.customer_phone}`:''}</em>}<small>{proof.method==='qris'?'QRIS':'Transfer Bank'} • {new Date(proof.submitted_at).toLocaleString('id-ID')}</small></span>
              <strong>{formatIDR(Number(proof.amount))}</strong>
            </div>
            <div className="online-proof-actions">
              <button type="button" className="secondary-button" onClick={()=>void viewProof(proof)}><Eye size={15}/>Lihat Bukti</button>
              <button
                type="button"
                className="primary-button proof-confirm-button"
                disabled={proofBusyId===proof.id}
                onClick={()=>void confirmProof(proof,false)}
              >
                <CheckCircle2 size={15}/>
                Konfirmasi Lunas
              </button>
              <button
                type="button"
                className="primary-button proof-pickup-button"
                disabled={proofBusyId===proof.id}
                onClick={()=>void confirmProof(proof,true)}
                title="Konfirmasi pembayaran lunas dan barang sudah diterima/diambil pelanggan" 
              >
                <PackageCheck size={15}/>
                Lunas & Ambil Barang
              </button>
              <button type="button" className="secondary-button proof-reject" disabled={proofBusyId===proof.id} onClick={()=>void rejectProof(proof)}><XCircle size={15}/>Tolak</button>
            </div>
          </article>)}</div>}
    </section>

    <section className="panel data-panel"><div className="toolbar"><label className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari order atau pelanggan"/></label><span className="record-count">{filtered.length} tagihan</span></div>
      {message&&<div className="error-box inline-message">{message}</div>}
      <div className="table-wrap"><table><thead><tr><th>Order</th><th>Pelanggan</th><th>Total</th><th>Sudah Bayar</th><th>Sisa</th><th>Status</th><th/></tr></thead><tbody>
      {filtered.length===0&&<tr><td colSpan={7} className="table-empty">Tidak ada tagihan belum lunas.</td></tr>}
      {filtered.map(r=><tr key={r.id}><td><b>{r.order_no}</b></td><td><b>{r.customer_name}</b><small>{r.customer_phone}</small></td><td>{formatIDR(Number(r.total))}</td><td>{formatIDR(Number(r.paid_amount))}</td><td><b>{formatIDR(Number(r.total)-Number(r.paid_amount))}</b></td><td><span className={`badge payment-${r.payment_status}`}>{paymentLabels[r.payment_status]}</span></td><td>
        <div className="payment-row-actions">
          <button className="small-primary" onClick={()=>{
            openPay(r)
            setPaymentAction('pay')
          }}>Bayar</button>
          <button className="small-primary pay-pickup-row" onClick={()=>{
            openPay(r)
            setPaymentAction('pickup')
          }}><PackageCheck size={14}/>Bayar & Ambil</button>
        </div>
      </td></tr>)}
      </tbody></table></div>
    </section>
    <PaymentMethodChange/>
    {selected&&<Modal title={`Pembayaran ${selected.order_no}`} onClose={()=>setSelected(null)}>
      <form className="modal-form" onSubmit={submit}>
        <div className="payment-summary">
          <div><span>Pelanggan</span><b>{selected.customer_name}</b></div>
          <div><span>Status Produksi</span><b>{selected.status==='ready'?'Siap Diambil':selected.status==='completed'?'Selesai':'Masih Diproses'}</b></div>
          <div><span>Sisa Tagihan</span><b>{formatIDR(Number(selected.total)-Number(selected.paid_amount))}</b></div>
        </div>

        <div className="payment-action-cards">
          <button
            type="button"
            className={`payment-action-card ${paymentAction==='pay'?'active':''}`}
            onClick={()=>{
              setPaymentAction('pay')
              setAmount(Number(selected.total)-Number(selected.paid_amount))
            }}
          >
            <CreditCard size={24}/>
            <span><b>Bayar Saja</b><small>Catat pembayaran. Status produksi tidak berubah.</small></span>
          </button>

          <button
            type="button"
            className={`payment-action-card pickup ${paymentAction==='pickup'?'active':''}`}
            onClick={()=>{
              setPaymentAction('pickup')
              setAmount(Number(selected.total)-Number(selected.paid_amount))
            }}
          >
            <PackageCheck size={24}/>
            <span><b>Bayar & Ambil</b><small>Lunasi tagihan dan langsung ubah order menjadi Selesai.</small></span>
          </button>
        </div>

        <label>
          Nominal Pembayaran
          <input
            type="number"
            min="1"
            max={Number(selected.total)-Number(selected.paid_amount)}
            value={paymentAction==='pickup'
              ? Number(selected.total)-Number(selected.paid_amount)
              : (amount||'')}
            placeholder="0"
            onChange={e=>setAmount(Number(e.target.value))}
            disabled={paymentAction==='pickup'}
          />
          {paymentAction==='pickup'&&<small className="payment-full-note">Bayar & Ambil otomatis memakai seluruh sisa tagihan.</small>}
        </label>

        <label>
          Metode
          <select value={method} onChange={e=>setMethod(e.target.value as Method)}>
            {Object.entries(methodLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}
          </select>
        </label>

        {paymentAction==='pickup'&&
          <div className="payment-pickup-warning">
            <PackageCheck size={18}/>
            <span>
              <b>Barang akan dianggap sudah diambil.</b>
              <small>Setelah disimpan, order otomatis keluar dari proses produksi aktif dan status menjadi Selesai.</small>
            </span>
          </div>}

        {message&&<div className="error-box">{message}</div>}

        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setSelected(null)}>Batal</button>
          <button className={`primary-button ${paymentAction==='pickup'?'payment-pickup-submit':''}`} disabled={busy}>
            {busy
              ? 'Memproses...'
              : paymentAction==='pickup'
                ? 'Bayar & Ambil Sekarang'
                : 'Simpan Pembayaran'}
          </button>
        </div>
      </form>
    </Modal>}
  </>
}
