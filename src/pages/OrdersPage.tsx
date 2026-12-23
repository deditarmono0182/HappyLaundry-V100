import { Fragment, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  MoreHorizontal,
  CircleDollarSign,
  Eye,
  FileSpreadsheet,
  FileText,
  ExternalLink,
  Image,
  MessageCircle,
  PackageCheck,
  Plus,
  Printer,
  Pencil,
  Search,
  Truck,
  ShoppingBag,
  Trash2
} from 'lucide-react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { Modal } from '../components/Modal'
import { PageHeader } from '../components/PageHeader'
import {openReportWindow,showReportPreview} from '../lib/reportPreview'
import { downloadXls, printPdf } from '../lib/exportData'
import { useAuth } from '../lib/auth'
import { formatRupiah } from '../lib/format'
import { paymentLabels, paymentStatus, statusLabels } from '../lib/order'
import { supabase } from '../lib/supabase'
import {loadOrderCustomerAddresses,type OrderCustomerAddress} from '../lib/orderCustomerAddress'
import {loadOrderReceipt,receiptItemsHtml,openOrderReceiptWhatsApp,escapeReceiptHtml} from '../lib/orderReceipt'
import {loadReceiptPrintSettings} from '../lib/receiptSettings'
import {fetchOrderSearch,fetchOrderRelated,fetchOrderSearchSummary,type OrderFilters,type OrderSearchSummary} from '../lib/orderSearch'
import {zeroCommissionWarnings,confirmZeroCommission,type CommissionRate} from '../lib/commissionWarnings'
import { ownerDeleteDirect, removeDeleteFiles, requestDelete } from '../lib/deleteApproval'
import type { Customer, Service } from '../types/master'
import type { OrderItemDraft, OrderRow, OrderStatus } from '../types/order'
import { businessDateKey } from '../lib/businessTime'
import { compressImage } from '../lib/imageCompress'

const emptyOrder = {
  customer_id: '',
  discount: 0,
  paid_amount: 0,
  notes: '',
  due_at: ''
}

const ORDER_PAGE_SIZE=100

function isOrderOverdue(row: OrderRow){
  if(!row.due_at)return false
  if(['ready','completed','cancelled'].includes(row.status))return false
  return new Date(row.due_at).getTime()<Date.now()
}

const statusFlow: OrderStatus[] = ['received', 'washing', 'drying', 'ironing', 'packing', 'ready', 'completed']

type OrderServiceItem={
  order_id:string
  service_name:string
  unit:string
  quantity:number
  price:number
  subtotal:number
}

type DeliveryProof={
  id:string
  order_id:string
  order_no:string
  photo_url:string
  photo_path:string
  note:string|null
  delivered_at:string
  confirmed_by_name:string|null
}

type OrderCommissionAssignment={
  order_id:string
  worker_id:string|null
  courier_id:string|null
}

type OrderCommissionTeamMember={
  order_id:string
  commission_type:'production'|'courier'
  employee_id:string
  is_primary:boolean
  share_percent:number
  total_percent:number
}

type CommissionEmployeeName={
  id:string
  full_name:string
  login_id:string
  is_active:boolean|null
}

type AssignmentCorrectionHistory={
  id:string
  order_id:string
  old_worker_id:string|null
  new_worker_id:string|null
  old_courier_id:string|null
  new_courier_id:string|null
  reason:string
  changed_by:string
  changed_at:string
}

type OrderExtraCharge={
  id:string
  order_id:string
  charge_name:string
  amount:number
  reason:string
  created_at:string
}

