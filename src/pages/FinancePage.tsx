import {FinanceCashAdvanceRequestCenter,type CashAdvanceRequestTab} from '../components/FinanceCashAdvanceRequestCenter'
import {CashAdvanceAdditionRequestModal,type AdditionDraft} from '../components/CashAdvanceAdditionRequests'
import {FinanceCashAdvanceSummary,type FinanceCashAdvanceSummaryRow} from '../components/FinanceCashAdvanceSummary'
import {CashAdvanceWarning} from '../components/CashAdvanceWarning'
import {cashAdvanceBlocked,useCashAdvanceLimit} from '../lib/cashAdvanceLimit'
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, CalendarDays, Eye, FileSpreadsheet, FileText, HandCoins, ImageUp, Percent, Plus,
  Search, Settings2, Pencil, Save, Trash2, TrendingDown, TrendingUp, WalletCards
} from 'lucide-react'
import { Modal } from '../components/Modal'
import { PageHeader } from '../components/PageHeader'
import { StatCard } from '../components/StatCard'
import { useAuth } from '../lib/auth'
import { formatRupiah } from '../lib/format'
import { downloadXls, printPdf } from '../lib/exportData'
import { supabase } from '../lib/supabase'
import { readDashboardPages } from '../lib/dashboardPages'
import { compressImage } from '../lib/imageCompress'
import { loadPayrollExpenseRows, type PayrollExpenseRow } from '../lib/payrollExpense'
import { businessDateKey, businessMonthStartKey } from '../lib/businessTime'
import { ownerDeleteDirect, removeDeleteFiles, requestDelete } from '../lib/deleteApproval'

interface ExpenseCategory{
  id:string
  name:string
  group_name:string
}

interface ManageCategory extends ExpenseCategory{
  is_active:boolean
}

const errText=(e:unknown)=>e instanceof Error?e.message:String((e as {message?:string})?.message||e)
const smallButtonStyle={padding:'4px 10px',minHeight:0,fontSize:13}

interface ExpenseRow{
  id:string
  expense_date:string
  category_id:string|null
  category_name:string
  group_name:string|null
  amount:number
  payment_method:string
  description:string|null
  reference:string|null
  created_at:string
  proof_path?:string|null
  proof_name?:string|null
}

interface OrderSummary{
  id:string
  subtotal:number
  total:number
  paid_amount:number
  status:string
  created_at:string
}

interface PaymentRow{
  id:string
  order_id:string
  amount:number
  created_at:string
}

interface OrderItemRow{
  order_id:string
  service_id:string|null
  subtotal:number
}

interface ServiceRow{
  id:string
  category:string
}

interface RevenueShareSetting{
  id?:string
  category:string
  share_percent:number
}

interface FinanceCashAdvanceEmployee{
  id:string
  full_name:string
  login_id:string
}


const today=()=>businessDateKey()
const monthStart=()=>businessMonthStartKey()

