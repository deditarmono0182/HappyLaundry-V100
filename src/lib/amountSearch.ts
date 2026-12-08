// Pencarian dengan jumlah rupiah. Mengabaikan "Rp", titik, koma, dan spasi: "Rp 85.000" sama dengan "85000".
// Cocok jika angkanya sama persis dengan salah satu nilai yang diberikan.
export function searchAmount(query:string):number|null{
  const q=String(query||'').trim().toLowerCase()
  if(!/^(rp\.?\s*)?[0-9][0-9.,\s]*$/.test(q))return null
  const digits=q.replace(/[^0-9]/g,'')
  if(!digits||digits.length>12)return null
  return Number(digits)
}
export function amountMatches(query:string,...values:Array<number|string|null|undefined>):boolean{
  const n=searchAmount(query)
  if(n===null)return false
  return values.some(v=>v!==null&&v!==undefined&&Math.round(Number(v))===n)
}