export function OrdersPage() {
  const navigate=useNavigate()
  const [searchParams]=useSearchParams()
  const {profile}=useAuth()
  const [rows, setRows] = useState<OrderRow[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [orderCustomerAddresses,setOrderCustomerAddresses]=useState<OrderCustomerAddress[]>([])
  const [services, setServices] = useState<Service[]>([])
  const [orderServiceItems, setOrderServiceItems] = useState<OrderServiceItem[]>([])
  const [query, setQuery] = useState('')
  const [serverQuery,setServerQuery]=useState('')
  const [dateStart,setDateStart]=useState('')
  const [dateEnd,setDateEnd]=useState('')
  const [serverDateStart,setServerDateStart]=useState('')
  const [serverDateEnd,setServerDateEnd]=useState('')
  const [searchRevision,setSearchRevision]=useState(0)
  const loadSequence=useRef(0)
  const [commissionRates,setCommissionRates]=useState<CommissionRate[]>([])
  const [paymentFilter,setPaymentFilter]=useState<'all'|'unpaid'|'partial'|'paid'>('all')
  const [statusFilter,setStatusFilter]=useState<'all'|'overdue'|OrderStatus>('all')
  const [categoryFilter,setCategoryFilter]=useState('all')
  const [assignmentFilter,setAssignmentFilter]=useState<'all'|'missing_worker'|'missing_courier'|'missing_any'|'missing_both'>('all')
  const [attentionFilter,setAttentionFilter]=useState<'all'|'ready_long'|'no_due'>('all')
  const selectedFilters=useMemo<OrderFilters>(()=>({payment:paymentFilter,status:statusFilter,category:categoryFilter,assignment:assignmentFilter,attention:attentionFilter}),[paymentFilter,statusFilter,categoryFilter,assignmentFilter,attentionFilter])
  const [serverFilters,setServerFilters]=useState<OrderFilters>(selectedFilters)
  const statsKey=JSON.stringify([query.trim(),dateStart,dateEnd,selectedFilters])
  const serverStatsKey=JSON.stringify([serverQuery,serverDateStart,serverDateEnd,serverFilters])
  const [statsState,setStatsState]=useState<{key:string;value?:OrderSearchSummary;error:string}>({key:'',error:''})
  const searchStats=statsState.key===statsKey?statsState.value:undefined
  const searchStatsError=statsState.key===statsKey?statsState.error:''
  const [statusBusyId,setStatusBusyId]=useState<string|null>(null)
  const [loading, setLoading] = useState(true)
  const [orderLimit,setOrderLimit]=useState(ORDER_PAGE_SIZE)
  const [mayHaveMore,setMayHaveMore]=useState(false)
  const [exportBusy,setExportBusy]=useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [detail, setDetail] = useState<OrderRow | null>(null)
  const [expandedOrders, setExpandedOrders] = useState<Record<string,boolean>>({})
  const [orderMenu, setOrderMenu] = useState<OrderRow | null>(null)
  const [form, setForm] = useState(emptyOrder)
  const [items, setItems] = useState<OrderItemDraft[]>([])
  const [quantityDraft, setQuantityDraft] = useState<Record<string,string>>({})
  const [deliveryProofs,setDeliveryProofs]=useState<DeliveryProof[]>([])
  const [commissionAssignments,setCommissionAssignments]=useState<OrderCommissionAssignment[]>([])
  const [commissionTeamMembers,setCommissionTeamMembers]=useState<OrderCommissionTeamMember[]>([])
  const [commissionEmployeeNames,setCommissionEmployeeNames]=useState<CommissionEmployeeName[]>([])
  const [assignmentCorrectionHistory,setAssignmentCorrectionHistory]=useState<AssignmentCorrectionHistory[]>([])
  const [deliveryOrder,setDeliveryOrder]=useState<OrderRow|null>(null)
  const [deliveryFile,setDeliveryFile]=useState<File|null>(null)
  const [deliveryPreview,setDeliveryPreview]=useState('')
  const [deliveryNote,setDeliveryNote]=useState('')
  const [deliveryBusy,setDeliveryBusy]=useState(false)
  const [deleteTarget,setDeleteTarget]=useState<OrderRow|null>(null)
  const [deleteReason,setDeleteReason]=useState('')
  const [deletePhrase,setDeletePhrase]=useState('')
  const [deleteBusy,setDeleteBusy]=useState(false)
  const [correctionOrder,setCorrectionOrder]=useState<OrderRow|null>(null)
  const [correctionWorkerId,setCorrectionWorkerId]=useState('')
  const [correctionCourierId,setCorrectionCourierId]=useState('')
  const [correctionWorkerExtraIds,setCorrectionWorkerExtraIds]=useState<string[]>([])
  const [correctionCourierExtraIds,setCorrectionCourierExtraIds]=useState<string[]>([])
  const [correctionWorkerTeamOpen,setCorrectionWorkerTeamOpen]=useState(false)
  const [correctionCourierTeamOpen,setCorrectionCourierTeamOpen]=useState(false)
  const [correctionReason,setCorrectionReason]=useState('')
  const [correctionBusy,setCorrectionBusy]=useState(false)
  const [extraCharges,setExtraCharges]=useState<OrderExtraCharge[]>([])
  const [extraChargeOrder,setExtraChargeOrder]=useState<OrderRow|null>(null)
  const [extraChargeName,setExtraChargeName]=useState('Extra Deep Cleaning')
  const [extraChargeAmount,setExtraChargeAmount]=useState('')
  const [extraChargeReason,setExtraChargeReason]=useState('')
  const [extraChargeBusy,setExtraChargeBusy]=useState(false)

  const load = useCallback(async () => {
    const sequence=++loadSequence.current
    setLoading(true)
    setMessage('')
    setStatsState({key:serverStatsKey,error:''})
    try{
      const [fetched,summaryResult]=await Promise.all([
        fetchOrderSearch(serverQuery,orderLimit+1,serverDateStart,serverDateEnd,serverFilters),
        fetchOrderSearchSummary(serverQuery,serverDateStart,serverDateEnd,serverFilters).then(value=>({value,error:''}),error=>({value:undefined,error:error instanceof Error?error.message:String(error)}))
      ])
      if(sequence===loadSequence.current)setStatsState({key:serverStatsKey,...summaryResult})
      if(sequence!==loadSequence.current)return
      const visible=fetched.slice(0,orderLimit),ids=visible.map(row=>row.id)
      const [customersResult,servicesResult,orderItems,delivery,assignments,team,employeesResult,history,charges,ratesResult,customerAddresses]=await Promise.all([
        supabase.from('v100_customers').select('id, store_id, name, phone, address, notes, created_at').order('name'),
        supabase.from('v100_services').select('id, store_id, name, category, unit, price, duration_hours, is_active, created_at').eq('is_active',true).order('name'),
        fetchOrderRelated<OrderServiceItem>('v100_order_items','order_id,service_name,unit,quantity,price,subtotal',ids,'created_at'),
        fetchOrderRelated<DeliveryProof>('v112_delivery_proofs','id,order_id,order_no,photo_url,photo_path,note,delivered_at,confirmed_by_name',ids,'delivered_at'),
        fetchOrderRelated<OrderCommissionAssignment>('v113_order_commissions','order_id,worker_id,courier_id',ids,'order_id'),
        fetchOrderRelated<OrderCommissionTeamMember>('v113097_order_commission_members','order_id,commission_type,employee_id,is_primary,share_percent,total_percent',ids,'employee_id'),
        supabase.from('v109_users').select('id,full_name,login_id,is_active'),
        fetchOrderRelated<AssignmentCorrectionHistory>('v113_order_assignment_corrections','id,order_id,old_worker_id,new_worker_id,old_courier_id,new_courier_id,reason,changed_by,changed_at',ids,'changed_at'),
        fetchOrderRelated<OrderExtraCharge>('v113099_order_extra_charges','id,order_id,charge_name,amount,reason,created_at',ids,'created_at'),
        supabase.from('v113_employee_commission_settings').select('employee_id,production_percent,courier_percent'),
        loadOrderCustomerAddresses(visible.map(row=>row.customer_id))
      ])
      if(sequence!==loadSequence.current)return
      const error=customersResult.error||servicesResult.error||employeesResult.error||ratesResult.error
      if(error)throw new Error(error.message)
      setMayHaveMore(fetched.length>orderLimit)
      setRows(visible)
      setCustomers((customersResult.data as Customer[])||[])
      setOrderCustomerAddresses(customerAddresses)
      setServices((servicesResult.data as Service[])||[])
      setOrderServiceItems(orderItems);setDeliveryProofs(delivery)
      setCommissionAssignments(assignments);setCommissionTeamMembers(team)
      setCommissionEmployeeNames((employeesResult.data as CommissionEmployeeName[])||[])
      setAssignmentCorrectionHistory(history);setExtraCharges(charges)
      setCommissionRates((ratesResult.data as CommissionRate[])||[])
    }catch(error){
      if(sequence===loadSequence.current){
        setRows([]);setMayHaveMore(false)
        setMessage(error instanceof Error?error.message:'Pencarian gagal. Coba muat ulang.')
      }
    }finally{if(sequence===loadSequence.current)setLoading(false)}
  }, [orderLimit,serverQuery,serverDateStart,serverDateEnd,serverFilters,serverStatsKey,searchRevision])

  const firstSearchRun=useRef(true)
  useEffect(()=>{
    // Saat halaman pertama dibuka, load() di bawah sudah mengambil data; jangan menunda 300 ms lalu mengambil ulang.
    if(firstSearchRun.current){firstSearchRun.current=false;return}
    ++loadSequence.current
    setLoading(true);setRows([])
    const timer=window.setTimeout(()=>{
      setServerQuery(query.trim());setServerDateStart(dateStart);setServerDateEnd(dateEnd);setServerFilters(selectedFilters);setOrderLimit(ORDER_PAGE_SIZE);setSearchRevision(v=>v+1)
    },300)
    return ()=>{window.clearTimeout(timer);++loadSequence.current}
  },[query,dateStart,dateEnd,selectedFilters])

  useEffect(() => { void load() }, [load])

  useEffect(()=>{
    const orderParam=searchParams.get('order')?.trim()
    const customerParam=searchParams.get('customer')?.trim()
    const statusParam=searchParams.get('status')?.trim().toLowerCase()
    const assignmentParam=searchParams.get('assignment')?.trim().toLowerCase()
    const attentionParam=searchParams.get('attention')?.trim().toLowerCase()

    if(statusParam==='overdue'){
      setStatusFilter('overdue')
    }else if(['received','washing','drying','ironing','packing','ready','completed','cancelled'].includes(statusParam||'')){
      setStatusFilter(statusParam as OrderStatus)
    }

    if(['missing_worker','missing_courier','missing_any','missing_both'].includes(assignmentParam||'')){
      setAssignmentFilter(assignmentParam as typeof assignmentFilter)
    }

    if(attentionParam==='ready_long'||attentionParam==='no_due'){
      setAttentionFilter(attentionParam)
    }

    if(orderParam){
      setQuery(orderParam)
      if(rows.length){
        const found=rows.find(row=>row.order_no.toLowerCase()===orderParam.toLowerCase())
        if(found)setDetail(found)
      }
      return
    }

    if(customerParam){
      setQuery(customerParam)
    }
  },[searchParams,rows])

  const customerAddressById=useMemo(()=>new Map(orderCustomerAddresses.map(customer=>[customer.id,customer.address?.trim()||'Belum diisi'])),[orderCustomerAddresses])

  const serviceItemsByOrder=useMemo(()=>{
    const map=new Map<string,OrderServiceItem[]>()
    for(const item of orderServiceItems){
      const list=map.get(item.order_id)||[]
      list.push(item)
      map.set(item.order_id,list)
    }
    return map
  },[orderServiceItems])

  const serviceSummary=(orderId:string,source?:OrderServiceItem[])=>{
    const list=source||serviceItemsByOrder.get(orderId)||[]
    if(!list.length)return 'Belum ada layanan'
    return list.map(item=>{
      const qty=Number(item.quantity||0)
      const formattedQty=Number.isInteger(qty)
        ? String(qty)
        : qty.toLocaleString('id-ID',{maximumFractionDigits:2})
      return `${item.service_name} ${formattedQty} ${item.unit}`
    }).join(' • ')
  }

  const categories=useMemo(()=>{
    const values=new Set<string>()
    for(const service of services){
      const category=service.category?.trim()
      if(category)values.add(category)
    }
    return Array.from(values).sort((a,b)=>a.localeCompare(b,'id'))
  },[services])

  const deliveryProofByOrder=useMemo(()=>{
    const map=new Map<string,DeliveryProof>()
    for(const proof of deliveryProofs){
      if(!map.has(proof.order_id))map.set(proof.order_id,proof)
    }
    return map
  },[deliveryProofs])

  const openDelivery=(row:OrderRow)=>{
    setDeliveryOrder(row)
    setDeliveryFile(null)
    setDeliveryPreview('')
    setDeliveryNote('')
    setMessage('')
  }

  const chooseDeliveryFile=async(picked:File|null)=>{
    if(!picked)return
    if(!['image/jpeg','image/png','image/webp'].includes(picked.type)){
      setMessage('Foto bukti harus JPG, PNG, atau WEBP.')
      return
    }
    // Foto kamera HP sering lebih dari 5 MB: dikecilkan otomatis sebelum dicek ukurannya.
    const file=await compressImage(picked)
    if(file.size>5*1024*1024){
      setMessage('Ukuran foto maksimal 5 MB.')
      return
    }
    setMessage('')
    setDeliveryFile(file)
    const url=URL.createObjectURL(file)
    setDeliveryPreview(current=>{
      if(current.startsWith('blob:'))URL.revokeObjectURL(current)
      return url
    })
  }

  const openAssignmentCorrection=(row:OrderRow)=>{
    const current=commissionAssignments.find(item=>item.order_id===row.id)
    const team=commissionTeamMembers.filter(item=>item.order_id===row.id)
    const productionTeam=team.filter(item=>item.commission_type==='production')
    const courierTeam=team.filter(item=>item.commission_type==='courier')

    const workerPrimary=productionTeam.find(item=>item.is_primary)?.employee_id
      ||current?.worker_id
      ||productionTeam[0]?.employee_id
      ||''
    const courierPrimary=courierTeam.find(item=>item.is_primary)?.employee_id
      ||current?.courier_id
      ||courierTeam[0]?.employee_id
      ||''

    setCorrectionOrder(row)
    setCorrectionWorkerId(workerPrimary)
    setCorrectionCourierId(courierPrimary)
    setCorrectionWorkerExtraIds(productionTeam.map(item=>item.employee_id).filter(id=>id!==workerPrimary))
    setCorrectionCourierExtraIds(courierTeam.map(item=>item.employee_id).filter(id=>id!==courierPrimary))
    setCorrectionWorkerTeamOpen(productionTeam.length>1)
    setCorrectionCourierTeamOpen(courierTeam.length>1)
    setCorrectionReason('')
    setMessage('')
    setDetail(null)
  }

  const submitAssignmentCorrection=async()=>{
    if(!correctionOrder||correctionBusy)return
    if(correctionReason.trim().length<5){
      setMessage('Alasan koreksi minimal 5 karakter.')
      return
    }

    const productionIds=correctionWorkerId
      ?[correctionWorkerId,...correctionWorkerExtraIds.filter(id=>id!==correctionWorkerId)]
      :[]
    const courierIds=correctionCourierId
      ?[correctionCourierId,...correctionCourierExtraIds.filter(id=>id!==correctionCourierId)]
      :[]

    if(!window.confirm(`${correctionOrder.order_no}\nSimpan koreksi Team Pengerjaan / Team Kurir? Komisi order akan dihitung ulang dan dibagi rata jika anggota lebih dari satu.`))return

    setCorrectionBusy(true)
    setMessage('')
    try{
      const [rates,members]=await Promise.all([
        supabase.from('v113_employee_commission_settings').select('employee_id,production_percent,courier_percent'),
        supabase.from('v113097_order_commission_members').select('employee_id,commission_type,total_percent').eq('order_id',correctionOrder.id)
      ])
      if(rates.error||members.error)throw new Error('Tarif komisi belum dapat diperiksa. Coba lagi.')
      const warnings=zeroCommissionWarnings(productionIds,courierIds,(rates.data||[]) as CommissionRate[],commissionEmployeeNames,members.data||[])
      if(!confirmZeroCommission(warnings))return
      const {error}=await supabase.rpc('v113100_owner_correct_order_team',{
        p_order_id:correctionOrder.id,
        p_production_ids:productionIds,
        p_courier_ids:courierIds,
        p_reason:correctionReason.trim()
      })
      if(error)throw error
      setCorrectionOrder(null)
      setCorrectionReason('')
      setCorrectionWorkerExtraIds([])
      setCorrectionCourierExtraIds([])
      setCorrectionWorkerTeamOpen(false)
      setCorrectionCourierTeamOpen(false)
      await load()
      window.alert(`${correctionOrder.order_no} berhasil dikoreksi. Team, komisi, dan nota sekarang memakai penanggung jawab yang baru.`)
    }catch(error){
      setMessage(error instanceof Error?error.message:'Koreksi team penanggung jawab gagal.')
    }finally{
      setCorrectionBusy(false)
    }
  }

  const toggleCorrectionTeamMember=(kind:'worker'|'courier',employeeId:string,checked:boolean)=>{
    if(kind==='worker'){
      setCorrectionWorkerExtraIds(current=>checked?Array.from(new Set([...current,employeeId])):current.filter(id=>id!==employeeId))
    }else{
      setCorrectionCourierExtraIds(current=>checked?Array.from(new Set([...current,employeeId])):current.filter(id=>id!==employeeId))
    }
  }

  const openExtraCharge=(row:OrderRow)=>{
    setExtraChargeOrder(row)
    setExtraChargeName('Extra Deep Cleaning')
    setExtraChargeAmount('')
    setExtraChargeReason('')
    setMessage('')
    setDetail(null)
  }

  const submitExtraCharge=async()=>{
    if(!extraChargeOrder)return
    const amount=Number(extraChargeAmount)
    if(!extraChargeName.trim()){
      setMessage('Nama biaya tambahan wajib diisi.')
      return
    }
    if(!Number.isFinite(amount)||amount<=0){
      setMessage('Nominal biaya tambahan harus lebih dari 0.')
      return
    }
    if(extraChargeReason.trim().length<5){
      setMessage('Alasan koreksi minimal 5 karakter.')
      return
    }

    if(!window.confirm(`${extraChargeOrder.order_no}\nTambah ${extraChargeName.trim()} sebesar ${formatRupiah(amount)}?\nTotal dan sisa tagihan order akan berubah.`))return

    setExtraChargeBusy(true)
    setMessage('')
    try{
      const {error}=await supabase.rpc('v113099_add_order_extra_charge',{
        p_order_id:extraChargeOrder.id,
        p_charge_name:extraChargeName.trim(),
        p_amount:amount,
        p_reason:extraChargeReason.trim()
      })
      if(error)throw error
      setExtraChargeOrder(null)
      await load()
      window.alert('Biaya tambahan berhasil dimasukkan ke nota. Total dan sisa tagihan sudah diperbarui.')
    }catch(error){
      setMessage(error instanceof Error?error.message:'Koreksi nota gagal.')
    }finally{
      setExtraChargeBusy(false)
    }
  }

  const submitDelivery=async()=>{
    if(!deliveryOrder)return
    if(!deliveryFile){
      setMessage('Foto bukti pengiriman wajib diambil atau dipilih.')
      return
    }

    if(!window.confirm(`${deliveryOrder.order_no}\nKonfirmasi barang sudah dikirim dan diterima pelanggan?`))return

    setDeliveryBusy(true)
    setMessage('')

    try{
      const ext=(deliveryFile.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'')||'jpg'
      const safeOrder=deliveryOrder.order_no.replace(/[^a-zA-Z0-9_-]/g,'_')
      const path=`${safeOrder}/${Date.now()}.${ext}`

      const upload=await supabase.storage
        .from('delivery-proofs')
        .upload(path,deliveryFile,{
          cacheControl:'3600',
          upsert:false,
          contentType:deliveryFile.type
        })

      if(upload.error)throw upload.error

      const publicData=supabase.storage.from('delivery-proofs').getPublicUrl(path)
      const photoUrl=publicData.data.publicUrl

      const proof=await supabase.from('v112_delivery_proofs').insert({
        order_id:deliveryOrder.id,
        order_no:deliveryOrder.order_no,
        photo_url:photoUrl,
        photo_path:path,
        note:deliveryNote.trim()||null,
        confirmed_by_name:profile?.full_name||profile?.login_id||'Karyawan',
        delivered_at:new Date().toISOString()
      })

      if(proof.error){
        await supabase.storage.from('delivery-proofs').remove([path])
        throw proof.error
      }

      const update=await supabase
        .from('v100_orders')
        .update({status:'completed',updated_at:new Date().toISOString()})
        .eq('id',deliveryOrder.id)

      if(update.error)throw update.error

      if(deliveryPreview.startsWith('blob:'))URL.revokeObjectURL(deliveryPreview)
      setDeliveryOrder(null)
      setDeliveryFile(null)
      setDeliveryPreview('')
      setDeliveryNote('')
      await load()
      window.alert(`${deliveryOrder.order_no} berhasil dikonfirmasi TELAH DIKIRIM. Bukti foto tersimpan.`)
    }catch(error){
      setMessage(error instanceof Error?error.message:'Konfirmasi pengiriman gagal.')
    }finally{
      setDeliveryBusy(false)
    }
  }


  const orderAssignmentMap=useMemo(
    ()=>new Map(commissionAssignments.map(item=>[item.order_id,item])),
    [commissionAssignments]
  )

  const missingAssignmentCounts=useMemo(()=>{
    let worker=0
    let courier=0
    let any=0
    let both=0

    for(const row of rows){
      const assignment=orderAssignmentMap.get(row.id)
      const missingWorker=!assignment?.worker_id
      const missingCourier=!assignment?.courier_id
      if(missingWorker)worker+=1
      if(missingCourier)courier+=1
      if(missingWorker||missingCourier)any+=1
      if(missingWorker&&missingCourier)both+=1
    }

    return {worker,courier,any,both}
  },[rows,orderAssignmentMap])


  // SQL 090 filters across all orders before paging; the page and global totals share the same match set.
  const filtered=rows

  const subtotal = useMemo(
    () => items.reduce((sum, item) => sum + item.subtotal, 0),
    [items]
  )
  const total = Math.max(0, subtotal - Number(form.discount || 0))

  const openCreate = () => {
    setForm(emptyOrder)
    setItems([])
    setQuantityDraft({})
    setMessage('')
    setModalOpen(true)
  }

  const addItem = () => {
    const first = services[0]
    if (!first) {
      setMessage('Belum ada layanan aktif. Tambahkan layanan terlebih dahulu.')
      return
    }
    const key=crypto.randomUUID()
    setItems(current => [
      ...current,
      {
        key,
        service_id: first.id,
        service_name: first.name,
        unit: first.unit,
        price: Number(first.price),
        quantity: 1,
        subtotal: Number(first.price)
      }
    ])
    setQuantityDraft(current=>({...current,[key]:'1'}))
  }

  const changeService = (key: string, serviceId: string) => {
    const service = services.find(row => row.id === serviceId)
    if (!service) return
    setItems(current => current.map(item =>
      item.key === key
        ? {
            ...item,
            service_id: service.id,
            service_name: service.name,
            unit: service.unit,
            price: Number(service.price),
            subtotal: Number(service.price) * item.quantity
          }
        : item
    ))
  }

  const parseFlexibleNumber=(value:string)=>{
    const normalized=value.replace(',','.').trim()
    if(!normalized||normalized==='.'||normalized==='-')return null
    const parsed=Number(normalized)
    return Number.isFinite(parsed)?parsed:null
  }

  const changeQuantityDraft=(key:string,value:string)=>{
    const cleaned=value.replace(/[^0-9.,]/g,'')
    setQuantityDraft(current=>({...current,[key]:cleaned}))
    const parsed=parseFlexibleNumber(cleaned)
    if(parsed===null||parsed<=0)return
    setItems(current=>current.map(item =>
      item.key===key
        ? {...item,quantity:parsed,subtotal:item.price*parsed}
        : item
    ))
  }

  const finishQuantityEdit=(key:string)=>{
    const parsed=parseFlexibleNumber(quantityDraft[key]??'')
    const safe=parsed!==null&&parsed>0?parsed:.1
    setQuantityDraft(current=>({...current,[key]:String(safe)}))
    setItems(current=>current.map(item =>
      item.key===key
        ? {...item,quantity:safe,subtotal:item.price*safe}
        : item
    ))
  }

  const removeItem = (key: string) => {
    setItems(current => current.filter(item => item.key !== key))
    setQuantityDraft(current=>{const next={...current};delete next[key];return next})
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setMessage('')

    if (!form.customer_id) {
      setMessage('Pilih pelanggan.')
      return
    }
    if (items.length === 0) {
      setMessage('Tambahkan minimal satu layanan.')
      return
    }
    if (Number(form.paid_amount) > total) {
      setMessage('Pembayaran awal tidak boleh lebih besar dari total.')
      return
    }

    setBusy(true)
    const { data, error } = await supabase.rpc('v100_create_order', {
      p_customer_id: form.customer_id,
      p_discount: Number(form.discount || 0),
      p_paid_amount: Number(form.paid_amount || 0),
      p_notes: form.notes.trim() || null,
      p_due_at: form.due_at ? new Date(form.due_at).toISOString() : null,
      p_items: items.map(item => ({
        service_id: item.service_id,
        service_name: item.service_name,
        unit: item.unit,
        price: item.price,
        quantity: item.quantity
      }))
    })

    if (error) setMessage(error.message)
    else {
      setModalOpen(false)
      await load()
      const orderNo = Array.isArray(data) ? data[0]?.order_no : data?.order_no
      if (orderNo) window.setTimeout(() => window.alert(`Order ${orderNo} berhasil dibuat.`), 100)
    }
    setBusy(false)
  }

  const advanceStatus=async(row:OrderRow)=>{
    const index=statusFlow.indexOf(row.status)
    if(index<0||index>=statusFlow.length-1)return

    const nextStatus=statusFlow[index+1]
    const currentLabel=statusLabels[row.status]
    const nextLabel=statusLabels[nextStatus]

    if(!window.confirm(`${row.order_no}\nUbah proses dari "${currentLabel}" menjadi "${nextLabel}"?`))return

    setStatusBusyId(row.id)
    setMessage('')

    const{error}=await supabase
      .from('v100_orders')
      .update({status:nextStatus,updated_at:new Date().toISOString()})
      .eq('id',row.id)

    if(error){
      setMessage(error.message)
    }else{
      await load()
    }

    setStatusBusyId(null)
  }

  const orderExport=(exportRows:OrderRow[],label:string,exportItems?:Map<string,OrderServiceItem[]>)=>({
    title:'Data Order Laundry',
    filename:`order-laundry-${businessDateKey()}-${label.toLowerCase().replace(/\s+/g,'-')}`,
    subtitle:`${label} • ${new Date().toLocaleString('id-ID')}`,
    headers:[
      'No. Order','Pelanggan','Telepon','Layanan',
      'Status Cucian','Status Pembayaran',
      'Subtotal','Diskon','Total','Sudah Bayar','Piutang',
      'Estimasi Selesai','Kasir / Dibuat Oleh','Dibuat'
    ],
    rows:exportRows.map(row=>[
      row.order_no,
      row.customer_name,
      row.customer_phone,
      serviceSummary(row.id,exportItems?.get(row.id)),
      statusLabels[row.status],
      paymentLabels[row.payment_status],
      Number(row.subtotal||0),
      Number(row.discount||0),
      Number(row.total||0),
      Number(row.paid_amount||0),
      (row.status==='cancelled'?0:Math.max(0,Number(row.total||0)-Number(row.paid_amount||0))),
      row.due_at?new Date(row.due_at).toLocaleString('id-ID'):'-',
      row.created_by_name||row.created_by_login_id||'Data lama',
      new Date(row.created_at).toLocaleString('id-ID')
    ]),
    summary:[
      ['Jumlah Order',exportRows.length],
      ['Total Nilai Order',Math.round(exportRows.reduce((sum,row)=>sum+Number(row.total||0),0))],
      ['Total Sudah Bayar',Math.round(exportRows.reduce((sum,row)=>sum+Number(row.paid_amount||0),0))],
      ['Total Piutang',Math.round(exportRows.reduce((sum,row)=>sum+(row.status==='cancelled'?0:Math.max(0,Number(row.total||0)-Number(row.paid_amount||0))),0))]
    ] as Array<[string,string|number]>
  })

  const filteredLabel=()=>{
    const payment=paymentFilter==='all'?'Semua Pembayaran':paymentLabels[paymentFilter]
    const status=statusFilter==='all'?'Semua Status Cucian':statusFilter==='overdue'?'Terlambat':statusLabels[statusFilter]
    const assignmentLabel={
      all:'Semua Penugasan',
      missing_worker:'Yang Mengerjakan Kosong',
      missing_courier:'Kurir Kosong',
      missing_any:'Ada Penugasan Kosong',
      missing_both:'Keduanya Kosong'
    }[assignmentFilter]
    const attentionLabel=attentionFilter==='ready_long'?'Siap >24 Jam':attentionFilter==='no_due'?'Estimasi Kosong':''
    return `Filter: ${status} • ${payment} • ${assignmentLabel}${categoryFilter!=='all'?` • Kategori: ${categoryFilter}`:''}${attentionLabel?` • ${attentionLabel}`:''}${dateStart||dateEnd?` • Tanggal masuk WIB: ${dateStart||'awal'} s/d ${dateEnd||'terakhir'}`:''}${query.trim()?` • Cari: ${query.trim()}`:''}`
  }

  const exportOrders=async(all:boolean,pdf:boolean)=>{
    if(exportBusy||loading||!searchStats)return
    const preview=pdf?openReportWindow():undefined
    if(pdf&&!preview)return
    if(preview){
      showReportPreview(preview,'<!doctype html><html><head><title>Menyiapkan laporan order</title></head><body><p>Menyiapkan seluruh hasil order. Mohon tunggu...</p></body></html>')
      const printButton=preview.document.getElementById('report-print') as HTMLButtonElement|null
      if(printButton)printButton.disabled=true
    }
    const label=all?'Seluruh Order':filteredLabel()
    const filters=all?{payment:'all',status:'all',category:'all',assignment:'all',attention:'all'}:selectedFilters
    setExportBusy(true)
    try{
      const allRows=await fetchOrderSearch(all?'':query,Number.MAX_SAFE_INTEGER,all?'':dateStart,all?'':dateEnd,filters)
      const allItems=await fetchOrderRelated<OrderServiceItem>('v100_order_items','order_id,service_name,unit,quantity,price,subtotal',allRows.map(r=>r.id),'created_at')
      const byOrder=new Map<string,OrderServiceItem[]>()
      for(const item of allItems){const list=byOrder.get(item.order_id)||[];list.push(item);byOrder.set(item.order_id,list)}
      const options=orderExport(allRows,label,byOrder)
      if(pdf)printPdf(options,preview);else downloadXls(options)
    }catch(error){preview?.close();setMessage(error instanceof Error?error.message:'Ekspor seluruh hasil gagal. Coba lagi.')}
    finally{setExportBusy(false)}
  }


  const openCustomerTracking=(row:OrderRow)=>{
    navigate(`/track/${encodeURIComponent(row.order_no)}?app=1&from=${encodeURIComponent(`/orders?order=${row.order_no}`)}`)
  }

  const submitDeleteOrder=async()=>{
    if(!deleteTarget)return
    if(deleteReason.trim().length<5){
      setMessage('Alasan penghapusan minimal 5 karakter.')
      return
    }
    const isOwner=profile?.role==='owner'
    if(isOwner&&deletePhrase!=='HAPUS ORDER'){
      setMessage('Owner harus mengetik HAPUS ORDER untuk menghapus langsung.')
      return
    }

    setDeleteBusy(true);setMessage('')
    try{
      if(isOwner){
        const {data,error}=await ownerDeleteDirect('order',deleteTarget.id,deleteReason.trim())
        if(error)throw error
        await removeDeleteFiles(data)
        window.alert(`${deleteTarget.order_no} berhasil dihapus oleh Owner.`)
      }else{
        const {error}=await requestDelete('order',deleteTarget.id,deleteReason.trim())
        if(error)throw error
        window.dispatchEvent(new Event('happylaundry-delete-requests-changed'))
        window.alert(`Permintaan hapus ${deleteTarget.order_no} sudah dikirim ke Owner.`)
      }
      setDeleteTarget(null);setDeleteReason('');setDeletePhrase('')
      await load()
    }catch(error){
      setMessage(error instanceof Error?error.message:'Permintaan hapus gagal.')
    }finally{setDeleteBusy(false)}
  }

  const commissionAssignmentMap=useMemo(()=>new Map(commissionAssignments.map(item=>[item.order_id,item])),[commissionAssignments])
  const commissionTeamByOrder=useMemo(()=>{
    const map=new Map<string,OrderCommissionTeamMember[]>()
    for(const item of commissionTeamMembers){
      const list=map.get(item.order_id)||[]
      list.push(item)
      map.set(item.order_id,list)
    }
    return map
  },[commissionTeamMembers])
  const commissionEmployeeNameMap=useMemo(()=>new Map(commissionEmployeeNames.map(item=>[item.id,item.full_name])),[commissionEmployeeNames])
  // Pilihan penugasan: hanya karyawan aktif. Karyawan nonaktif tetap tampil hanya jika sudah terpilih pada order ini,
  // supaya penugasan lama tidak hilang tanpa sengaja saat dikoreksi. Daftar nama lengkap tetap dipakai untuk riwayat.
  const assignableEmployees=(selectedIds:string[])=>commissionEmployeeNames.filter(employee=>employee.is_active!==false||selectedIds.includes(employee.id))
  const inactiveMark=(employee:CommissionEmployeeName)=>employee.is_active===false?' — nonaktif':''
  const commissionNamesForOrder=(orderId:string,kind:'production'|'courier')=>{
    const members=(commissionTeamByOrder.get(orderId)||[]).filter(item=>item.commission_type===kind)
    if(members.length)return members.map(item=>commissionEmployeeNameMap.get(item.employee_id)||'Karyawan tidak ditemukan').join(' + ')
    const assignment=commissionAssignmentMap.get(orderId)
    const employeeId=kind==='production'?assignment?.worker_id:assignment?.courier_id
    return employeeId?commissionEmployeeNameMap.get(employeeId)||'Karyawan tidak ditemukan':'-'
  }
  const correctionHistoryByOrder=useMemo(()=>{
    const map=new Map<string,AssignmentCorrectionHistory[]>()
    for(const item of assignmentCorrectionHistory){
      const list=map.get(item.order_id)||[]
      list.push(item)
      map.set(item.order_id,list)
    }
    return map
  },[assignmentCorrectionHistory])

  const extraChargesByOrder=useMemo(()=>{
    const map=new Map<string,OrderExtraCharge[]>()
    for(const item of extraCharges){
      const list=map.get(item.order_id)||[]
      list.push(item)
      map.set(item.order_id,list)
    }
    return map
  },[extraCharges])


  const printReceipt=async(row:OrderRow)=>{
    const printWindow=window.open('','_blank','width=520,height=850')
    if(!printWindow)return

    printWindow.document.body.textContent='Menyiapkan rincian nota...'
    try{
    const [{items:receiptItems,charges:receiptCharges},printResult]=await Promise.all([loadOrderReceipt(row.id),loadReceiptPrintSettings()])
    const serviceRows=receiptItemsHtml(receiptItems,printResult.settings.show_item_price)
    const extraChargeRows=receiptCharges.map(item=>`<div class="service-row extra-charge-row"><span>+ ${escapeReceiptHtml(item.charge_name)}</span><b>${formatRupiah(item.amount)}</b></div>`).join('')

    const closeFallback=`${window.location.origin}/orders?order=${encodeURIComponent(row.order_no)}`
    const trackingUrl=`${window.location.origin}/track/${encodeURIComponent(row.order_no)}`
    const qrUrl=`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(trackingUrl)}`
    const workerName=commissionNamesForOrder(row.id,'production')
    const courierName=commissionNamesForOrder(row.id,'courier')

    printWindow.document.open()
    printWindow.document.write(`
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
        <title>Cetak Ulang ${row.order_no}</title>
        <style>
          @page{size:58mm auto;margin:3mm}
          *{box-sizing:border-box}
          body{
            font-family:Arial,sans-serif;
            width:58mm;
            max-width:100%;
            margin:0 auto;
            padding:4mm;
            color:#111;
            font-size:11px
          }
          h2,p{margin:0 0 5px;text-align:center}
          .line{border-top:1px dashed #111;margin:8px 0}
          .row,.service-row{
            display:flex;
            justify-content:space-between;
            gap:8px;
            font-size:11px;
            margin:5px 0
          }
          .row span:first-child{color:#444}
          .service-row span{max-width:65%}
          .strong{font-weight:800;font-size:13px}
          .small{font-size:10px}
          .receipt-qr{width:92px;height:92px;display:block;margin:8px auto 4px}
          .scan-caption{text-align:center;font-size:9px;margin:2px 0}
          .tracking-link{text-align:center;font-size:8px;word-break:break-all;margin:2px 0}

          .reprint-label{
            display:block;
            width:max-content;
            margin:0 auto 8px;
            padding:3px 7px;
            border:1px solid #aaa;
            border-radius:999px;
            font-size:8px;
            font-weight:800
          }
          .preview-actions{
            display:grid;
            gap:8px;
            margin-top:14px
          }
          .preview-actions button{
            min-height:44px;
            border-radius:9px;
            font-weight:850;
            cursor:pointer
          }
          .print-btn{border:0;background:#087d55;color:#fff}
          .close-btn{border:1px solid #bdd7e7;background:#eef7fc;color:#145f91}
          .top-close{
            position:fixed;
            top:max(12px,env(safe-area-inset-top));
            right:12px;
            width:44px;
            height:44px;
            display:grid;
            place-items:center;
            border:1px solid #c8dce8;
            border-radius:50%;
            background:#fff;
            color:#145f91;
            font:900 23px/1 Arial;
            box-shadow:0 8px 24px rgba(20,75,112,.16);
            cursor:pointer
          }
          @media screen and (max-width:700px){
            html,body{
              width:100%!important;
              max-width:100%!important;
              margin:0!important;
            }
            body{
              width:min(96vw,560px)!important;
              max-width:96vw!important;
              padding:18px 14px 24px!important;
              padding-top:calc(18px + env(safe-area-inset-top))!important;
              font-size:15px!important;
              line-height:1.42!important;
            }
            h2{font-size:24px!important}
            .row,.service-row{font-size:14px!important;margin:7px 0!important}
            .strong{font-size:18px!important}
            .small{font-size:12px!important}.receipt-qr{width:130px!important;height:130px!important}.scan-caption{font-size:11px!important}.tracking-link{font-size:9px!important}
            .line{margin:11px 0!important}
            .reprint-label{font-size:10px!important;padding:5px 9px!important}
            .preview-actions{margin-top:18px!important}
            .preview-actions button{min-height:50px!important;font-size:14px!important}
            .top-close{width:48px!important;height:48px!important;right:14px!important;top:max(12px,env(safe-area-inset-top))!important}
          }
          @media print{
            .preview-actions,.top-close{display:none!important}
          }
        </style>
        <script>
          function closePreview(){
            try{window.close()}catch(e){}
            setTimeout(function(){
              if(!window.closed)window.location.href=${JSON.stringify(closeFallback)}
            },180)
          }
        </script>
      </head>
      <body>
        <button class="top-close" type="button" onclick="closePreview()" aria-label="Tutup preview">×</button>
        <span class="reprint-label">CETAK ULANG NOTA</span>
        <h2>HappyLaundry</h2>
        <p class="small">Babakan, Cirebon</p>

        <div class="line"></div>
        <div class="row"><span>No. Order</span><b>${row.order_no}</b></div>
        <div class="row"><span>Pelanggan</span><b>${row.customer_name}</b></div>
        <div class="row"><span>Kasir / Dibuat oleh</span><b>${row.created_by_name||row.created_by_login_id||'Data lama'}</b></div>
        <div class="row"><span>WhatsApp</span><span>${row.customer_phone}</span></div>
        <div class="row"><span>Alamat</span><b style="max-width:72%;white-space:pre-wrap;overflow-wrap:anywhere;text-align:right">${escapeReceiptHtml(customerAddressById.get(row.customer_id)||'Belum diisi')}</b></div>
        <div class="row"><span>Status Cucian</span><b>${statusLabels[row.status]}</b></div>
        <div class="row"><span>Pembayaran</span><b>${paymentLabels[row.payment_status]}</b></div>
        <div class="row"><span>Dikerjakan oleh</span><b>${escapeReceiptHtml(workerName)}</b></div>
        <div class="row"><span>Kurir</span><b>${escapeReceiptHtml(courierName)}</b></div>

        <div class="line"></div>
        <b>Layanan</b>
        ${serviceRows||'<p class="small">Rincian layanan tidak tersedia.</p>'}
        ${extraChargeRows?`<div class="line"></div><b>Biaya Tambahan / Koreksi Nota</b>${extraChargeRows}`:''}

        <div class="line"></div>
        <div class="row"><span>Subtotal</span><span>${formatRupiah(row.subtotal)}</span></div>
        <div class="row"><span>Diskon</span><span>${formatRupiah(row.discount)}</span></div>
        <div class="row strong"><span>Total</span><span>${formatRupiah(row.total)}</span></div>
        <div class="row"><span>Sudah Bayar</span><span>${formatRupiah(row.paid_amount)}</span></div>
        <div class="row"><span>Sisa</span><span>${formatRupiah(Math.max(0,row.total-row.paid_amount))}</span></div>

        <div class="line"></div>
        <img class="receipt-qr" src="${qrUrl}" alt="QR tracking ${row.order_no}">
        <p class="scan-caption"><b>Scan QR untuk tracking / buka order</b></p>
        <p class="tracking-link">${trackingUrl}</p>
        <p class="small">Terima kasih telah menggunakan HappyLaundry.</p>

        <div class="preview-actions">
          <button class="print-btn" type="button" onclick="window.print()">Cetak / Simpan PDF</button>
          <button class="close-btn" type="button" onclick="closePreview()">← Tutup Preview Nota</button>
        </div>
      </body>
      </html>
    `)
    printWindow.document.close()
    }catch(error){printWindow.close();setMessage(error instanceof Error?error.message:'Rincian nota gagal dimuat. Silakan coba lagi.')}
  }

  return (
    <>
      <PageHeader
        eyebrow="OPERASIONAL"
        title="Order Laundry"
        description="Buat order, catat pembayaran, dan pantau proses cucian."
        action={
          <div className="order-header-actions">
            <button
              className="secondary-button"
              disabled={exportBusy||loading||!searchStats} onClick={()=>void exportOrders(true,false)}
              title="Export seluruh order tanpa mengikuti filter"
            >
              <FileSpreadsheet size={16}/>Export All
            </button>
            <button
              className="secondary-button"
              disabled={exportBusy||loading||!searchStats} onClick={()=>void exportOrders(false,true)}
              title="Export PDF seluruh hasil sesuai filter"
            >
              <FileText size={16}/>PDF Filter
            </button>
            <button className="primary-button" onClick={openCreate}>
              <Plus size={18}/>Order Baru
            </button>
          </div>
        }
      />

      <section className="stats-grid compact-stats order-stats-grid">
        <article className="stat-card"><div className="stat-icon"><ShoppingBag size={22}/></div><div><span>Jumlah Order</span><strong>{searchStats?searchStats.count:'—'}</strong><small>{rows.length} order dimuat • seluruh hasil dihitung</small></div></article>
        <article className="stat-card"><div className="stat-icon"><PackageCheck size={22}/></div><div><span>Siap Diambil</span><strong>{searchStats?searchStats.ready:'—'}</strong><small>Menunggu pelanggan</small></div></article>
        <button
          type="button"
          className={`stat-card order-overdue-card order-overdue-shortcut ${searchStats&&searchStats.overdue>0?'has-overdue':''}`}
          onClick={()=>setStatusFilter('overdue')}
          title="Tampilkan hanya order yang terlambat"
        >
          <div className="stat-icon"><AlertTriangle size={22}/></div>
          <div><span>Terlambat</span><strong>{searchStats?searchStats.overdue:'—'}</strong><small>Klik untuk lihat daftar</small></div>
        </button>
        <article className="stat-card"><div className="stat-icon"><CircleDollarSign size={22}/></div><div><span>Piutang</span><strong>{searchStats?formatRupiah(searchStats.receivable):'—'}</strong><small>{searchStats?`${searchStats.unpaid_count} order belum lunas • seluruh hasil`:'Menghitung seluruh hasil...'}</small></div></article>
      </section>

      {searchStatsError&&<div role="alert" className="error-box inline-message">{searchStatsError}</div>}
      <section className="panel data-panel order-panel">
        <div className="toolbar order-filter-toolbar">
          <label className="search-box order-search-box">
            <Search size={18}/>
            <input
              value={query}
              onChange={event=>setQuery(event.target.value)}
              placeholder="Cari seluruh order: nomor nota, pelanggan, layanan, kategori, status, pembayaran"
            />
          </label>

          <label className="order-filter-field">
            <span>Tanggal Masuk Dari (WIB)</span>
            <input type="date" aria-label="Tanggal masuk dari" value={dateStart} max={dateEnd||undefined} onChange={e=>setDateStart(e.target.value)}/>
          </label>
          <label className="order-filter-field">
            <span>Tanggal Masuk Sampai (WIB)</span>
            <input type="date" aria-label="Tanggal masuk sampai" value={dateEnd} min={dateStart||undefined} onChange={e=>setDateEnd(e.target.value)}/>
          </label>

          <label className="order-filter-field">
            <span>Status Pembayaran</span>
            <select aria-label="Status Pembayaran" value={paymentFilter} onChange={e=>setPaymentFilter(e.target.value as typeof paymentFilter)}>
              <option value="all">Semua Pembayaran</option>
              <option value="unpaid">Belum Bayar</option>
              <option value="partial">DP / Sebagian</option>
              <option value="paid">Lunas</option>
            </select>
          </label>

          <label className="order-filter-field">
            <span>Status Cucian</span>
            <select aria-label="Status Cucian" value={statusFilter} onChange={e=>setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">Semua Status</option>
              <option value="overdue">Terlambat</option>
              <option value="received">{statusLabels.received}</option>
              <option value="washing">{statusLabels.washing}</option>
              <option value="drying">{statusLabels.drying}</option>
              <option value="ironing">{statusLabels.ironing}</option>
              <option value="packing">{statusLabels.packing}</option>
              <option value="ready">{statusLabels.ready}</option>
              <option value="completed">{statusLabels.completed}</option>
              <option value="cancelled">{statusLabels.cancelled}</option>
            </select>
          </label>

          <label className="order-filter-field">
            <span>Kategori Layanan</span>
            <select aria-label="Kategori Layanan" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}>
              <option value="all">Semua Kategori</option>
              {categories.map(category=><option key={category} value={category}>{category}</option>)}
            </select>
          </label>

          <label className="order-filter-field order-assignment-filter">
            <span>Penugasan</span>
            <select aria-label="Penugasan" value={assignmentFilter} onChange={e=>setAssignmentFilter(e.target.value as typeof assignmentFilter)}>
              <option value="all">Semua Penugasan</option>
              <option value="missing_worker">Yang Mengerjakan Kosong</option>
              <option value="missing_courier">Kurir Kosong</option>
              <option value="missing_any">Salah Satu Kosong</option>
              <option value="missing_both">Keduanya Kosong</option>
            </select>
          </label>

          <button
            type="button"
            className="secondary-button order-reset-filter"
            onClick={()=>{
              setQuery('');setDateStart('');setDateEnd('')
              setPaymentFilter('all')
              setStatusFilter('all')
              setCategoryFilter('all')
              setAssignmentFilter('all')
              setAttentionFilter('all')
            }}
          >
            Reset
          </button>

          <div className="order-toolbar-export">
            <button className="secondary-button" disabled={exportBusy||loading||!searchStats} onClick={()=>void exportOrders(false,false)}>
              <FileSpreadsheet size={15}/>XLS Filter
            </button>
          </div>

          <span className="record-count">{loading?'Mencari...':`${filtered.length} dimuat${searchStats?' dari '+searchStats.count+' hasil':''}${mayHaveMore?' • masih ada hasil lain':''}`}</span>
        </div>

        {(missingAssignmentCounts.worker>0||missingAssignmentCounts.courier>0||missingAssignmentCounts.both>0||assignmentFilter!=='all')&&<div className="assignment-find-bar" aria-label="Cari order dengan penugasan kosong">
          <span>Cari yang belum diisi:</span>
          {(missingAssignmentCounts.worker>0||assignmentFilter==='missing_worker')&&<button type="button" className={assignmentFilter==='missing_worker'?'is-active':''} onClick={()=>setAssignmentFilter('missing_worker')}>
            Yang Mengerjakan <b>{missingAssignmentCounts.worker}</b>
          </button>}
          {(missingAssignmentCounts.courier>0||assignmentFilter==='missing_courier')&&<button type="button" className={assignmentFilter==='missing_courier'?'is-active':''} onClick={()=>setAssignmentFilter('missing_courier')}>
            Kurir <b>{missingAssignmentCounts.courier}</b>
          </button>}
          {(missingAssignmentCounts.both>0||assignmentFilter==='missing_both')&&<button type="button" className={assignmentFilter==='missing_both'?'is-active':''} onClick={()=>setAssignmentFilter('missing_both')}>
            Keduanya <b>{missingAssignmentCounts.both}</b>
          </button>}
          {assignmentFilter!=='all'&&<button type="button" className="assignment-clear" onClick={()=>setAssignmentFilter('all')}>Tampilkan Semua</button>}
        </div>}

        {message && <div className="error-box inline-message">{message}</div>}

        <div className="order-mobile-cards" aria-label="Daftar order mobile">
          {loading && <div className="order-mobile-empty">Memuat order...</div>}
          {!loading && filtered.length===0 && <div className="order-mobile-empty"><ShoppingBag size={28}/>Belum ada order.</div>}
          {filtered.map(row=>{
            const proof=deliveryProofByOrder.get(row.id)
            const canAdvance=statusFlow.indexOf(row.status)>=0&&statusFlow.indexOf(row.status)<statusFlow.length-1
            return (
              <article className={`order-mobile-card ${isOrderOverdue(row)?'is-overdue':''}`} key={`mobile-${row.id}`}>
                <header className="order-mobile-card-head">
                  <div>
                    <strong>{row.order_no}</strong>
                    <span>{row.customer_name}</span>
                    <small>{row.customer_phone||'-'}</small>
                    <small className="customer-list-address">Alamat: {customerAddressById.get(row.customer_id)||'Belum diisi'}</small>
                  </div>
                  {canAdvance
                    ? <button
                        type="button"
                        className={`badge status-${row.status} clickable-order-status`}
                        onClick={()=>void advanceStatus(row)}
                        disabled={statusBusyId===row.id}
                        title={`Klik untuk lanjut ke ${statusLabels[statusFlow[statusFlow.indexOf(row.status)+1]]}`}
                      >
                        {statusBusyId===row.id?'Memproses...':statusLabels[row.status]}
                        <ChevronRight size={12}/>
                      </button>
                    : <span className={`badge status-${row.status}`}>{statusLabels[row.status]}</span>}
                </header>

                <div className="order-mobile-service">
                  <span>Layanan</span>
                  <b>{serviceSummary(row.id)}</b>
                </div>

                {(()=>{
                  const assignment=orderAssignmentMap.get(row.id)
                  const missingWorker=!assignment?.worker_id
                  const missingCourier=!assignment?.courier_id
                  if(!missingWorker&&!missingCourier)return null
                  return <div className="order-assignment-warning">
                    {missingWorker&&<span>Yang Mengerjakan belum diisi</span>}
                    {missingCourier&&<span>Kurir belum diisi</span>}
                  </div>
                })()}

                <div className="order-mobile-money">
                  <div><span>Total</span><strong>{formatRupiah(row.total)}</strong></div>
                  <div>
                    <span>Pembayaran</span>
                    <b className={`badge payment-${row.payment_status}`}>{paymentLabels[row.payment_status]}</b>
                    <small>{formatRupiah(row.paid_amount)} / {formatRupiah(row.total)}</small>
                  </div>
                </div>

                <div className="order-mobile-meta order-mobile-meta-compact">
                  <div className="order-mobile-estimate"><span>Estimasi</span><b className={isOrderOverdue(row)?'overdue-text':''}>{row.due_at?new Date(row.due_at).toLocaleDateString('id-ID'):'Belum diatur'}</b></div>
                  <button type="button" className="order-mobile-expand" aria-expanded={!!expandedOrders[row.id]} onClick={()=>setExpandedOrders({...expandedOrders,[row.id]:!expandedOrders[row.id]})}>{expandedOrders[row.id]?'Sembunyikan':'Rincian'}</button>
                </div>
                {expandedOrders[row.id]&&<div className="order-mobile-meta order-mobile-meta-extra">
                  <div><span>Kasir</span><b>{row.created_by_name||row.created_by_login_id||'Data lama'}</b></div>
                  <div><span>Dibuat</span><b>{new Date(row.created_at).toLocaleDateString('id-ID',{day:'2-digit',month:'2-digit',year:'2-digit'})}</b></div>
                </div>}

                <div className="order-mobile-primary-actions">
                  <button className="order-mobile-detail" onClick={()=>setDetail(row)}><Eye size={17}/>Detail</button>
                  <button className="order-mobile-print" onClick={()=>printReceipt(row)}><Printer size={17}/>Cetak</button>
                </div>

                <div className="order-mobile-secondary-actions">
                  {proof
                    ? <button type="button" className="delivery-proof-badge" onClick={()=>window.open(proof.photo_url,'_blank')}><Image size={13}/>Lihat Bukti Kirim</button>
                    : <button type="button" className="delivery-confirm-button" onClick={()=>openDelivery(row)}><Truck size={13}/>Konfirmasi Kurir</button>}
                  <button
                    type="button"
                    className="order-delete-request-button"
                    onClick={()=>{setDeleteTarget(row);setDeleteReason('');setDeletePhrase('');setMessage('')}}
                    title={profile?.role==='owner'?'Hapus Order':'Ajukan Hapus ke Owner'}
                  >
                    <Trash2 size={14}/>{profile?.role==='owner'?'Hapus':'Ajukan Hapus'}
                  </button>
                </div>
              </article>
            )
          })}
        </div>

        <div className="table-wrap order-desktop-table">
          <table className="orders-table orders-table-compact">
            <thead>
              <tr>
                <th>Order</th>
                <th>Pelanggan</th>
                <th>Layanan</th>
                <th>Status</th>
                <th>Pembayaran</th>
                <th>Total</th>
                <th className="order-actions-heading">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={7} className="table-empty">Memuat order...</td></tr>}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={7} className="table-empty"><ShoppingBag size={30}/>Belum ada order.</td></tr>
              )}
              {filtered.map(row => {
                const isOpen=!!expandedOrders[row.id]
                const proofRow=deliveryProofByOrder.get(row.id)
                return <Fragment key={row.id}>
                <tr className={`order-main-row status-row-${row.status} ${isOrderOverdue(row)?'is-overdue':''}`}>
                  <td className="order-no-cell">
                    <b>{row.order_no}</b>
                    <small>{new Date(row.created_at).toLocaleDateString('id-ID',{day:'2-digit',month:'2-digit',year:'2-digit'})}</small>
                    {isOrderOverdue(row)&&<small className="order-overdue-mini">TERLAMBAT</small>}
                    {(()=>{
                      const assignment=orderAssignmentMap.get(row.id)
                      const missingWorker=!assignment?.worker_id
                      const missingCourier=!assignment?.courier_id
                      if(!missingWorker&&!missingCourier)return null
                      return <div className="order-assignment-mini-warning">
                        {missingWorker&&<span>Pengerjaan kosong</span>}
                        {missingCourier&&<span>Kurir kosong</span>}
                      </div>
                    })()}
                  </td>
                  <td><b>{row.customer_name}</b><small>{row.customer_phone}</small></td>
                  <td className="order-service-cell">
                    {(serviceItemsByOrder.get(row.id)||[]).length
                      ? <div className="order-service-list">
                          {(serviceItemsByOrder.get(row.id)||[]).map((item,index)=>{
                            const qty=Number(item.quantity||0)
                            const formattedQty=Number.isInteger(qty)
                              ? String(qty)
                              : qty.toLocaleString('id-ID',{maximumFractionDigits:2})
                            return <span className="order-service-chip" key={`${row.id}-${index}`}>
                              <b>{item.service_name}</b>
                              <small>{formattedQty} {item.unit}</small>
                            </span>
                          })}
                        </div>
                      : <span className="order-service-empty">-</span>}
                  </td>
                  <td>
                    {statusFlow.indexOf(row.status)>=0&&statusFlow.indexOf(row.status)<statusFlow.length-1
                      ? <button
                          type="button"
                          className={`badge status-${row.status} clickable-order-status`}
                          onClick={()=>void advanceStatus(row)}
                          disabled={statusBusyId===row.id}
                          title={`Klik untuk lanjut ke ${statusLabels[statusFlow[statusFlow.indexOf(row.status)+1]]}`}
                        >
                          {statusBusyId===row.id?'Memproses...':statusLabels[row.status]}
                          <ChevronRight size={12}/>
                        </button>
                      : <span className={`badge status-${row.status}`}>{statusLabels[row.status]}</span>}
                  </td>
                  <td><span className={`badge payment-${row.payment_status}`}>{paymentLabels[row.payment_status]}</span><small>{formatRupiah(row.paid_amount)} / {formatRupiah(row.total)}</small></td>
                  <td><b>{formatRupiah(row.total)}</b></td>
                  <td className="order-actions-cell">
                    <div className="order-row-actions">
                      <button type="button" className="order-view-button order-detail-button" onClick={() => setDetail(row)} aria-label={`Lihat detail ${row.order_no}`}>Detail</button>
                      <button type="button" className="order-more-button" aria-label={`Aksi lain untuk ${row.order_no}`} title="Aksi lain" onClick={()=>setOrderMenu(row)}><MoreHorizontal size={18}/></button>
                    </div>
                    <button type="button" className="order-expand-toggle" aria-expanded={isOpen} onClick={()=>setExpandedOrders({...expandedOrders,[row.id]:!isOpen})}>{isOpen?'Sembunyikan':'Rincian'}{isOpen?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button>
                  </td>
                </tr>
                {isOpen&&<tr className="order-detail-row">
                  <td colSpan={7}>
                    <div className="order-detail-grid">
                      <div><span>Estimasi selesai</span>{row.due_at
                        ? <b className={isOrderOverdue(row)?'overdue-text':''}>{new Date(row.due_at).toLocaleDateString('id-ID')} {new Date(row.due_at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}{isOrderOverdue(row)?' • TERLAMBAT':''}</b>
                        : <b className="order-no-due">Belum diatur</b>}</div>
                      <div><span>Pengiriman</span>{proofRow
                        ? <button type="button" className="delivery-proof-badge" onClick={()=>window.open(proofRow.photo_url,'_blank')} title="Lihat foto bukti pengiriman"><Image size={13}/>Terkirim</button>
                        : <button type="button" className="delivery-confirm-button" onClick={()=>openDelivery(row)} title="Konfirmasi kurir telah mengirim order"><Truck size={13}/>Konfirmasi Kurir</button>}</div>
                      <div><span>Kasir</span><b>{row.created_by_name||row.created_by_login_id||'Data lama'}</b></div>
                      <div><span>Dibuat</span><b>{new Date(row.created_at).toLocaleString('id-ID',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'})}</b></div>
                      <div className="order-detail-address"><span>Alamat</span><b>{customerAddressById.get(row.customer_id)||'Belum diisi'}</b></div>
                    </div>
                  </td>
                </tr>}
                </Fragment>
              })}
            </tbody>
          </table>
        </div>
      </section>

      {orderMenu&&<Modal title={`Aksi — ${orderMenu.order_no}`} onClose={()=>setOrderMenu(null)}>
        <div className="order-action-menu">
          <button type="button" className="order-reprint-button" onClick={()=>{const r=orderMenu;setOrderMenu(null);printReceipt(r)}}><Printer size={16}/>Cetak Ulang Nota</button>
          <button type="button" className="order-delete-request-button" onClick={()=>{const r=orderMenu;setOrderMenu(null);setDeleteTarget(r);setDeleteReason('');setDeletePhrase('');setMessage('')}}><Trash2 size={16}/>{profile?.role==='owner'?'Hapus Order':'Ajukan Hapus ke Owner'}</button>
        </div>
      </Modal>}

      {modalOpen && (
        <Modal title="Order Laundry Baru" onClose={() => setModalOpen(false)}>
          <form className="modal-form order-form" onSubmit={submit}>
            <label>
              Pelanggan
              <select value={form.customer_id} onChange={event => setForm({...form, customer_id: event.target.value})} required>
                <option value="">Pilih pelanggan</option>
                {customers.map(row => <option key={row.id} value={row.id}>{row.name} — {row.phone}</option>)}
              </select>
            </label>

            <div className="order-items-heading">
              <div><b>Rincian Layanan</b><small>Tambahkan berat atau jumlah item.</small></div>
              <button type="button" className="secondary-button" onClick={addItem}><Plus size={16}/> Tambah Layanan</button>
            </div>

            <div className="order-items">
              {items.length === 0 && <div className="mini-empty">Belum ada layanan.</div>}
              {items.map(item => (
                <div className="order-item-row" key={item.key}>
                  <label>
                    Layanan
                    <select value={item.service_id} onChange={event => changeService(item.key, event.target.value)}>
                      {services.map(service => <option key={service.id} value={service.id}>{service.name} — {formatRupiah(Number(service.price))}/{service.unit}</option>)}
                    </select>
                  </label>
                  <label>
                    Jumlah ({item.unit})
                    <input
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="done"
                      className="flex-number-input"
                      value={quantityDraft[item.key]??String(item.quantity)}
                      onFocus={event=>event.currentTarget.select()}
                      onChange={event=>changeQuantityDraft(item.key,event.target.value)}
                      onBlur={()=>finishQuantityEdit(item.key)}
                      placeholder="0.1"
                    />
                  </label>
                  <div className="item-subtotal"><span>Subtotal</span><b>{formatRupiah(item.subtotal)}</b></div>
                  <button type="button" className="remove-item-button" onClick={() => removeItem(item.key)} aria-label="Hapus layanan"><Trash2 size={17}/></button>
                </div>
              ))}
            </div>

            <div className="form-grid-two">
              <label>Diskon<input type="number" min="0" value={form.discount||''} placeholder="0" onChange={event => setForm({...form, discount: Number(event.target.value)})}/></label>
              <label>Pembayaran Awal<input type="number" min="0" value={form.paid_amount||''} placeholder="0" onChange={event => setForm({...form, paid_amount: Number(event.target.value)})}/></label>
              <label>Estimasi Selesai<input type="datetime-local" value={form.due_at} onChange={event => setForm({...form, due_at: event.target.value})}/></label>
              <label>Catatan<input value={form.notes} onChange={event => setForm({...form, notes: event.target.value})} placeholder="Contoh: jangan pakai pewangi kuat"/></label>
            </div>

            <div className="order-total-box">
              <div><span>Subtotal</span><b>{formatRupiah(subtotal)}</b></div>
              <div><span>Diskon</span><b>{formatRupiah(Number(form.discount || 0))}</b></div>
              <div className="grand-total"><span>Total</span><b>{formatRupiah(total)}</b></div>
              <div><span>Status Pembayaran</span><b>{paymentLabels[paymentStatus(total, Number(form.paid_amount || 0))]}</b></div>
            </div>

            {message && <div className="error-box">{message}</div>}
            <div className="form-actions">
              <button type="button" className="secondary-button" onClick={() => setModalOpen(false)}>Batal</button>
              <button className="primary-button" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan Order'}</button>
            </div>
          </form>
        </Modal>
      )}

      {deleteTarget&&(
        <Modal title={`${profile?.role==='owner'?'Hapus':'Ajukan Hapus'} Order — ${deleteTarget.order_no}`} onClose={()=>setDeleteTarget(null)}>
          <div className="modal-form delete-request-form">
            <div className="delete-request-warning">
              <AlertTriangle size={20}/>
              <div>
                <b>{profile?.role==='owner'?'Penghapusan permanen':'Memerlukan persetujuan Owner'}</b>
                <span>{profile?.role==='owner'
                  ? 'Order, item dan pembayaran terkait akan dihapus. Tindakan dicatat pada audit.'
                  : 'Order tidak akan terhapus sampai Owner menyetujui permintaan ini.'}</span>
              </div>
            </div>
            <label>Alasan Penghapusan<textarea rows={3} value={deleteReason} onChange={e=>setDeleteReason(e.target.value)} placeholder="Contoh: order salah input / duplikat"/></label>
            {profile?.role==='owner'&&<label>Konfirmasi Owner <input value={deletePhrase} onChange={e=>setDeletePhrase(e.target.value)} placeholder="Ketik HAPUS ORDER"/></label>}
            {message&&<div className="error-box">{message}</div>}
            <div className="form-actions">
              <button type="button" className="secondary-button" onClick={()=>setDeleteTarget(null)}>Batal</button>
              <button type="button" className={profile?.role==='owner'?'danger-button':'primary-button'} disabled={deleteBusy} onClick={()=>void submitDeleteOrder()}>
                <Trash2 size={16}/>{deleteBusy?'Memproses...':profile?.role==='owner'?'Hapus Order':'Kirim ke Owner'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {deliveryOrder&&(
        <Modal title={`Konfirmasi Kurir — ${deliveryOrder.order_no}`} onClose={()=>{
          if(deliveryPreview.startsWith('blob:'))URL.revokeObjectURL(deliveryPreview)
          setDeliveryOrder(null)
          setDeliveryFile(null)
          setDeliveryPreview('')
          setDeliveryNote('')
        }}>
          <div className="modal-form delivery-proof-form">
            <div className="delivery-order-summary">
              <div><span>Nomor Order</span><b>{deliveryOrder.order_no}</b></div>
              <div><span>Pelanggan</span><b>{deliveryOrder.customer_name}</b></div>
              <div><span>WhatsApp</span><b>{deliveryOrder.customer_phone}</b></div>
              <div className="order-address-row"><span>Alamat</span><b className="order-customer-address">{customerAddressById.get(deliveryOrder.customer_id)||'Belum diisi'}</b></div>
            </div>

            <label className="delivery-photo-upload">
              <Truck size={22}/>
              <span>
                <b>{deliveryFile?'Ganti Foto Bukti':'Ambil / Upload Foto Bukti'}</b>
                <small>Foto paket/barang saat diserahkan kepada pelanggan.</small>
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={e=>void chooseDeliveryFile(e.target.files?.[0]||null)}
              />
            </label>

            {deliveryPreview&&<div className="delivery-photo-preview">
              <img src={deliveryPreview} alt="Preview bukti pengiriman"/>
            </div>}

            <label>
              Catatan Pengiriman (opsional)
              <textarea
                rows={3}
                value={deliveryNote}
                onChange={e=>setDeliveryNote(e.target.value)}
                placeholder="Contoh: diterima Ibu Puspa di rumah"
              />
            </label>

            <div className="delivery-confirm-info">
              <PackageCheck size={18}/>
              <span>
                <b>Konfirmasi Telah Dikirim</b>
                <small>Foto akan disimpan pada nomor order ini dan status order otomatis menjadi Selesai.</small>
              </span>
            </div>

            {message&&<div className="error-box">{message}</div>}

            <div className="form-actions">
              <button type="button" className="secondary-button" onClick={()=>setDeliveryOrder(null)}>Batal</button>
              <button
                type="button"
                className="primary-button"
                disabled={deliveryBusy||!deliveryFile}
                onClick={()=>void submitDelivery()}
              >
                <Truck size={16}/>{deliveryBusy?'Mengirim...':'Konfirmasi Telah Dikirim'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {extraChargeOrder&&profile?.role==='owner'&&(
        <Modal title={`Koreksi Nota / Biaya Tambahan — ${extraChargeOrder.order_no}`} onClose={()=>setExtraChargeOrder(null)}>
          <div className="modal-form">
            <div className="delete-request-warning">
              <CircleDollarSign size={20}/>
              <div>
                <b>Koreksi nota khusus Owner</b>
                <span>Gunakan untuk biaya tambahan setelah order dibuat, misalnya Extra Deep Cleaning. Total dan sisa tagihan akan diperbarui otomatis.</span>
              </div>
            </div>
            <label>Nama Biaya Tambahan
              <input value={extraChargeName} onChange={e=>setExtraChargeName(e.target.value)} placeholder="Contoh: Extra Deep Cleaning"/>
            </label>
            <label>Nominal
              <input type="number" min="1" step="1000" value={extraChargeAmount} onChange={e=>setExtraChargeAmount(e.target.value)} placeholder="Contoh: 25000"/>
            </label>
            <label>Alasan Koreksi
              <textarea rows={3} value={extraChargeReason} onChange={e=>setExtraChargeReason(e.target.value)} placeholder="Contoh: noda berat, pelanggan menyetujui deep cleaning tambahan"/>
            </label>
            <div className="order-total-box">
              <div><span>Total Sekarang</span><b>{formatRupiah(extraChargeOrder.total)}</b></div>
              <div><span>Tambahan</span><b>{formatRupiah(Number(extraChargeAmount)||0)}</b></div>
              <div><span>Total Baru</span><b>{formatRupiah(extraChargeOrder.total+(Number(extraChargeAmount)||0))}</b></div>
              <div><span>Sisa Baru</span><b>{formatRupiah(Math.max(0,extraChargeOrder.total+(Number(extraChargeAmount)||0)-extraChargeOrder.paid_amount))}</b></div>
            </div>
            {message&&<div className="error-box">{message}</div>}
            <div className="form-actions">
              <button type="button" className="secondary-button" onClick={()=>setExtraChargeOrder(null)}>Batal</button>
              <button type="button" className="primary-button" disabled={extraChargeBusy} onClick={()=>void submitExtraCharge()}>
                <Plus size={16}/>{extraChargeBusy?'Menyimpan...':'Tambahkan ke Nota'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {correctionOrder&&profile?.role==='owner'&&(
        <Modal title={`Koreksi Penanggung Jawab — ${correctionOrder.order_no}`} onClose={()=>setCorrectionOrder(null)}>
          <div className="modal-form">
            <div className="delete-request-warning">
              <AlertTriangle size={20}/>
              <div>
                <b>Koreksi khusus Owner</b>
                <span>Bisa koreksi perorangan atau menambah Team Pengerjaan / Team Kurir. Komisi dibagi rata untuk anggota team dan riwayat koreksi disimpan.</span>
              </div>
            </div>
            <label>Dikerjakan oleh
              <select value={correctionWorkerId} onChange={e=>{
                setCorrectionWorkerId(e.target.value)
                setCorrectionWorkerExtraIds(current=>current.filter(id=>id!==e.target.value))
                if(!e.target.value){
                  setCorrectionWorkerExtraIds([])
                  setCorrectionWorkerTeamOpen(false)
                }
              }}>
                <option value="">- Tidak ada -</option>
                {assignableEmployees([correctionWorkerId,...correctionWorkerExtraIds]).map(employee=><option key={`worker-${employee.id}`} value={employee.id}>{employee.full_name} ({employee.login_id}){inactiveMark(employee)}</option>)}
              </select>
              {correctionWorkerId&&<button type="button" className="commission-team-toggle" onClick={()=>setCorrectionWorkerTeamOpen(value=>!value)}>
                <Plus size={14}/>
                {correctionWorkerTeamOpen
                  ?'Tutup Team Pengerjaan'
                  :correctionWorkerExtraIds.length
                    ?`Team Pengerjaan (${correctionWorkerExtraIds.length+1})`
                    :'Tambah Anggota / Kerja Team'}
              </button>}
              {correctionWorkerId&&correctionWorkerTeamOpen&&<div className="commission-team-picker">
                <b>Anggota Pengerjaan Tambahan</b>
                <span>Komisi produksi akan dibagi rata kepada semua anggota team.</span>
                {assignableEmployees([correctionWorkerId,...correctionWorkerExtraIds]).filter(employee=>employee.id!==correctionWorkerId).map(employee=><label key={`correction-worker-team-${employee.id}`}>
                  <input
                    type="checkbox"
                    checked={correctionWorkerExtraIds.includes(employee.id)}
                    onChange={e=>toggleCorrectionTeamMember('worker',employee.id,e.target.checked)}
                  />
                  <span>{employee.full_name}{inactiveMark(employee)}<small>{employee.login_id}</small></span>
                </label>)}
              </div>}
              {correctionWorkerId&&correctionWorkerExtraIds.length>0&&<small>
                Total anggota pengerjaan: {correctionWorkerExtraIds.length+1} orang • pembagian komisi rata
              </small>}
            </label>

            <label>Kurir
              <select value={correctionCourierId} onChange={e=>{
                setCorrectionCourierId(e.target.value)
                setCorrectionCourierExtraIds(current=>current.filter(id=>id!==e.target.value))
                if(!e.target.value){
                  setCorrectionCourierExtraIds([])
                  setCorrectionCourierTeamOpen(false)
                }
              }}>
                <option value="">- Tidak ada -</option>
                {assignableEmployees([correctionCourierId,...correctionCourierExtraIds]).map(employee=><option key={`courier-${employee.id}`} value={employee.id}>{employee.full_name} ({employee.login_id}){inactiveMark(employee)}</option>)}
              </select>
              {correctionCourierId&&<button type="button" className="commission-team-toggle" onClick={()=>setCorrectionCourierTeamOpen(value=>!value)}>
                <Plus size={14}/>
                {correctionCourierTeamOpen
                  ?'Tutup Team Kurir'
                  :correctionCourierExtraIds.length
                    ?`Team Kurir (${correctionCourierExtraIds.length+1})`
                    :'Tambah Anggota / Team Kurir'}
              </button>}
              {correctionCourierId&&correctionCourierTeamOpen&&<div className="commission-team-picker">
                <b>Kurir Tambahan</b>
                <span>Komisi kurir akan dibagi rata kepada semua anggota team kurir.</span>
                {assignableEmployees([correctionCourierId,...correctionCourierExtraIds]).filter(employee=>employee.id!==correctionCourierId).map(employee=><label key={`correction-courier-team-${employee.id}`}>
                  <input
                    type="checkbox"
                    checked={correctionCourierExtraIds.includes(employee.id)}
                    onChange={e=>toggleCorrectionTeamMember('courier',employee.id,e.target.checked)}
                  />
                  <span>{employee.full_name}{inactiveMark(employee)}<small>{employee.login_id}</small></span>
                </label>)}
              </div>}
              {correctionCourierId&&correctionCourierExtraIds.length>0&&<small>
                Total anggota kurir: {correctionCourierExtraIds.length+1} orang • pembagian komisi rata
              </small>}
            </label>
            {zeroCommissionWarnings(
              correctionWorkerId?[correctionWorkerId,...correctionWorkerExtraIds]:[],
              correctionCourierId?[correctionCourierId,...correctionCourierExtraIds]:[],
              commissionRates,commissionEmployeeNames,
              commissionTeamMembers.filter(m=>m.order_id===correctionOrder.id)
            ).map(warning=><div className="info-box" role="status" key={warning}>{warning} Periksa pengaturan komisi sebelum menyimpan.</div>)}
            <label>Alasan Koreksi
              <textarea rows={3} value={correctionReason} onChange={e=>setCorrectionReason(e.target.value)} placeholder="Contoh: salah pilih nama saat input order"/>
            </label>
            <div className="order-total-box">
              <div><span>Status Order</span><b>{statusLabels[correctionOrder.status]}</b></div>
              <div><span>Pembayaran</span><b>{paymentLabels[correctionOrder.payment_status]}</b></div>
              <div><span>Total</span><b>{formatRupiah(correctionOrder.total)}</b></div>
            </div>
            {message&&<div className="error-box">{message}</div>}
            <div className="form-actions">
              <button type="button" className="secondary-button" onClick={()=>setCorrectionOrder(null)}>Batal</button>
              <button type="button" className="primary-button" disabled={correctionBusy} onClick={()=>void submitAssignmentCorrection()}>
                <Pencil size={16}/>{correctionBusy?'Menyimpan...':'Simpan Koreksi'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {!loading&&mayHaveMore&&<div style={{display:'flex',justifyContent:'center',padding:'12px 0 20px'}}><button className="secondary-button" onClick={()=>setOrderLimit(v=>v+ORDER_PAGE_SIZE)}>Muat {ORDER_PAGE_SIZE} Order Lagi</button></div>}

      {detail && (
        <Modal title={`Detail ${detail.order_no}`} onClose={() => setDetail(null)}>
          <div className="order-detail">
            <div><span>Pelanggan</span><b>{detail.customer_name}</b></div>
            <div><span>Kasir / Dibuat oleh</span><b>{detail.created_by_name||detail.created_by_login_id||'Data lama'}</b></div>
            <div><span>WhatsApp</span><b>{detail.customer_phone}</b></div>
            <div className="order-address-row"><span>Alamat</span><b className="order-customer-address">{customerAddressById.get(detail.customer_id)||'Belum diisi'}</b></div>
            <div className="order-detail-services">
              <span>Layanan</span>
              <div>
                {(serviceItemsByOrder.get(detail.id)||[]).length
                  ? (serviceItemsByOrder.get(detail.id)||[]).map((item,index)=>{
                      const qty=Number(item.quantity||0)
                      const formattedQty=Number.isInteger(qty)
                        ? String(qty)
                        : qty.toLocaleString('id-ID',{maximumFractionDigits:2})
                      return <b key={`${detail.id}-detail-${index}`}>{item.service_name} — {formattedQty} {item.unit}</b>
                    })
                  : <b>-</b>}
              </div>
            </div>
            {(extraChargesByOrder.get(detail.id)||[]).length>0&&<div className="order-detail-extra-charges">
              <span>Biaya Tambahan / Koreksi Nota</span>
              <div>
                {(extraChargesByOrder.get(detail.id)||[]).slice().reverse().map(item=><div className="order-extra-charge-line" key={item.id}>
                  <span><b>{item.charge_name}</b><small>{item.reason} • {new Date(item.created_at).toLocaleString('id-ID')}</small></span>
                  <b>{formatRupiah(item.amount)}</b>
                </div>)}
              </div>
            </div>}
            <div className="order-detail-delivery">
              <span>Pengiriman Kurir</span>
              {deliveryProofByOrder.get(detail.id)
                ? <div className="order-detail-delivery-proof">
                    <a href={deliveryProofByOrder.get(detail.id)!.photo_url} target="_blank" rel="noreferrer">
                      <img src={deliveryProofByOrder.get(detail.id)!.photo_url} alt={`Bukti pengiriman ${detail.order_no}`}/>
                    </a>
                    <b>Telah Dikirim</b>
                    <small>{new Date(deliveryProofByOrder.get(detail.id)!.delivered_at).toLocaleString('id-ID')}</small>
                    <small>Konfirmasi: {deliveryProofByOrder.get(detail.id)!.confirmed_by_name||'-'}</small>
                    {deliveryProofByOrder.get(detail.id)!.note&&<small>{deliveryProofByOrder.get(detail.id)!.note}</small>}
                  </div>
                : <button type="button" className="secondary-button" onClick={()=>openDelivery(detail)}>
                    <Truck size={15}/>Konfirmasi Kurir
                  </button>}
            </div>
            <div><span>Dikerjakan oleh</span><b>{commissionNamesForOrder(detail.id,'production')}</b></div>
            <div><span>Kurir</span><b>{commissionNamesForOrder(detail.id,'courier')}</b></div>
            <div><span>Status Cucian</span><b>{statusLabels[detail.status]}</b></div>
            <div><span>Status Pembayaran</span><b>{paymentLabels[detail.payment_status]}</b></div>
            <div><span>Estimasi Selesai</span><b className={isOrderOverdue(detail)?'order-detail-overdue':''}>{detail.due_at?new Date(detail.due_at).toLocaleString('id-ID'):'Belum diatur'}{isOrderOverdue(detail)?' • TERLAMBAT':''}</b></div>
            <div><span>Total</span><b>{formatRupiah(detail.total)}</b></div>
            <div><span>Sudah Bayar</span><b>{formatRupiah(detail.paid_amount)}</b></div>
            <div><span>Sisa</span><b>{formatRupiah(detail.total-detail.paid_amount)}</b></div>
            <div><span>Catatan</span><b>{detail.notes || '-'}</b></div>
            <div className="order-detail-tracking-row">
              <span>Tracking Pelanggan</span>
              <b>/track/{detail.order_no}</b>
            </div>
            {profile?.role==='owner'&&<div className="order-correction-history">
              <div className="order-correction-history-title">
                <span>Riwayat Koreksi Penanggung Jawab</span>
                <b>{(correctionHistoryByOrder.get(detail.id)||[]).length} koreksi</b>
              </div>
              {(correctionHistoryByOrder.get(detail.id)||[]).length===0
                ? <p className="order-correction-history-empty">Belum ada koreksi penanggung jawab untuk order ini.</p>
                : <div className="order-correction-history-list">
                    {(correctionHistoryByOrder.get(detail.id)||[]).map((item,index)=>{
                      const oldWorker=item.old_worker_id?commissionEmployeeNameMap.get(item.old_worker_id)||'Karyawan tidak ditemukan':'-'
                      const newWorker=item.new_worker_id?commissionEmployeeNameMap.get(item.new_worker_id)||'Karyawan tidak ditemukan':'-'
                      const oldCourier=item.old_courier_id?commissionEmployeeNameMap.get(item.old_courier_id)||'Karyawan tidak ditemukan':'-'
                      const newCourier=item.new_courier_id?commissionEmployeeNameMap.get(item.new_courier_id)||'Karyawan tidak ditemukan':'-'
                      const changedBy=commissionEmployeeNameMap.get(item.changed_by)||'Owner'
                      return <div className="order-correction-history-item" key={item.id}>
                        <div className="order-correction-history-meta">
                          <b>Koreksi #{(correctionHistoryByOrder.get(detail.id)||[]).length-index}</b>
                          <span>{new Date(item.changed_at).toLocaleString('id-ID')}</span>
                        </div>
                        <div><span>Dikerjakan oleh</span><b>{oldWorker} → {newWorker}</b></div>
                        <div><span>Kurir</span><b>{oldCourier} → {newCourier}</b></div>
                        <div><span>Alasan</span><b>{item.reason}</b></div>
                        <div><span>Dikoreksi oleh</span><b>{changedBy}</b></div>
                      </div>
                    })}
                  </div>}
            </div>}
            <div className="form-actions order-detail-actions">
              {profile?.role==='owner'&&detail.status!=='cancelled'&&<button
                type="button"
                className="secondary-button order-extra-charge-button"
                onClick={()=>openExtraCharge(detail)}
              >
                <CircleDollarSign size={16}/>Koreksi Nota / Tambah Biaya
              </button>}
              {profile?.role==='owner'&&detail.status!=='cancelled'&&<button
                type="button"
                className="secondary-button"
                onClick={()=>openAssignmentCorrection(detail)}
              >
                <Pencil size={16}/>Koreksi Penanggung Jawab
              </button>}
              <button
                type="button"
                className="secondary-button order-detail-tracking"
                onClick={()=>openCustomerTracking(detail)}
              >
                <ExternalLink size={16}/>Buka Tracking Pelanggan
              </button>
              <button className="whatsapp-button" onClick={()=>void openOrderReceiptWhatsApp(detail,'Halo {{pelanggan}}, berikut rincian nota {{order}}. Status cucian: {{status}}.').catch(error=>setMessage(error instanceof Error?error.message:'WhatsApp gagal dibuka.'))}>
                <MessageCircle size={16}/>WhatsApp Rincian Nota
              </button>
              <button className="secondary-button order-detail-reprint" onClick={()=>printReceipt(detail)}>
                <Printer size={16}/>Cetak Ulang Nota
              </button>
              <button className="primary-button" onClick={() => setDetail(null)}>
                <CheckCircle2 size={16}/>Tutup
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