export function FinancePage(){
  const loadSequence=useRef(0)
  const navigate=useNavigate()
  const{profile}=useAuth()
  const isOwner=profile?.role==='owner'

  const [categories,setCategories]=useState<ExpenseCategory[]>([])
  const [expenses,setExpenses]=useState<ExpenseRow[]>([])
  const [payrollExpenses,setPayrollExpenses]=useState<PayrollExpenseRow[]>([])
  const [payments,setPayments]=useState<PaymentRow[]>([])
  const [orders,setOrders]=useState<OrderSummary[]>([])
  const [orderItems,setOrderItems]=useState<OrderItemRow[]>([])
  const [services,setServices]=useState<ServiceRow[]>([])
  const [shareSettings,setShareSettings]=useState<RevenueShareSetting[]>([])

  const [from,setFrom]=useState(monthStart())
  const [to,setTo]=useState(today())
  const [query,setQuery]=useState('')
  const [openDesc,setOpenDesc]=useState<Record<string,boolean>>({})
  const [showZeroCategories,setShowZeroCategories]=useState(false)
  const [open,setOpen]=useState(false)
  const [shareOpen,setShareOpen]=useState(false)
  const [kbOpen,setKbOpen]=useState(false)
  const [bhOpen,setBhOpen]=useState(false)
  const [topMenu,setTopMenu]=useState(false)
  const [rowMenuId,setRowMenuId]=useState<string|null>(null)
  useEffect(()=>{
    if(!topMenu&&rowMenuId===null)return
    const close=()=>{setTopMenu(false);setRowMenuId(null)}
    document.addEventListener('click',close)
    return ()=>document.removeEventListener('click',close)
  },[topMenu,rowMenuId])
  const [shareDraft,setShareDraft]=useState<Record<string,string>>({})
  const [busy,setBusy]=useState(false)
  const [shareBusy,setShareBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [shareMessage,setShareMessage]=useState('')
  const [proofFile,setProofFile]=useState<File|null>(null)
  const [proofPreview,setProofPreview]=useState('')
  const [deleteExpense,setDeleteExpense]=useState<ExpenseRow|null>(null)
  const [deleteReason,setDeleteReason]=useState('')
  const [deletePhrase,setDeletePhrase]=useState('')
  const [deleteBusy,setDeleteBusy]=useState(false)
  const [editExpense,setEditExpense]=useState<ExpenseRow|null>(null)
  const [editBusy,setEditBusy]=useState(false)
  const [editForm,setEditForm]=useState({
    expense_date:'',category_id:'',amount:'',payment_method:'cash',
    description:'',reference:''
  })
  const [cashAdvanceEmployees,setCashAdvanceEmployees]=useState<FinanceCashAdvanceEmployee[]>([])
  const [financeCashAdvances,setFinanceCashAdvances]=useState<FinanceCashAdvanceSummaryRow[]>([])
  const [cashAdvanceSummaryLoading,setCashAdvanceSummaryLoading]=useState(true)
  const [cashAdvanceSummaryError,setCashAdvanceSummaryError]=useState('')
  const [requestParams,setRequestParams]=useSearchParams()
  const requestedTab=requestParams.get('kasbon_requests')
  const [requestTab,setRequestTab]=useState<CashAdvanceRequestTab|null>(()=>requestedTab==='addition'||requestedTab==='correction'||requestedTab==='cancel'?requestedTab:null)
  useEffect(()=>{if(requestedTab==='addition'||requestedTab==='correction'||requestedTab==='cancel')setRequestTab(requestedTab)},[requestedTab,requestParams.get('request_id')])
  const [requestRevision,setRequestRevision]=useState(0)
  const [additionDraft,setAdditionDraft]=useState<AdditionDraft|null>(null)
  const [additionNotice,setAdditionNotice]=useState('')
  const [cashAdvanceOpen,setCashAdvanceOpen]=useState(false)
  const [cashAdvanceBusy,setCashAdvanceBusy]=useState(false)
  const [cashAdvanceOverride,setCashAdvanceOverride]=useState('')
  const [cashAdvanceForm,setCashAdvanceForm]=useState({
    employee_id:'',amount:'',payment_method:'cash',note:''
  })

  const cashAdvanceLimit=useCashAdvanceLimit(cashAdvanceForm.employee_id,cashAdvanceOpen)

  const [form,setForm]=useState({
    expense_date:today(),category_id:'',amount:'',payment_method:'cash',
    description:'',reference:''
  })

  // Kelola kategori pengeluaran (khusus Owner; izin database juga hanya Owner).
  const [catOpen,setCatOpen]=useState(false)
  const [catAll,setCatAll]=useState<ManageCategory[]>([])
  const [catName,setCatName]=useState('')
  const [catGroup,setCatGroup]=useState('Operasional')
  const [catNewGroup,setCatNewGroup]=useState('')
  const [catBusy,setCatBusy]=useState(false)
  const [catMessage,setCatMessage]=useState('')
  const [catNotice,setCatNotice]=useState('')
  const [catDelete,setCatDelete]=useState<{cat:ManageCategory;used:number}|null>(null)
  const catGroups=useMemo(()=>Array.from(new Set(catAll.map(c=>c.group_name))).sort((a,b)=>a.localeCompare(b,'id')),[catAll])

  const reloadCategories=useCallback(async()=>{
    const {data,error}=await supabase.from('v106_expense_categories').select('id,name,group_name,is_active').order('group_name').order('name')
    if(error){setCatMessage(error.message);return null}
    const all=(data as ManageCategory[])||[]
    const active=all.filter(c=>c.is_active)
    setCatAll(all)
    setCategories(active)
    // Jika kategori yang sedang dipilih di form baru saja disembunyikan/dihapus, kosongkan pilihan.
    setForm(f=>active.some(c=>c.id===f.category_id)?f:{...f,category_id:''})
    return all
  },[])

  const openCategoryManager=async()=>{
    setCatMessage('');setCatNotice('');setCatDelete(null);setCatName('');setCatNewGroup('');setCatOpen(true)
    const all=await reloadCategories()
    if(all){
      const groups=Array.from(new Set(all.map(c=>c.group_name)))
      setCatGroup(groups.includes('Operasional')?'Operasional':(groups[0]||'__new'))
    }
  }

  const countCategoryUsage=async(id:string)=>{
    const {count,error}=await supabase.from('v106_expenses').select('id',{count:'exact',head:true}).eq('category_id',id)
    if(error)throw error
    return count||0
  }

  const addCategory=async()=>{
    const name=catName.trim().replace(/\s+/g,' ')
    const group=(catGroup==='__new'?catNewGroup:catGroup).trim().replace(/\s+/g,' ')
    setCatMessage('');setCatNotice('')
    if(name.length<2){setCatMessage('Nama kategori minimal 2 huruf.');return}
    if(!group){setCatMessage('Pilih kelompok atau isi nama kelompok baru.');return}
    const same=catAll.find(c=>c.name.toLowerCase()===name.toLowerCase())
    setCatBusy(true)
    try{
      if(same){
        if(same.is_active){setCatMessage(`Kategori "${same.name}" sudah ada di kelompok ${same.group_name}.`);return}
        const {error}=await supabase.from('v106_expense_categories').update({is_active:true}).eq('id',same.id)
        if(error)throw error
        await reloadCategories()
        setForm(f=>({...f,category_id:same.id}))
        setCatNotice(`Kategori "${same.name}" sudah pernah ada (disembunyikan), sekarang ditampilkan lagi di kelompok ${same.group_name} dan dipilih.`)
      }else{
        const {data,error}=await supabase.from('v106_expense_categories').insert({name,group_name:group,is_active:true}).select('id').single()
        if(error)throw error
        await reloadCategories()
        setForm(f=>({...f,category_id:data.id}))
        setCatNotice(`Kategori "${name}" ditambahkan di kelompok ${group} dan sudah dipilih.`)
        if(catGroup==='__new')setCatGroup(group)
      }
      setCatName('');setCatNewGroup('')
    }catch(e){setCatMessage(errText(e))}
    finally{setCatBusy(false)}
  }

  const askDeleteCategory=async(cat:ManageCategory)=>{
    setCatMessage('');setCatNotice('')
    try{setCatDelete({cat,used:await countCategoryUsage(cat.id)})}
    catch(e){setCatMessage(errText(e))}
  }

  const confirmDeleteCategory=async()=>{
    if(!catDelete)return
    const cat=catDelete.cat
    setCatBusy(true);setCatMessage('');setCatNotice('')
    try{
      // Hitung ulang saat konfirmasi: kategori yang dipakai TIDAK boleh dihapus permanen
      // (relasi pengeluaran akan dikosongkan dan laporan kehilangan kelompoknya).
      const used=await countCategoryUsage(cat.id)
      if(used>0){
        const {error}=await supabase.from('v106_expense_categories').update({is_active:false}).eq('id',cat.id)
        if(error)throw error
        setCatNotice(`Kategori "${cat.name}" disembunyikan dari pilihan (dipakai ${used} pengeluaran). Riwayat lama tidak berubah.`)
      }else{
        const {error}=await supabase.from('v106_expense_categories').delete().eq('id',cat.id)
        if(error)throw error
        setCatNotice(`Kategori "${cat.name}" dihapus.`)
      }
      setCatDelete(null)
      await reloadCategories()
    }catch(e){setCatMessage(errText(e))}
    finally{setCatBusy(false)}
  }

  const reactivateCategory=async(cat:ManageCategory)=>{
    setCatBusy(true);setCatMessage('');setCatNotice('')
    try{
      const {error}=await supabase.from('v106_expense_categories').update({is_active:true}).eq('id',cat.id)
      if(error)throw error
      await reloadCategories()
      setCatNotice(`Kategori "${cat.name}" ditampilkan lagi.`)
    }catch(e){setCatMessage(errText(e))}
    finally{setCatBusy(false)}
  }

  const load=useCallback(async()=>{
    const sequence=++loadSequence.current
    setMessage('')
    const [c,e,p,o,i,s,rs]=await Promise.all([
      supabase.from('v106_expense_categories').select('*').eq('is_active',true).order('group_name').order('name'),
      supabase.from('v106_expenses_view').select('*').gte('expense_date',from).lte('expense_date',to).order('expense_date',{ascending:false}),
      // Dibaca per halaman: tabel ini bisa melewati 1.000 baris (batas Supabase per permintaan).
      readDashboardPages(()=>supabase.from('v100_payments').select('id,order_id,amount,created_at').gte('created_at',`${from}T00:00:00`).lte('created_at',`${to}T23:59:59.999`).order('id',{ascending:true})),
      readDashboardPages(()=>supabase.from('v100_orders_view').select('id,subtotal,total,paid_amount,status,created_at').order('id',{ascending:true})),
      readDashboardPages(()=>supabase.from('v100_order_items').select('order_id,service_id,subtotal').order('id',{ascending:true})),
      supabase.from('v100_services').select('id,category'),
      isOwner
        ? supabase.from('v110_revenue_share_settings').select('id,category,share_percent').order('category')
        : Promise.resolve({data:[] as RevenueShareSetting[],error:null})
    ])

    if(sequence!==loadSequence.current)return
    const error=c.error||e.error||p.error||o.error||i.error||s.error||rs.error
    if(error)setMessage(error.message)
    else{
      setCategories((c.data as ExpenseCategory[])||[])
      setExpenses((e.data as ExpenseRow[])||[])
      setPayments((p.data as PaymentRow[])||[])
      setOrders((o.data as OrderSummary[])||[])
      setOrderItems((i.data as OrderItemRow[])||[])
      setServices((s.data as ServiceRow[])||[])
      setShareSettings((rs.data as RevenueShareSetting[])||[])
      try{
        const payroll=await loadPayrollExpenseRows(from,to)
        if(sequence===loadSequence.current)setPayrollExpenses(payroll)
      }catch(payrollError){
        if(sequence!==loadSequence.current)return
        setPayrollExpenses([])
        setMessage(`Data operasional berhasil dimuat, tetapi gaji belum dapat dihitung: ${payrollError instanceof Error?payrollError.message:String(payrollError)}`)
      }
    }
  },[from,to])

  useEffect(()=>{void load()},[load])


  const loadCashAdvances=useCallback(async()=>{
    setCashAdvanceSummaryLoading(true);setCashAdvanceSummaryError('')
    try{
      const [employeesResult,advancesResult]=await Promise.all([
        supabase.rpc('v113122_finance_list_employees'),
        supabase.rpc('v113139_finance_cash_advance_summary')
      ])
      const error=employeesResult.error||advancesResult.error
      if(error)throw error
      if(!Array.isArray(advancesResult.data))throw new Error('Format ringkasan kasbon tidak valid.')
      setCashAdvanceEmployees((employeesResult.data as FinanceCashAdvanceEmployee[])||[])
      setFinanceCashAdvances(advancesResult.data as FinanceCashAdvanceSummaryRow[])
    }catch(cause){setCashAdvanceSummaryError(String((cause as {message?:string})?.message||cause));setFinanceCashAdvances([])}
    finally{setCashAdvanceSummaryLoading(false)}
  },[])

  useEffect(()=>{void loadCashAdvances()},[loadCashAdvances])

  const allExpenses=useMemo(()=>
    [...expenses,...payrollExpenses].sort((a,b)=>b.expense_date.localeCompare(a.expense_date))
  ,[expenses,payrollExpenses])

  const stats=useMemo(()=>{
    const omzet=payments.reduce((sum,p)=>sum+Number(p.amount||0),0)
    const expense=allExpenses.reduce((sum,e)=>sum+Number(e.amount||0),0)
    const receivable=orders
      .filter(o=>o.status!=='cancelled')
      .reduce((sum,o)=>sum+Math.max(0,Number(o.total||0)-Number(o.paid_amount||0)),0)
    const receivableCount=orders.filter(o=>o.status!=='cancelled'&&Math.max(0,Number(o.total||0)-Number(o.paid_amount||0))>0).length
    return{
      omzet,expense,net:omzet-expense,
      margin:omzet>0?((omzet-expense)/omzet)*100:0,
      receivable,receivableCount
    }
  },[payments,allExpenses,orders])

  const filtered=useMemo(()=>{
    const key=query.toLowerCase().trim()
    if(!key)return allExpenses
    return allExpenses.filter(e=>`${e.category_name} ${e.group_name||''} ${e.description||''} ${e.reference||''}`.toLowerCase().includes(key))
  },[allExpenses,query])

  const grouped=useMemo(()=>{
    const map:Record<string,number>={}
    for(const e of allExpenses)map[e.category_name]=(map[e.category_name]||0)+Number(e.amount||0)
    return Object.entries(map).sort((a,b)=>b[1]-a[1]).slice(0,10)
  },[allExpenses])

  const revenueSharing=useMemo(()=>{
    const serviceCategory=new Map(services.map(service=>[
      service.id,(service.category||'Reguler').trim()||'Reguler'
    ]))

    const itemsByOrder=new Map<string,OrderItemRow[]>()
    for(const item of orderItems){
      const list=itemsByOrder.get(item.order_id)||[]
      list.push(item)
      itemsByOrder.set(item.order_id,list)
    }

    const groupedRevenue:Record<string,number>={}
    const startAt=new Date(`${from}T00:00:00`)
    const endAt=new Date(`${to}T23:59:59.999`)

    // V113.0.76: Bagi hasil kategori mengikuti NILAI BARANG/ORDER MASUK
    // pada periode yang dipilih, sama dengan Dashboard Owner.
    for(const order of orders){
      const createdAt=new Date(order.created_at)
      if(order.status==='cancelled'||createdAt<startAt||createdAt>endAt)continue

      const orderTotal=Math.max(0,Number(order.total||0))
      if(orderTotal<=0)continue

      const items=itemsByOrder.get(order.id)||[]
      const itemTotal=items.reduce((sum,item)=>sum+Math.max(0,Number(item.subtotal||0)),0)

      if(items.length===0||itemTotal<=0){
        groupedRevenue['Reguler']=(groupedRevenue['Reguler']||0)+orderTotal
        continue
      }

      // Alokasikan diskon order secara proporsional ke tiap kategori.
      for(const item of items){
        const subtotal=Math.max(0,Number(item.subtotal||0))
        if(subtotal<=0)continue
        const category=item.service_id
          ? serviceCategory.get(item.service_id)||'Reguler'
          : 'Reguler'
        const allocated=orderTotal*(subtotal/itemTotal)
        groupedRevenue[category]=(groupedRevenue[category]||0)+allocated
      }
    }

    const percentMap=new Map(
      shareSettings.map(setting=>[
        setting.category.toLowerCase(),
        Number(setting.share_percent||0)
      ])
    )

    const allCategories=Array.from(new Set([
      ...services.map(s=>(s.category||'Reguler').trim()||'Reguler'),
      ...shareSettings.map(s=>s.category),
      ...Object.keys(groupedRevenue)
    ])).sort((a,b)=>a.localeCompare(b,'id'))

    const rows=allCategories.map(category=>{
      const revenue=groupedRevenue[category]||0
      const sharePercent=percentMap.get(category.toLowerCase())||0
      const shareAmount=revenue*(sharePercent/100)
      return{category,revenue,sharePercent,shareAmount}
    }).sort((a,b)=>b.revenue-a.revenue)

    const totalRevenue=rows.reduce((sum,row)=>sum+row.revenue,0)
    const totalShare=rows.reduce((sum,row)=>sum+row.shareAmount,0)
    const remaining=totalRevenue-totalShare
    const effectivePercent=totalRevenue>0?(totalShare/totalRevenue)*100:0

    return{rows,totalRevenue,totalShare,remaining,effectivePercent}
  },[orders,orderItems,services,shareSettings,from,to])

  const revenueShareExportOptions=()=>({
    title:'Bagi Hasil per Kategori Layanan',
    filename:`bagi-hasil-${from}-${to}`,
    subtitle:`Periode ${from} s/d ${to}`,
    headers:['Kategori Layanan','Barang / Order Masuk','Persentase (%)','Nilai Bagi Hasil','Sisa Nilai'],
    rows:revenueSharing.rows.map(row=>[
      row.category,
      Math.round(row.revenue),
      row.sharePercent.toFixed(2),
      Math.round(row.shareAmount),
      Math.round(row.revenue-row.shareAmount)
    ]),
    summary:[
      ['Total Barang / Order Masuk',Math.round(revenueSharing.totalRevenue)],
      ['Total Bagi Hasil',Math.round(revenueSharing.totalShare)],
      ['Sisa Setelah Bagi Hasil',Math.round(revenueSharing.remaining)],
      ['Persentase Efektif',`${revenueSharing.effectivePercent.toFixed(2)}%`]
    ] as Array<[string,string|number]>
  })

  const openShareSettings=()=>{
    const draft:Record<string,string>={}
    for(const row of revenueSharing.rows)draft[row.category]=String(row.sharePercent)
    setShareDraft(draft)
    setShareMessage('')
    setShareOpen(true)
  }

  const saveShareSettings=async(event:FormEvent)=>{
    event.preventDefault()
    if(!isOwner){
      setShareMessage('Hanya Owner yang dapat mengubah persentase bagi hasil.')
      return
    }

    const payload=revenueSharing.rows.map(row=>{
      const raw=Number(shareDraft[row.category]??row.sharePercent)
      const percent=Math.max(0,Math.min(100,Number.isFinite(raw)?raw:0))
      return{
        category:row.category.trim(),
        share_percent:percent,
        updated_at:new Date().toISOString()
      }
    })

    setShareBusy(true);setShareMessage('')
    const{error}=await supabase
      .from('v110_revenue_share_settings')
      .upsert(payload,{onConflict:'category'})

    if(error){
      setShareMessage(error.message)
    }else{
      setShareOpen(false)
      await load()
    }
    setShareBusy(false)
  }

  const chooseExpenseProof=async(picked:File|null)=>{
    if(!picked)return
    if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(picked.type)){
      setMessage('Bukti pengeluaran harus JPG, PNG, WEBP, atau PDF.')
      return
    }
    // Foto dari kamera dikecilkan dulu; PDF tidak diubah.
    if(picked.type!=='application/pdf'&&picked.size>30*1024*1024){
      setMessage('Foto terlalu besar (lebih dari 30 MB).')
      return
    }
    const file=picked.type==='application/pdf'?picked:await compressImage(picked)
    if(file.size>5*1024*1024){
      setMessage('Ukuran bukti pengeluaran maksimal 5 MB.')
      return
    }
    setProofFile(file)
    setMessage('')
    if(proofPreview.startsWith('blob:'))URL.revokeObjectURL(proofPreview)
    setProofPreview(file.type==='application/pdf'?'':URL.createObjectURL(file))
  }

  const clearExpenseProof=()=>{
    if(proofPreview.startsWith('blob:'))URL.revokeObjectURL(proofPreview)
    setProofFile(null)
    setProofPreview('')
  }

  const viewExpenseProof=async(row:ExpenseRow|PayrollExpenseRow)=>{
    const proofPath='proof_path' in row?row.proof_path:null
    if(!proofPath)return
    const {data,error}=await supabase.storage.from('expense-proofs').createSignedUrl(proofPath,300)
    if(error){setMessage(error.message);return}
    window.open(data.signedUrl,'_blank','noopener,noreferrer')
  }

  const openEditExpense=(row:ExpenseRow)=>{
    setEditExpense(row)
    setEditForm({
      expense_date:row.expense_date,
      category_id:row.category_id||'',
      amount:String(Number(row.amount||0)),
      payment_method:row.payment_method||'cash',
      description:row.description||'',
      reference:row.reference||''
    })
    setMessage('')
  }

  const saveEditExpense=async()=>{
    if(!editExpense)return
    const category=categories.find(item=>item.id===editForm.category_id)
    // Pengeluaran lama dengan kategori yang sudah disembunyikan: kategori lama boleh dipertahankan.
    const keepOldCategory=!category&&Boolean(editExpense.category_id)&&editForm.category_id===editExpense.category_id
    if(!category&&!keepOldCategory){setMessage('Pilih kategori pengeluaran.');return}
    const amount=Number(editForm.amount)
    if(!Number.isFinite(amount)||amount<=0){setMessage('Nominal harus lebih dari 0.');return}

    setEditBusy(true);setMessage('')
    try{
      const{error}=await supabase
        .from('v106_expenses')
        .update({
          expense_date:editForm.expense_date,
          ...(category?{category_id:category.id,category_name:category.name}:{}),
          amount,
          payment_method:editForm.payment_method,
          description:editForm.description.trim()||null,
          reference:editForm.reference.trim()||null
        })
        .eq('id',editExpense.id)
      if(error)throw error

      setEditExpense(null)
      await load()
    }catch(error){
      setMessage(error instanceof Error?error.message:'Gagal mengubah pengeluaran.')
    }finally{
      setEditBusy(false)
    }
  }

  const save=async(event:FormEvent)=>{
    event.preventDefault()
    const category=categories.find(c=>c.id===form.category_id)
    if(!category){setMessage('Pilih kategori pengeluaran.');return}
    if(Number(form.amount)<=0){setMessage('Nominal harus lebih dari 0.');return}

    setBusy(true);setMessage('')
    let uploadedPath:string|null=null

    try{
      if(proofFile){
        const ext=(proofFile.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'')||'jpg'
        uploadedPath=`${form.expense_date}/${crypto.randomUUID()}.${ext}`
        const upload=await supabase.storage.from('expense-proofs').upload(uploadedPath,proofFile,{
          upsert:false,
          cacheControl:'3600',
          contentType:proofFile.type
        })
        if(upload.error)throw upload.error
      }

      const {error}=await supabase.from('v106_expenses').insert({
        expense_date:form.expense_date,
        category_id:category.id,
        category_name:category.name,
        amount:Number(form.amount),
        payment_method:form.payment_method,
        description:form.description.trim()||null,
        reference:form.reference.trim()||null,
        proof_path:uploadedPath,
        proof_name:proofFile?.name||null
      })
      if(error)throw error

      setOpen(false)
      setForm({expense_date:today(),category_id:'',amount:'',payment_method:'cash',description:'',reference:''})
      clearExpenseProof()
      await load()
    }catch(error){
      if(uploadedPath){
        try{await supabase.storage.from('expense-proofs').remove([uploadedPath])}catch{}
      }
      setMessage(error instanceof Error?error.message:'Gagal menyimpan pengeluaran.')
    }finally{
      setBusy(false)
    }
  }

  const openCashAdvanceInput=()=>{
    setCashAdvanceOverride('')
    setCashAdvanceForm({
      employee_id:cashAdvanceEmployees[0]?.id||'',
      amount:'',
      payment_method:'cash',
      note:''
    })
    setMessage('')
    setCashAdvanceOpen(true)
  }

  const saveFinanceCashAdvance=async(event:FormEvent)=>{
    event.preventDefault()
    const amount=Math.max(0,Number(cashAdvanceForm.amount)||0)
    if(!cashAdvanceForm.employee_id){setMessage('Pilih karyawan.');return}
    if(amount<=0){setMessage('Nominal kas bon harus lebih dari Rp 0.');return}

    if(cashAdvanceBlocked(cashAdvanceLimit,amount,isOwner,cashAdvanceOverride)){setMessage('Periksa batas kasbon dan persetujuan Owner.');return}
    setCashAdvanceBusy(true);setMessage('')
    const {error}=await supabase.rpc('v113137_add_cash_advance',{
      p_employee_id:cashAdvanceForm.employee_id,
      p_amount:amount,
      p_note:cashAdvanceForm.note.trim()||null,
      p_payment_method:cashAdvanceForm.payment_method,
      p_override_reason:cashAdvanceOverride.trim()||null
    })
    if(error){
      setMessage(error.message)
      setCashAdvanceBusy(false)
      cashAdvanceLimit.refresh()
      return
    }

    setCashAdvanceOpen(false)
    setCashAdvanceForm({employee_id:'',amount:'',payment_method:'cash',note:''})
    await Promise.all([loadCashAdvances(),load()])
    setCashAdvanceBusy(false)
  }

  const submitDeleteExpense=async()=>{
    if(!deleteExpense)return
    if(deleteReason.trim().length<5){setMessage('Alasan penghapusan minimal 5 karakter.');return}
    if(isOwner&&deletePhrase!=='HAPUS PENGELUARAN'){
      setMessage('Owner harus mengetik HAPUS PENGELUARAN untuk menghapus langsung.')
      return
    }
    setDeleteBusy(true);setMessage('')
    try{
      if(isOwner){
        const {data,error}=await ownerDeleteDirect('expense',deleteExpense.id,deleteReason.trim())
        if(error)throw error
        await removeDeleteFiles(data)
        window.alert('Pengeluaran berhasil dihapus oleh Owner.')
      }else{
        const {error}=await requestDelete('expense',deleteExpense.id,deleteReason.trim())
        if(error)throw error
        window.dispatchEvent(new Event('happylaundry-delete-requests-changed'))
        window.alert('Permintaan hapus pengeluaran sudah dikirim ke Owner.')
      }
      setDeleteExpense(null);setDeleteReason('');setDeletePhrase('')
      await load()
    }catch(error){
      setMessage(error instanceof Error?error.message:'Permintaan hapus gagal.')
    }finally{setDeleteBusy(false)}
  }

  const exportCSV=()=>{
    const rows=[
      ['Tanggal','Kategori','Grup','Nominal','Metode','Keterangan','Referensi'],
      ...filtered.map(e=>[e.expense_date,e.category_name,e.group_name||'',e.amount,e.payment_method,e.description||'',e.reference||''])
    ]
    const csv=rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n')
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'})
    const url=URL.createObjectURL(blob)
    const a=document.createElement('a')
    a.href=url
    a.download=`pengeluaran-${from}-${to}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return <>
    <PageHeader
      eyebrow="FINANCE & ACCOUNTING"
      title="Keuangan"
      description={isOwner
        ? "Pantau pemasukan, pengeluaran, piutang, laba bersih, dan bagi hasil per kategori layanan."
        : "Catat dan pantau pengeluaran operasional sesuai hak akses karyawan."}
      action={<div className="finance-actions">
        <button className="secondary-button cash-advance-input-button" onClick={openCashAdvanceInput}><HandCoins size={17}/>Input Kas Bon</button>
        <button className="primary-button" onClick={()=>setOpen(true)}><Plus size={17}/>Tambah Pengeluaran</button>
        <div className="fin-more">
          <button type="button" className="secondary-button" aria-label="Menu lainnya" aria-expanded={topMenu} onClick={e=>{e.stopPropagation();setTopMenu(o=>!o);setRowMenuId(null)}}>⋯</button>
          {topMenu&&<div className="fin-pop" role="menu"><button type="button" role="menuitem" onClick={()=>{setTopMenu(false);exportCSV()}}><FileSpreadsheet size={16}/>Export CSV</button></div>}
        </div>
      </div>}
    />

    {!isOwner&&<details className="employee-finance-note">
      <summary><b>Akses Karyawan: Keuangan</b></summary>
      <span>Anda dapat mencatat pengeluaran dan kas bon karyawan. Kas bon dicatat sebagai kas keluar + piutang karyawan, bukan biaya laba rugi. Pengaturan Bagi Hasil hanya tersedia untuk Owner.</span>
    </details>}

    <section className="panel finance-cash-advance-panel fin-card-panel">
      <button type="button" className="fin-card-open" onClick={()=>setKbOpen(true)}>
        <span className="fin-card-title"><b>Kas Bon Karyawan</b><small>Ketuk untuk laporan, input, dan pengajuan</small></span>
        <span className="fin-card-value"><small>Sisa piutang karyawan</small><b>{formatRupiah(financeCashAdvances.reduce((sum,row)=>sum+Number(row.remaining_amount||0),0))}</b></span>
        <span className="fin-card-chev" aria-hidden="true">›</span>
      </button>
      {additionNotice&&<div className="success-box" role="status">{additionNotice} Lihat statusnya melalui Pengajuan Tambahan Kasbon di halaman ini.</div>}
      {requestTab&&<FinanceCashAdvanceRequestCenter showHistory={requestParams.get('kasbon_history')==='1'} focusRequestId={requestParams.get('request_id')||undefined} key={`${requestRevision}:${requestParams.get('request_id')||''}:${requestParams.get('kasbon_history')||''}`} tab={requestTab} isOwner={isOwner} onClose={()=>{setRequestTab(null);setRequestParams(previous=>{const next=new URLSearchParams(previous);next.delete('kasbon_requests');next.delete('kasbon_history');next.delete('request_id');return next},{replace:true})}} onChanged={async()=>{await Promise.all([loadCashAdvances(),load()])}}/>}
    </section>
    {kbOpen&&<Modal title="Kas Bon Karyawan" className="fin-kb-modal" onClose={()=>setKbOpen(false)}>
      <p className="fin-kb-lead">Saat kas bon diberikan, Kas Harian berkurang. Saldo kas bon tetap menjadi piutang karyawan dan tidak masuk biaya operasional.</p>
      <div className="fin-menu-list">
        <button type="button" onClick={()=>{setKbOpen(false);navigate('/finance/cash-advances')}}><span>Laporan Seluruh Karyawan</span><span aria-hidden="true">›</span></button>
        <button type="button" onClick={()=>{setKbOpen(false);openCashAdvanceInput()}}><span>Input Kas Bon</span><span aria-hidden="true">›</span></button>
        <button type="button" onClick={()=>{setKbOpen(false);setRequestTab('addition')}}><span>Pengajuan Tambahan Kasbon</span><span aria-hidden="true">›</span></button>
        <button type="button" onClick={()=>{setKbOpen(false);setRequestTab('correction')}}><span>Pengajuan Koreksi Kasbon</span><span aria-hidden="true">›</span></button>
        <button type="button" onClick={()=>{setKbOpen(false);setRequestTab('cancel')}}><span>Pengajuan Batal Kasbon</span><span aria-hidden="true">›</span></button>
      </div>
      {cashAdvanceSummaryLoading?<p role="status">Memuat total kasbon per karyawan...</p>:cashAdvanceSummaryError?<div className="error-box">Gagal mengambil ringkasan kasbon: {cashAdvanceSummaryError}. Pastikan SQL 074 sudah dijalankan. <button type="button" className="secondary-button" onClick={()=>void loadCashAdvances()}>Coba Lagi</button></div>:<FinanceCashAdvanceSummary rows={financeCashAdvances} onSelect={id=>{setKbOpen(false);navigate(`/finance/cash-advances?employee=${encodeURIComponent(id)}`)}}/>}
      <details className="finance-kasbon-notes"><summary>ⓘ Penjelasan kasbon</summary><div className="finance-cash-advance-footnote">Pembayaran dicatat Owner melalui Absensi & Gaji → Potongan Kasbon: potong gaji, tunai, atau transfer. Tunai/transfer tercatat di Kas Harian dan tidak menjadi omzet laundry.</div></details>
    </Modal>}

    <section className="panel finance-filter">
      <label>Dari<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Sampai<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
      <div><CalendarDays size={18}/><span>{isOwner?'Periode laporan & bagi hasil':'Periode pengeluaran'}</span></div>
    </section>

    <section className="stats-grid finance-stats">
      <button type="button" className="finance-click-stat finance-income-click" onClick={()=>navigate('/finance/income')} title="Buka daftar pemasukan">
        <StatCard icon={TrendingUp} label="Pemasukan" value={formatRupiah(stats.omzet)} caption={`${payments.length} pembayaran • Klik untuk lihat`}/>
      </button>
      <button type="button" className="finance-click-stat finance-expense-click" onClick={()=>navigate('/finance/expenses')} title="Buka daftar pengeluaran">
        <StatCard icon={TrendingDown} label="Pengeluaran" value={formatRupiah(stats.expense)} caption={`${expenses.length} operasional + ${payrollExpenses.length} payroll lengkap • Klik untuk lihat`}/>
      </button>
      <StatCard icon={WalletCards} label="Laba Bersih" value={formatRupiah(stats.net)} caption={`Margin ${stats.margin.toFixed(1)}%`}/>
      <button type="button" className="finance-click-stat" onClick={()=>navigate('/receivables')} title="Buka daftar piutang">
        <StatCard icon={AlertTriangle} label="Piutang" value={formatRupiah(stats.receivable)} caption={`${stats.receivableCount} order belum lunas • Klik untuk lihat`}/>
      </button>
    </section>

    {isOwner&&<>
    <section className="panel fin-bh-card fin-card-panel">
      <button type="button" className="fin-card-open" onClick={()=>setBhOpen(true)}>
        <span className="fin-card-title"><b>Bagi Hasil per Kategori</b><small>Dari {formatRupiah(revenueSharing.totalRevenue)} order masuk • ketuk untuk rincian</small></span>
        <span className="fin-card-value"><small>Total bagi hasil</small><b>{formatRupiah(revenueSharing.totalShare)}</b></span>
        <span className="fin-card-chev" aria-hidden="true">›</span>
      </button>
    </section>
    {bhOpen&&<Modal title="Bagi Hasil per Kategori Layanan" className="fin-bh-modal" onClose={()=>setBhOpen(false)}>
    <div className="revenue-share-panel">
      <div className="revenue-share-heading">
        <div>
          <span className="eyebrow">REVENUE SHARING</span>
          <h3>Bagi Hasil per Kategori Layanan</h3>
          <p>Persentase diterapkan ke nilai barang / order masuk pada periode yang dipilih, sama seperti Dashboard Owner.</p>
        </div>
        <div className="revenue-share-actions">
          <button type="button" className="secondary-button" onClick={()=>downloadXls(revenueShareExportOptions())}>
            <FileSpreadsheet size={16}/>XLS
          </button>
          <button type="button" className="secondary-button" onClick={()=>printPdf(revenueShareExportOptions())}>
            <FileText size={16}/>PDF
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={()=>{setBhOpen(false);openShareSettings()}}
            disabled={!isOwner}
            title={isOwner?'Ubah persentase bagi hasil':'Hanya Owner yang dapat mengubah persentase'}
          >
            <Settings2 size={17}/>Atur Persentase
          </button>
        </div>
      </div>

      <div className="revenue-share-summary">
        <div>
          <span>Barang / Order Masuk</span>
          <strong>{formatRupiah(revenueSharing.totalRevenue)}</strong>
          <small>Nilai order masuk periode ini</small>
        </div>
        <div className="share-total">
          <span>Total Bagi Hasil</span>
          <strong>{formatRupiah(revenueSharing.totalShare)}</strong>
          <small>Akumulasi seluruh kategori</small>
        </div>
        <div>
          <span>Sisa Setelah Bagi Hasil</span>
          <strong>{formatRupiah(revenueSharing.remaining)}</strong>
          <small>Nilai order kategori - bagi hasil</small>
        </div>
        <div>
          <span>Persentase Efektif</span>
          <strong>{revenueSharing.effectivePercent.toFixed(2)}%</strong>
          <small>Terhadap total nilai order kategori</small>
        </div>
      </div>

      <div className="table-wrap revenue-share-table">
        <table>
          <thead>
            <tr>
              <th>Kategori Layanan</th>
              <th>Barang / Order Masuk</th>
              <th>Persentase</th>
              <th>Nilai Bagi Hasil</th>
              <th>Sisa Nilai</th>
            </tr>
          </thead>
          <tbody>
            {revenueSharing.rows.filter((row:{revenue:number;shareAmount:number})=>showZeroCategories||row.revenue>0||row.shareAmount>0).map(row=><tr key={row.category}>
              <td><b>{row.category}</b></td>
              <td><b>{formatRupiah(row.revenue)}</b></td>
              <td><span className="share-percent-badge"><Percent size={13}/>{row.sharePercent.toFixed(2)}%</span></td>
              <td><b className="share-amount">{formatRupiah(row.shareAmount)}</b></td>
              <td>{formatRupiah(row.revenue-row.shareAmount)}</td>
            </tr>)}
            {revenueSharing.rows.length===0&&<tr><td colSpan={5} className="table-empty">Belum ada kategori layanan.</td></tr>}
          </tbody>
        </table>
      </div>
      {revenueSharing.rows.filter((row:{revenue:number;shareAmount:number})=>!(row.revenue>0||row.shareAmount>0)).length>0&&<button type="button" className="secondary-button revenue-zero-toggle" onClick={()=>setShowZeroCategories(!showZeroCategories)}>{showZeroCategories?'Sembunyikan kategori Rp 0':`Tampilkan ${revenueSharing.rows.filter((row:{revenue:number;shareAmount:number})=>!(row.revenue>0||row.shareAmount>0)).length} kategori Rp 0`}</button>}
    </div>
    </Modal>}
    </>}

    <section className="finance-grid">
      <article className="panel data-panel">
        <div className="toolbar">
          <label className="search-box"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari kategori atau keterangan"/></label>
          <span className="record-count">{filtered.length} pengeluaran</span>
        </div>
        {message&&<div className="error-box inline-message">{message}</div>}
        {grouped.length>0&&<div className="fin-tops"><span>Terbesar:</span>{grouped.slice(0,3).map(([name,value])=><span className="fin-top-chip" key={name}>{name} <b>{formatRupiah(value)}</b></span>)}</div>
        }
        <div className="table-wrap"><table>
          <thead><tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th>Nominal</th><th aria-label="Aksi"/></tr></thead>
          <tbody>
            {filtered.map(row=>{
              const isPayroll=row.payment_method==='payroll'
              const proof='proof_path' in row&&row.proof_path
              return <tr key={row.id}>
              <td>{new Date(`${row.expense_date}T00:00:00`).toLocaleDateString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric'})}</td>
              <td><b>{row.category_name}</b> <span className={`fin-chip ${isPayroll?'payroll-expense-badge':''}`}>{isPayroll?'GAJI':row.payment_method.toUpperCase()}</span>{row.group_name&&<small className="table-sub">{row.group_name}</small>}</td>
              <td className="expense-desc-cell"><span className={`expense-desc ${openDesc[row.id]?'is-open':''}`} title={row.description||''} onClick={()=>setOpenDesc({...openDesc,[row.id]:!openDesc[row.id]})}>{row.description||'-'}</span>{row.reference&&<small className="table-sub">Ref: {row.reference}</small>}</td>
              <td><b>{formatRupiah(Number(row.amount))}</b></td>
              <td className="fin-row-menu">{(!isPayroll||proof)
                ? <><button type="button" className="fin-dots" aria-label="Aksi pengeluaran" aria-expanded={rowMenuId===row.id} onClick={e=>{e.stopPropagation();setRowMenuId(rowMenuId===row.id?null:row.id);setTopMenu(false)}}>⋯</button>
                  {rowMenuId===row.id&&<div className="fin-pop" role="menu">
                    {proof&&<button type="button" role="menuitem" onClick={()=>{setRowMenuId(null);void viewExpenseProof(row)}}><Eye size={15}/>Lihat Bukti</button>}
                    {!isPayroll&&<button type="button" role="menuitem" onClick={()=>{setRowMenuId(null);openEditExpense(row as ExpenseRow)}}><Pencil size={15}/>Edit</button>}
                    {!isPayroll&&<button type="button" role="menuitem" onClick={()=>{setRowMenuId(null);setDeleteExpense(row as ExpenseRow);setDeleteReason('');setDeletePhrase('');setMessage('')}}><Trash2 size={15}/>{isOwner?'Hapus':'Ajukan Hapus'}</button>}
                  </div>}</>
                : <span className="expense-proof-empty">-</span>}</td>
            </tr>})}
            {filtered.length===0&&<tr><td colSpan={5} className="table-empty">Belum ada pengeluaran di periode ini.</td></tr>}
          </tbody>
        </table></div>
      </article>

    </section>

    {editExpense&&<Modal title="Edit Pengeluaran" onClose={()=>setEditExpense(null)}>
      <div className="modal-form expense-edit-form">
        <div className="expense-edit-note">
          <Pencil size={19}/>
          <div><b>Koreksi pengeluaran</b><span>Perbaiki data tanpa perlu menghapus lalu input ulang. Bukti nota lama tetap dipertahankan.</span></div>
        </div>

        <div className="form-grid-two">
          <label>Tanggal
            <input type="date" value={editForm.expense_date} onChange={e=>setEditForm({...editForm,expense_date:e.target.value})}/>
          </label>
          <label>Kategori
            <select value={editForm.category_id} onChange={e=>setEditForm({...editForm,category_id:e.target.value})}>
              <option value="">Pilih kategori</option>
              {editExpense.category_id&&!categories.some(c=>c.id===editExpense.category_id)&&<option value={editExpense.category_id}>{editExpense.group_name?`${editExpense.group_name} — `:''}{editExpense.category_name} (disembunyikan)</option>}
              {categories.map(category=><option key={category.id} value={category.id}>{category.group_name} — {category.name}</option>)}
            </select>
          </label>
        </div>

        <div className="form-grid-two">
          <label>Nominal
            <input type="number" min="1" step="1" value={editForm.amount} onChange={e=>setEditForm({...editForm,amount:e.target.value})}/>
          </label>
          <label>Metode
            <select value={editForm.payment_method} onChange={e=>setEditForm({...editForm,payment_method:e.target.value})}>
              <option value="cash">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
              <option value="other">Lainnya</option>
            </select>
          </label>
        </div>

        <label>Keterangan
          <textarea rows={3} value={editForm.description} onChange={e=>setEditForm({...editForm,description:e.target.value})}/>
        </label>
        <label>Referensi
          <input value={editForm.reference} onChange={e=>setEditForm({...editForm,reference:e.target.value})}/>
        </label>

        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setEditExpense(null)}>Batal</button>
          <button type="button" className="primary-button" disabled={editBusy} onClick={()=>void saveEditExpense()}>
            <Save size={15}/>{editBusy?'Menyimpan...':'Simpan Perubahan'}
          </button>
        </div>
      </div>
    </Modal>}

    {deleteExpense&&<Modal title={`${isOwner?'Hapus':'Ajukan Hapus'} Pengeluaran`} onClose={()=>setDeleteExpense(null)}>
      <div className="modal-form delete-request-form">
        <div className="delete-request-warning">
          <AlertTriangle size={20}/>
          <div><b>{isOwner?'Penghapusan permanen':'Memerlukan persetujuan Owner'}</b>
          <span>{isOwner?'Pengeluaran dan bukti nota terkait akan dihapus.':'Data tetap ada sampai Owner menyetujui.'}</span></div>
        </div>
        <div className="delete-expense-summary"><span>{deleteExpense.category_name}</span><b>{formatRupiah(Number(deleteExpense.amount))}</b></div>
        <label>Alasan Penghapusan<textarea rows={3} value={deleteReason} onChange={e=>setDeleteReason(e.target.value)} placeholder="Contoh: salah nominal / duplikat"/></label>
        {isOwner&&<label>Konfirmasi Owner<input value={deletePhrase} onChange={e=>setDeletePhrase(e.target.value)} placeholder="Ketik HAPUS PENGELUARAN"/></label>}
        {message&&<div className="error-box">{message}</div>}
        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setDeleteExpense(null)}>Batal</button>
          <button type="button" className={isOwner?'danger-button':'primary-button'} disabled={deleteBusy} onClick={()=>void submitDeleteExpense()}>
            <Trash2 size={15}/>{deleteBusy?'Memproses...':isOwner?'Hapus Pengeluaran':'Kirim ke Owner'}
          </button>
        </div>
      </div>
    </Modal>}

    {isOwner&&shareOpen&&<Modal title="Atur Persentase Bagi Hasil" onClose={()=>setShareOpen(false)}>
      <form className="modal-form share-settings-form" onSubmit={saveShareSettings}>
        <div className="share-settings-note">
          <Percent size={20}/>
          <div>
            <b>Persentase per kategori layanan</b>
            <span>Nilai dapat diubah kapan saja oleh Owner. Rentang 0% sampai 100%.</span>
          </div>
        </div>

        <div className="share-settings-list">
          {revenueSharing.rows.map(row=><label key={row.category}>
            <span><b>{row.category}</b><small>Omzet saat ini {formatRupiah(row.revenue)}</small></span>
            <div className="share-percent-input">
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={shareDraft[row.category]??String(row.sharePercent)}
                onChange={e=>setShareDraft({...shareDraft,[row.category]:e.target.value})}
              />
              <span>%</span>
            </div>
          </label>)}
        </div>

        {shareMessage&&<div className="error-box">{shareMessage}</div>}
        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setShareOpen(false)}>Batal</button>
          <button className="primary-button" disabled={shareBusy}>{shareBusy?'Menyimpan...':'Simpan Persentase'}</button>
        </div>
      </form>
    </Modal>}

    {additionDraft&&<CashAdvanceAdditionRequestModal initial={additionDraft} onClose={()=>setAdditionDraft(null)} onSent={async()=>{setAdditionNotice('Pengajuan terkirim dan menunggu Owner. Saldo kasbon dan Kas Harian belum berubah.');setRequestTab('addition');setRequestRevision(v=>v+1)}}/>}

    {cashAdvanceOpen&&<Modal title="Input Kas Bon Karyawan" onClose={()=>!cashAdvanceBusy&&setCashAdvanceOpen(false)}>
      <form className="modal-form" onSubmit={saveFinanceCashAdvance}>
        <div className="info-box">Kas bon akan tercatat sebagai <b>Kas Keluar</b> di Kas Harian dan sebagai <b>Piutang Karyawan</b>. Kas bon tidak dihitung sebagai biaya operasional/laba rugi.</div>
        <label>Karyawan
          <select value={cashAdvanceForm.employee_id} onChange={e=>{setCashAdvanceOverride('');setCashAdvanceForm({...cashAdvanceForm,employee_id:e.target.value})}} required>
            <option value="">Pilih karyawan</option>
            {cashAdvanceEmployees.map(employee=><option value={employee.id} key={employee.id}>{employee.full_name} — {employee.login_id}</option>)}
          </select>
        </label>
        <label>Nominal Kas Bon
          <input type="number" min="1" value={cashAdvanceForm.amount} onChange={e=>setCashAdvanceForm({...cashAdvanceForm,amount:e.target.value})} placeholder="Contoh: 500000" required/>
        </label>
        <CashAdvanceWarning state={cashAdvanceLimit} amount={Number(cashAdvanceForm.amount)} owner={isOwner} reason={cashAdvanceOverride} onReason={setCashAdvanceOverride} onRefresh={cashAdvanceLimit.refresh} requestAllowed/>
        <label>Uang Diberikan Melalui
          <select value={cashAdvanceForm.payment_method} onChange={e=>setCashAdvanceForm({...cashAdvanceForm,payment_method:e.target.value})}>
            <option value="cash">Tunai</option>
            <option value="transfer">Transfer</option>
            <option value="qris">QRIS</option>
            <option value="other">Lainnya</option>
          </select>
        </label>
        <label>Keterangan
          <textarea rows={3} value={cashAdvanceForm.note} onChange={e=>setCashAdvanceForm({...cashAdvanceForm,note:e.target.value})} placeholder="Contoh: Kas bon kebutuhan keluarga"/>
        </label>
        {message&&<div className="error-box">{message}</div>}
        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setCashAdvanceOpen(false)} disabled={cashAdvanceBusy}>Batal</button>
          {!isOwner&&<button type="button" className="secondary-button" disabled={cashAdvanceBusy} onClick={()=>{setCashAdvanceOpen(false);setAdditionDraft({...cashAdvanceForm})}}>Ajukan Tambahan Kasbon</button>}
          <button className="primary-button" disabled={cashAdvanceBusy||!cashAdvanceForm.employee_id||Number(cashAdvanceForm.amount)<=0||cashAdvanceBlocked(cashAdvanceLimit,Number(cashAdvanceForm.amount),isOwner,cashAdvanceOverride)}><HandCoins size={16}/>{cashAdvanceBusy?'Menyimpan...':'Simpan Kas Bon'}</button>
        </div>
      </form>
    </Modal>}

    {open&&<Modal title="Tambah Pengeluaran" onClose={()=>{setOpen(false);clearExpenseProof()}}>
      <form className="modal-form" onSubmit={save}>
        <div className="form-grid-two">
          <label>Tanggal<input type="date" value={form.expense_date} onChange={e=>setForm({...form,expense_date:e.target.value})} required/></label>
          <label>Kategori<select value={form.category_id} onChange={e=>setForm({...form,category_id:e.target.value})} required>
            <option value="">Pilih kategori</option>
            {Array.from(new Set(categories.map(c=>c.group_name))).map(group=><optgroup key={group} label={group}>
              {categories.filter(c=>c.group_name===group).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>)}
          </select></label>
        </div>
        {isOwner&&<div><button type="button" className="secondary-button" style={smallButtonStyle} onClick={()=>{if(catOpen)setCatOpen(false);else void openCategoryManager()}}>{catOpen?'Tutup kelola kategori':'Kelola kategori (tambah / hapus)'}</button></div>}
        {isOwner&&catOpen&&<div className="expense-category-manager" style={{border:'1px solid rgba(128,128,128,.35)',borderRadius:12,padding:12,display:'grid',gap:10}}>
          <small>Kategori yang sudah dipakai pengeluaran tidak dihapus permanen, hanya disembunyikan dari pilihan, supaya laporan lama tetap utuh.</small>
          <label>Nama Kategori Baru<input value={catName} maxLength={60} placeholder="Contoh: Seragam Karyawan" onChange={e=>setCatName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void addCategory()}}}/></label>
          <label>Kelompok<select value={catGroup} onChange={e=>setCatGroup(e.target.value)}>
            {catGroups.map(g=><option key={g} value={g}>{g}</option>)}
            <option value="__new">+ Kelompok baru...</option>
          </select></label>
          {catGroup==='__new'&&<label>Nama Kelompok Baru<input value={catNewGroup} maxLength={40} placeholder="Contoh: Perlengkapan" onChange={e=>setCatNewGroup(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void addCategory()}}}/></label>}
          <div><button type="button" className="primary-button" disabled={catBusy} onClick={()=>void addCategory()}><Plus size={15}/>Tambah Kategori</button></div>
          {catMessage&&<div className="error-box">{catMessage}</div>}
          {catNotice&&<div className="success-box" role="status">{catNotice}</div>}
          {catDelete&&<div className="delete-request-warning" role="alertdialog" aria-label="Konfirmasi hapus kategori">
            <AlertTriangle size={20}/>
            <div>
              <b>{catDelete.used>0?`Sembunyikan "${catDelete.cat.name}"?`:`Hapus "${catDelete.cat.name}"?`}</b>
              <span>{catDelete.used>0?`Kategori ini sudah dipakai ${catDelete.used} pengeluaran, jadi hanya disembunyikan dari pilihan. Riwayat dan laporan lama tidak berubah.`:'Kategori ini belum pernah dipakai, jadi akan dihapus permanen.'}</span>
              <div className="form-actions">
                <button type="button" className="secondary-button" disabled={catBusy} onClick={()=>setCatDelete(null)}>Batal</button>
                <button type="button" className={catDelete.used>0?'primary-button':'danger-button'} disabled={catBusy} onClick={()=>void confirmDeleteCategory()}>{catBusy?'Memproses...':catDelete.used>0?'Sembunyikan':'Hapus Permanen'}</button>
              </div>
            </div>
          </div>}
          <b>Daftar Kategori</b>
          <div style={{maxHeight:'34vh',overflowY:'auto',display:'grid',gap:10}}>
            {catGroups.map(group=><div key={group}>
              <small><b>{group}</b></small>
              {catAll.filter(c=>c.group_name===group).map(c=><div key={c.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,padding:'6px 0',borderTop:'1px solid rgba(128,128,128,.2)'}}>
                <span>{c.name}{!c.is_active&&<span className="badge" style={{marginLeft:8}}>Disembunyikan</span>}</span>
                {c.is_active
                  ? <button type="button" className="secondary-button" style={smallButtonStyle} disabled={catBusy} onClick={()=>void askDeleteCategory(c)}><Trash2 size={13}/>Hapus</button>
                  : <button type="button" className="secondary-button" style={smallButtonStyle} disabled={catBusy} onClick={()=>void reactivateCategory(c)}>Tampilkan lagi</button>}
              </div>)}
            </div>)}
          </div>
        </div>}
        <div className="form-grid-two">
          <label>Nominal<input type="number" min="1" step="1" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})} required/></label>
          <label>Metode Pembayaran<select value={form.payment_method} onChange={e=>setForm({...form,payment_method:e.target.value})}>
            <option value="cash">Tunai</option><option value="qris">QRIS</option><option value="transfer">Transfer</option><option value="bank">Bank</option><option value="other">Lainnya</option>
          </select></label>
        </div>
        <label>Keterangan<input value={form.description} onChange={e=>setForm({...form,description:e.target.value})} placeholder="Contoh: Gaji Agustus"/></label>
        <label>Referensi<input value={form.reference} onChange={e=>setForm({...form,reference:e.target.value})} placeholder="No. invoice / struk / slip"/></label>

        <div className="expense-proof-section">
          <span className="expense-proof-label">Nota / Bukti Pengeluaran</span>
          <label className="expense-proof-upload">
            <ImageUp size={22}/>
            <span>
              <b>{proofFile?'Ganti Bukti':'Upload / Foto Nota'}</b>
              <small>Foto otomatis dikecilkan • PDF maksimal 5 MB</small>
            </span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              capture="environment"
              onChange={e=>chooseExpenseProof(e.target.files?.[0]||null)}
            />
          </label>
          {proofFile&&<div className="expense-proof-selected">
            {proofPreview
              ? <img src={proofPreview} alt="Preview nota pengeluaran"/>
              : <FileText size={30}/>}
            <span><b>{proofFile.name}</b><small>{(proofFile.size/1024).toFixed(0)} KB</small></span>
            <button type="button" onClick={clearExpenseProof}>Hapus</button>
          </div>}
          <small className="expense-proof-help">Opsional, tetapi disarankan untuk audit pengeluaran.</small>
        </div>

        {message&&<div className="error-box">{message}</div>}
        <div className="form-actions"><button type="button" className="secondary-button" onClick={()=>{setOpen(false);clearExpenseProof()}}>Batal</button><button className="primary-button" disabled={busy}>{busy?'Menyimpan...':'Simpan Pengeluaran'}</button></div>
      </form>
    </Modal>}
  </>
}
