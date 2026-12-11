import { supabase } from './supabase'

// Nama penginput pembayaran (v100_payments.created_by -> profiles.full_name).
// Kalau akun tidak boleh membaca profil tersebut, nama dikosongkan dan tampilan tetap berjalan.
export async function loadPayerNames(ids: Array<string | null | undefined>): Promise<Record<string, string>> {
  const unique = Array.from(new Set(ids.filter((id): id is string => Boolean(id))))
  const names: Record<string, string> = {}
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabase.from('profiles').select('id,full_name').in('id', unique.slice(i, i + 100))
    if (error) return names
    ;((data as Array<{ id: string; full_name: string | null }>) || []).forEach(row => { names[row.id] = row.full_name || '' })
  }
  return names
}
