import {supabase} from './supabase'

export type SignStatus={cash_advance_id:string;employee_id:string;amount:number;issued_at:string;required:boolean;signed_at:string|null;verification_code:string|null}
export type SignReceipt={cash_advance_id:string;number:string;employee_name:string;issued_at:string;amount:number;previous:number;total:number;gross:number;approved_by:string|null;signed_at:string;signature:string;code:string}

const sqlHint=(e:{code?:string;message:string})=>e.code==='PGRST202'||e.code==='42883'?'Jalankan SQL 095 untuk mengaktifkan tanda tangan kasbon.':e.message

export async function loadSignStatus(employeeId?:string):Promise<Record<string,SignStatus>>{
  const {data,error}=await supabase.rpc('v115_cash_advance_sign_status',employeeId?{p_employee_id:employeeId}:{})
  if(error)throw new Error(sqlHint(error))
  const map:Record<string,SignStatus>={}
  for(const row of (Array.isArray(data)?data:[]) as SignStatus[])map[row.cash_advance_id]=row
  return map
}

export async function signCashAdvance(id:string,signature:string,gross:number){
  const {data,error}=await supabase.rpc('v115_sign_cash_advance',{p_cash_advance_id:id,p_signature:signature,p_gross:gross})
  if(error)throw new Error(sqlHint(error))
  return data as {signed_at:string;verification_code:string}
}

export async function loadSignReceipt(id:string):Promise<SignReceipt|null>{
  const {data,error}=await supabase.rpc('v115_cash_advance_receipt',{p_cash_advance_id:id})
  if(error)throw new Error(sqlHint(error))
  return (data||null) as SignReceipt|null
}

const esc=(v:unknown)=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const rp=(v:number)=>'Rp'+Math.round(Number(v||0)).toLocaleString('id-ID')
const when=(v:string)=>new Date(v).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'long',year:'numeric'})
const whenTime=(v:string)=>new Date(v).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace(/\./g,':')+' WIB'

export function signReceiptHtml(r:SignReceipt){
  const row=(a:string,b:string,bold=false)=>`<div class="r${bold?' b':''}"><span>${a}</span><span>${b}</span></div>`
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bukti Kasbon ${esc(r.number)}</title><style>
  body{font:14px/1.5 Arial,sans-serif;color:#111;margin:0;padding:18px;background:#fff}
  .paper{max-width:420px;margin:0 auto}
  h1{font-size:17px;text-align:center;margin:0}.sub{text-align:center;color:#555;margin:0 0 10px}
  hr{border:0;border-top:1px solid #ccd;margin:10px 0}
  .r{display:flex;justify-content:space-between;gap:12px;padding:3px 0}.r.b{font-weight:700;font-size:16px}
  .note{background:#f1f1f1;border-radius:8px;padding:10px;margin:10px 0}
  .sig{border:1px dashed #99a;border-radius:8px;height:110px;display:grid;place-items:center;margin:6px 0 10px}.sig img{max-height:100px;max-width:90%}
  .foot{font-size:12px;color:#556}
  </style></head><body><div class="paper">
  <h1>HappyLaundry</h1><p class="sub">Bukti penerimaan kasbon</p><hr>
  ${row('Nomor kasbon',esc(r.number))}${row('Nama karyawan',esc(r.employee_name))}${row('Tanggal',when(r.issued_at))}
  ${row('Kasbon sebelumnya',rp(r.previous))}${row('Kasbon baru',rp(r.amount))}<hr>
  ${row('Total tanggungan',rp(r.total),true)}${row('Gaji bagi hasil s.d. '+when(r.signed_at),rp(r.gross))}
  <div class="note">Saya menyatakan telah menerima uang sebesar ${rp(r.amount)} dan menyetujui pemotongan gaji bagi hasil saya.</div>
  <div>Tanda tangan karyawan</div><div class="sig"><img src="${esc(r.signature)}" alt="Tanda tangan"></div>
  <div class="r"><span>Dicatat oleh<br><b>${esc(r.approved_by||'-')}</b></span><span style="text-align:right">Status<br><b style="color:#1b7f4b">✓ Uang diterima</b></span></div><hr>
  <div class="foot">Ditandatangani elektronik di aplikasi ${whenTime(r.signed_at)}. Kode verifikasi: ${esc(r.code)}.</div>
  </div></body></html>`
}
