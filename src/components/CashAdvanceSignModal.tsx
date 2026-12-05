import {useRef,useState} from 'react'
import {Modal} from './Modal'
import {SignaturePad,type SignaturePadHandle} from './SignaturePad'
import {formatRupiah} from '../lib/format'
import {signCashAdvance} from '../lib/cashAdvanceSignature'

type Props={name:string;cashAdvanceId:string;issuedAt:string;amount:number;previous:number;gross:number;onClose:()=>void;onSigned:()=>void}
export function CashAdvanceSignModal({name,cashAdvanceId,issuedAt,amount,previous,gross,onClose,onSigned}:Props){
  const pad=useRef<SignaturePadHandle|null>(null)
  const [ink,setInk]=useState(false),[agree,setAgree]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const total=previous+amount
  const submit=async()=>{
    const signature=pad.current?.toDataUrl()||''
    if(!signature){setError('Tanda tangan belum diisi.');return}
    setBusy(true);setError('')
    try{await signCashAdvance(cashAdvanceId,signature,gross);onSigned()}
    catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false)}
  }
  return <Modal title="Tanda Tangan Terima Kasbon" onClose={busy?()=>{}:onClose} className="sign-modal">
    <div className="sign-modal-body">
      <div className="sign-rows">
        <div><span>Nama karyawan</span><b>{name}</b></div>
        <div><span>Tanggal</span><b>{new Date(issuedAt).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'long',year:'numeric'})}</b></div>
        <div><span>Kasbon sebelumnya</span><b>{formatRupiah(previous)}</b></div>
        <div><span>Kasbon baru</span><b>{formatRupiah(amount)}</b></div>
        <div className="sign-total"><span>Total tanggungan</span><b>{formatRupiah(total)}</b></div>
        <div><span>Gaji bagi hasil s.d. hari ini</span><b>{formatRupiah(gross)}</b></div>
      </div>
      <div className="sign-statement">Saya menyatakan telah menerima uang sebesar {formatRupiah(amount)} dan menyetujui pemotongan gaji bagi hasil saya.</div>
      <label className="sign-label">Tanda tangan Anda (gambar dengan jari)</label>
      <SignaturePad ref={pad} onChange={setInk}/>
      <div className="sign-pad-tools"><button type="button" className="sign-clear" onClick={()=>pad.current?.clear()} disabled={!ink||busy}>Hapus</button></div>
      <label className="sign-agree"><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/><span>Saya sudah membaca dan menyetujui pernyataan di atas.</span></label>
      {error&&<div className="error-box">{error}</div>}
      <button type="button" className="sign-submit" disabled={!ink||!agree||busy} onClick={submit}>{busy?'Menyimpan…':'Simpan Tanda Tangan'}</button>
      <small>Setelah disimpan, tanda tangan tidak bisa diubah.</small>
    </div>
  </Modal>
}
