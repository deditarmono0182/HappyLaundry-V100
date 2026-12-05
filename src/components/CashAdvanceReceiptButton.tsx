import {useState} from 'react'
import {loadSignReceipt,signReceiptHtml} from '../lib/cashAdvanceSignature'
import {openReportWindow,showReportPreview} from '../lib/reportPreview'

export function CashAdvanceReceiptButton({cashAdvanceId,label='Lihat Bukti'}:{cashAdvanceId:string;label?:string}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const open=async()=>{
    const preview=openReportWindow();if(!preview)return
    setBusy(true);setError('')
    try{
      const receipt=await loadSignReceipt(cashAdvanceId)
      if(!receipt){preview.close();setError('Bukti belum ada.');return}
      showReportPreview(preview,signReceiptHtml(receipt))
    }catch(e){preview.close();setError(e instanceof Error?e.message:String(e))}
    finally{setBusy(false)}
  }
  return <span className="sign-receipt-button"><button type="button" className="secondary-button" disabled={busy} onClick={open}>{busy?'Membuka…':label}</button>{error&&<small className="sign-error">{error}</small>}</span>
}
