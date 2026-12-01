// Rincian jumlah barang per jenis (celana, baju, karpet, ...) yang disimpan di catatan order,
// sehingga tidak perlu SQL baru dan tidak mengubah item layanan atau perhitungan harga.
export type ItemTally={name:string;qty:number}[]
const PREFIX='Rincian barang: '
const clean=(value:string)=>value.replace(/[|,]/g,' ').replace(/\s+/g,' ').trim()
export const tallyTotal=(tally:ItemTally)=>tally.reduce((sum,row)=>sum+Math.max(0,Math.floor(row.qty)),0)
export function tallyText(tally:ItemTally){
  const rows=tally.map(row=>({name:clean(row.name),qty:Math.max(0,Math.floor(row.qty))})).filter(row=>row.name&&row.qty>0)
  if(!rows.length)return ''
  return `${rows.map(row=>`${row.name} ${row.qty}`).join(', ')} (total ${rows.reduce((s,r)=>s+r.qty,0)} pcs)`
}
export function composeNotes(tally:ItemTally,notes:string){
  const text=tallyText(tally),rest=notes.trim()
  return [text?PREFIX+text:'',rest].filter(Boolean).join(' | ')
}
export function splitNotes(notes?:string|null){
  const value=String(notes??'').trim()
  const match=value.match(/^Rincian barang: (.*?\(total \d+ pcs\))(?: \| ([\s\S]*))?$/)
  if(!match)return {tally:'',rest:value}
  return {tally:match[1],rest:(match[2]||'').trim()}
}
