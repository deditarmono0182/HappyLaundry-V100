import { supabase } from './supabase'

// Nama penginput pembayaran, dari tabel v113182_payment_inputters (diisi otomatis saat pembayaran dicatat).
// Hasil: id pembayaran -> nama. Nama kosong berarti penginput tercatat tetapi namanya tidak diketahui.
// Kalau tabel belum ada atau tidak bisa dibaca, hasilnya kosong dan halaman tetap berjalan.
export async function loadPayerNames(paymentIds: string[]): Promise<Record<string, string>> {
  const ids = Array.from(new Set(paymentIds.filter(Boolean)))
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100))
  const results = await Promise.all(chunks.map(async chunk => {
    const { data, error } = await supabase.from('v113182_payment_inputters').select('payment_id,actor_name').in('payment_id', chunk)
    return error ? [] : ((data as Array<{ payment_id: string; actor_name: string | null }>) || [])
  }))
  const names: Record<string, string> = {}
  results.flat().forEach(row => { names[row.payment_id] = row.actor_name || '' })
  return names
}

export function payerText(names: Record<string, string>, paymentId: string): string {
  const name = names[paymentId]
  return name === undefined ? '' : `oleh ${name || '(tidak diketahui)'}`
}
