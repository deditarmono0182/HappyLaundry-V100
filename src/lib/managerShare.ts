import {supabase} from './supabase'
import {businessDateKey} from './businessTime'
export type ManagerShareRow={employee_id:string;full_name:string;percent:number;amount:number;updated_at:string}
export type ManagerReport={payroll_month:string;revenue:number;operating:number;employee_cost:number;profit_base:number;reserve_deducted?:number;profit_base_before_reserve?:number;revenue_basis?:'fully_paid_orders';rows:ManagerShareRow[]}
export async function loadManagerReport(month:string):Promise<ManagerReport>{
 const {data,error}=await supabase.rpc('v113151_manager_report',{p_month:`${month.slice(0,7)}-01`})
 if(error)throw new Error(`Bagi hasil pengelola gagal dimuat: ${error.message}. Pastikan SQL 080 sudah dijalankan.`)
 if(!data||!Array.isArray(data.rows))throw new Error('Format bagi hasil pengelola tidak valid.')
 return data as ManagerReport
}
// Laporan rentang tanggal mengalokasikan hak bulanan sesuai proporsi hari,
// mengikuti alokasi tunjangan bulanan. Bukan pencatatan pembayaran kas.
export async function managerSharesForRange(from:string,to:string){
 const result:{month:string;report:ManagerReport;ratio:number}[]=[]
 const todayKey=businessDateKey()
 const cursor=new Date(`${from.slice(0,7)}-01T00:00:00Z`)
 while(cursor.toISOString().slice(0,10)<=to){
  const month=cursor.toISOString().slice(0,7),y=cursor.getUTCFullYear(),m=cursor.getUTCMonth()
  const monthDays=new Date(Date.UTC(y,m+1,0)).getUTCDate()
  // Bulan berjalan: dasar laba hanya berisi order sampai hari ini, jadi pembagi = hari yang sudah berjalan
  // (tidak dikali dua kali). Rentang 1..hari ini = hak bulanan penuh, sama dengan halaman Gaji.
  const days=month===todayKey.slice(0,7)?Number(todayKey.slice(8)):monthDays
  const lo=month===from.slice(0,7)?Number(from.slice(8)):1
  const hi=Math.min(month===to.slice(0,7)?Number(to.slice(8)):monthDays,days)
  result.push({month,report:null as unknown as ManagerReport,ratio:Math.max(0,hi-lo+1)/days})
  cursor.setUTCMonth(m+1)
 }
 for(let offset=0;offset<result.length;offset+=3){
  const batch=result.slice(offset,offset+3)
  const reports=await Promise.all(batch.map(row=>loadManagerReport(row.month)))
  batch.forEach((row,i)=>{row.report=reports[i]})
 }
 return result
}
