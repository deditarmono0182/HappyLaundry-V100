import {dashboardRange, monthNames, type DashboardPeriod} from '../lib/dashboardPeriod'
import {readDashboardPages} from '../lib/dashboardPages'
import {loadCommissionLedger} from '../lib/commissionLedger'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Banknote, BellRing, CheckCircle2, Clock3, Crown, FileSpreadsheet, Landmark, MonitorCog, PackageCheck, ShieldAlert, ShoppingBag, Smartphone, TrendingUp, UserRoundX, Users, WalletCards, WashingMachine, Truck, Image as ImageIcon } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { Modal } from '../components/Modal'
import { StatCard } from '../components/StatCard'
import { formatIDR } from '../lib/format'
import { statusLabels } from '../lib/order'
import { supabase } from '../lib/supabase'
import {useReceivablePeriod} from '../lib/useReceivablePeriod'
import {useFinancialPeriod} from '../lib/useFinancialPeriod'
import { useAuth } from '../lib/auth'
import { downloadXls } from '../lib/exportData'
import type { OrderRow } from '../types/order'
import { addBusinessDays, businessDateKey, businessDateLabel, businessMonthKey, businessParts } from '../lib/businessTime'

interface DashboardOrderItem{
  order_id:string
  service_id:string|null
  service_name:string
  unit:string
  quantity:number
  subtotal:number
}

interface DashboardService{
  id:string
  category:string
}

interface DashboardCommission{
  commission_type:string
  amount:number
  earned_at:string
}

interface DashboardProgressEvent{
  order_id:string
  new_status:string
  created_at:string
}
interface DashboardAssignment{
  order_id:string
  worker_id:string|null
  courier_id:string|null
}

// Cache sementara di memori: saat menu Dashboard dibuka lagi, data terakhir langsung tampil
// sementara data terbaru diambil di latar belakang.
let dashboardCache:null|{owner:boolean;orders:OrderRow[];cash:{amount:number;direction:'in'|'out';created_at:string}[];payments:{amount:number;method:'cash'|'qris'|'transfer'|'other';created_at:string}[];orderItems:DashboardOrderItem[];services:DashboardService[];commissions:DashboardCommission[];assignments:DashboardAssignment[];progressEvents:DashboardProgressEvent[];pendingDeletes:number}=null

export function DashboardPage() {
  const navigate=useNavigate()
  const {profile}=useAuth()
  const isOwner=profile?.role==='owner'
  const cached=dashboardCache&&dashboardCache.owner===(profile?.role==='owner')?dashboardCache:null
  const [orders,setOrders]=useState<OrderRow[]>(()=>cached?.orders||[])
  const [cash,setCash]=useState<{amount:number;direction:'in'|'out';created_at:string}[]>(()=>cached?.cash||[])
  const [payments,setPayments]=useState<{amount:number;method:'cash'|'qris'|'transfer'|'other';created_at:string}[]>(()=>cached?.payments||[])
  const [orderItems,setOrderItems]=useState<DashboardOrderItem[]>(()=>cached?.orderItems||[])
  const [services,setServices]=useState<DashboardService[]>(()=>cached?.services||[])
  const [commissions,setCommissions]=useState<DashboardCommission[]>(()=>cached?.commissions||[])
  const [progressEvents,setProgressEvents]=useState<DashboardProgressEvent[]>(()=>cached?.progressEvents||[])
  const [assignments,setAssignments]=useState<DashboardAssignment[]>(()=>cached?.assignments||[])
  const [attentionOpen,setAttentionOpen]=useState(false)
  const [displayOpen,setDisplayOpen]=useState(false)
  const [message,setMessage]=useState('')
  const [pendingDeletes,setPendingDeletes]=useState(()=>cached?.pendingDeletes||0)
  const [pendingProofs,setPendingProofs]=useState({courier:0,online:0})
  const [revenuePeriod,setRevenuePeriod]=useState<DashboardPeriod>('7d')
  const [selectedMonth,setSelectedMonth]=useState(()=>businessMonthKey())
  const [selectedCategory,setSelectedCategory]=useState<string|null>(null)
  const [businessClock,setBusinessClock]=useState(()=>Date.now())
  const [density,setDensity]=useState<'comfort'|'compact'|'ultra'>(()=>
    (localStorage.getItem('happylaundry-density') as 'comfort'|'compact'|'ultra')||'compact'
  )

  const load=useCallback(async()=>{
    const [o,c,pay,i,s,commissionRes,assignmentRes]=await Promise.all([
      readDashboardPages(()=>supabase.from('v100_orders_view').select('*').order('id',{ascending:true})),
      readDashboardPages(()=>supabase.from('v100_cash_entries').select('amount,direction,created_at').order('id',{ascending:true})),
      readDashboardPages(()=>supabase.from('v100_payments').select('amount,method,created_at').order('id',{ascending:true})),
      readDashboardPages(()=>supabase.from('v100_order_items').select('order_id,service_id,service_name,unit,quantity,subtotal').order('id',{ascending:true})),
      supabase.from('v100_services').select('id,category'),
      loadCommissionLedger(),
      // Dibaca per halaman: tabel ini sudah lebih dari 1.000 baris (batas Supabase per permintaan).
      readDashboardPages(()=>supabase.from('v113_order_commissions').select('order_id,worker_id,courier_id').order('order_id',{ascending:true}))
    ])
    if(o.error||c.error||pay.error||i.error||s.error||commissionRes.error||assignmentRes.error)setMessage((o.error||c.error||pay.error||i.error||s.error||commissionRes.error||assignmentRes.error)?.message||'Gagal memuat data')
    else {
      setOrders((o.data as OrderRow[])||[])
      setCash(c.data||[])
      setPayments((pay.data as {amount:number;method:'cash'|'qris'|'transfer'|'other';created_at:string}[])||[])
      setOrderItems((i.data as DashboardOrderItem[])||[])
      setServices((s.data as DashboardService[])||[])
      setCommissions((commissionRes.data as DashboardCommission[])||[])
      setAssignments((assignmentRes.data as DashboardAssignment[])||[])
      let cachedHistory:DashboardProgressEvent[]=[],cachedPending=0
      if(isOwner){
        const [{count},historyRes]=await Promise.all([
          supabase
            .from('v11306_delete_requests')
            .select('id',{count:'exact',head:true})
            .eq('status','pending'),
          readDashboardPages(()=>supabase
            .from('v113063_order_progress_history')
            .select('order_id,new_status,created_at')
            .eq('new_status','completed')
            .order('id',{ascending:true}))
        ])
        if(historyRes.error)setMessage(historyRes.error.message)
        setPendingDeletes(count||0)
        // Bukti kurir belum diperiksa + bukti pembayaran online menunggu. Galat (mis. SQL 103 belum dijalankan) dianggap 0.
        const [courierProofRes,onlineProofRes]=await Promise.all([
          supabase.from('v112_delivery_proofs').select('id',{count:'exact',head:true}).is('owner_checked_at',null),
          supabase.from('v1129_payment_proofs').select('id',{count:'exact',head:true}).eq('status','pending')
        ])
        setPendingProofs({courier:courierProofRes.error?0:(courierProofRes.count||0),online:onlineProofRes.error?0:(onlineProofRes.count||0)})
        setProgressEvents((historyRes.data as DashboardProgressEvent[])||[])
        cachedHistory=(historyRes.data as DashboardProgressEvent[])||[]
        cachedPending=count||0
      }else{
        setPendingDeletes(0)
        setPendingProofs({courier:0,online:0})
        setProgressEvents([])
      }
      dashboardCache={owner:isOwner,orders:(o.data as OrderRow[])||[],cash:c.data||[],payments:(pay.data as {amount:number;method:'cash'|'qris'|'transfer'|'other';created_at:string}[])||[],orderItems:(i.data as DashboardOrderItem[])||[],services:(s.data as DashboardService[])||[],commissions:(commissionRes.data as DashboardCommission[])||[],assignments:(assignmentRes.data as DashboardAssignment[])||[],progressEvents:cachedHistory,pendingDeletes:cachedPending}
    }
  },[isOwner])

  useEffect(()=>{void load()},[load])

  useEffect(()=>{
    const tick=()=>setBusinessClock(Date.now())
    const timer=window.setInterval(tick,60000)
    const onFocus=()=>tick()
    window.addEventListener('focus',onFocus)
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',onFocus)}
  },[])

  useEffect(()=>{
    document.documentElement.dataset.density=density
  },[density])

  const applyDensity=(value:'comfort'|'compact'|'ultra')=>{
    setDensity(value)
    localStorage.setItem('happylaundry-density',value)
    document.documentElement.dataset.density=value
  }

  const businessToday=businessDateKey(businessClock)
  const today=useMemo(()=>orders.filter(r=>businessDateKey(r.created_at)===businessToday),[orders,businessToday])
  const todayCash=useMemo(()=>cash.filter(r=>businessDateKey(r.created_at)===businessToday),[cash,businessToday])
  const todayPayments=useMemo(()=>payments.filter(r=>businessDateKey(r.created_at)===businessToday),[payments,businessToday])
  const todayCommissions=useMemo(()=>commissions.filter(r=>businessDateKey(r.earned_at)===businessToday),[commissions,businessToday])
  const omzet=today.reduce((s,r)=>s+Number(r.total||0),0)
  const cashIn=todayPayments.reduce((s,r)=>s+Number(r.amount||0),0)
  const expense=todayCash.reduce((s,r)=>s+(r.direction==='out'?Number(r.amount):0),0)
  const todayCommission=todayCommissions.reduce((s,r)=>s+Number(r.amount||0),0)
  const processing=orders.filter(r=>['received','washing','drying','ironing','packing'].includes(r.status)).length
  const ready=orders.filter(r=>r.status==='ready').length
  const overdue=orders.filter(r=>{
    if(!r.due_at)return false
    if(['ready','completed','cancelled'].includes(r.status))return false
    return new Date(r.due_at).getTime()<businessClock
  }).length
  const completed=today.filter(r=>r.status==='completed').length
  const receivable=orders.reduce((s,r)=>s+Math.max(0,Number(r.total)-Number(r.paid_amount)),0)
  const assignmentMap=useMemo(()=>new Map(assignments.map(row=>[row.order_id,row])),[assignments])
  const attention=useMemo(()=>{
    const active=orders.filter(row=>!['completed','cancelled'].includes(row.status))
    const overdueRows=active.filter(row=>
      row.status!=='ready'&&Boolean(row.due_at)&&new Date(row.due_at as string).getTime()<businessClock
    )
    const unpaidRows=orders.filter(row=>row.status!=='cancelled'&&Math.max(0,Number(row.total)-Number(row.paid_amount))>0)
    const readyLongRows=active.filter(row=>{
      if(row.status!=='ready')return false
      const marker=row.progress_last_at||row.due_at||row.created_at
      return businessClock-new Date(marker).getTime()>=24*60*60*1000
    })
    const missingWorkerRows=active.filter(row=>!assignmentMap.get(row.id)?.worker_id)
    const missingCourierRows=active.filter(row=>!assignmentMap.get(row.id)?.courier_id)
    const noDueRows=active.filter(row=>row.status!=='ready'&&!row.due_at)

    const uniqueOrders=new Set<string>()
    ;[overdueRows,unpaidRows,readyLongRows,missingWorkerRows,missingCourierRows,noDueRows]
      .forEach(group=>group.forEach(row=>uniqueOrders.add(row.id)))

    return{
      overdueRows,unpaidRows,readyLongRows,missingWorkerRows,missingCourierRows,noDueRows,
      uniqueCount:uniqueOrders.size,
      issueCount:overdueRows.length+unpaidRows.length+readyLongRows.length+missingWorkerRows.length+missingCourierRows.length+noDueRows.length+(pendingDeletes||0)+pendingProofs.courier+pendingProofs.online
    }
  },[orders,assignmentMap,businessClock,pendingDeletes,pendingProofs])
  const periodRange=useMemo(()=>dashboardRange(revenuePeriod,selectedMonth,new Date(businessClock)),[revenuePeriod,selectedMonth,businessClock])
  const selectedPeriodStart=periodRange.start
  const selectedPeriodEnd=periodRange.end
  const inPeriod=(value:string)=>new Date(value)>=selectedPeriodStart&&new Date(value)<selectedPeriodEnd
  const selectedPeriodCompleted=useMemo(()=>{
    const completedIds=new Set(progressEvents
      .filter(event=>inPeriod(event.created_at))
      .map(event=>event.order_id))

    // Fallback untuk order selesai lama yang dibuat sebelum riwayat progres tersedia.
    for(const order of orders){
      if(order.status!=='completed'||completedIds.has(order.id))continue
      const completedAt=order.progress_last_at||order.created_at
      if(inPeriod(completedAt))completedIds.add(order.id)
    }
    return completedIds.size
  },[progressEvents,orders,selectedPeriodStart,selectedPeriodEnd])

  const selectedPeriodLabel=revenuePeriod==='selected-month'?periodRange.label:revenuePeriod==='today'?'Hari Ini'
    :revenuePeriod==='7d'?'7 Hari'
    :revenuePeriod==='month'?'Bulan Ini'
    :revenuePeriod==='3m'?'3 Bulan'
    :revenuePeriod==='6m'?'6 Bulan'
    :'12 Bulan'

  const chart=useMemo(()=>{
    const now=new Date(businessClock)
    const todayKey=businessDateKey(now)

    type Bucket={label:string;match:(value:string)=>boolean}
    let buckets:Bucket[]=[]

    if(revenuePeriod==='today'){
      buckets=[{label:'Hari Ini',match:value=>businessDateKey(value)===todayKey}]
    }else if(revenuePeriod==='7d'){
      buckets=Array.from({length:7},(_,i)=>{
        const key=addBusinessDays(todayKey,-(6-i))
        return {label:businessDateLabel(`${key}T12:00:00+07:00`,{weekday:'short'}),match:(value:string)=>businessDateKey(value)===key}
      })
    }else if(revenuePeriod==='month'||revenuePeriod==='selected-month'){
      const currentMonth=revenuePeriod==='selected-month'?selectedMonth:businessMonthKey(now)
      const [year,month]=currentMonth.split('-').map(Number)
      const days=new Date(Date.UTC(year,month,0)).getUTCDate()
      buckets=Array.from({length:Math.ceil(days/7)},(_,i)=>{
        const startDay=i*7+1
        const endDay=Math.min(days,startDay+6)
        return {
          label:`${startDay}–${endDay}`,
          match:(value:string)=>{
            if(businessMonthKey(value)!==currentMonth)return false
            const day=businessParts(value).day
            return day>=startDay&&day<=endDay
          }
        }
      })
    }else{
      const count=revenuePeriod==='3m'?3:revenuePeriod==='6m'?6:12
      const current=businessParts(now)
      buckets=Array.from({length:count},(_,i)=>{
        const anchor=new Date(Date.UTC(current.year,current.month-1-(count-1-i),1,12,0,0))
        const y=anchor.getUTCFullYear(),m=anchor.getUTCMonth()+1
        const key=`${y}-${String(m).padStart(2,'0')}`
        return {label:new Intl.DateTimeFormat('id-ID',{month:'short',timeZone:'UTC'}).format(anchor),match:(value:string)=>businessMonthKey(value)===key}
      })
    }

    return buckets.map(bucket=>{
      const bucketOrders=orders.filter(r=>r.status!=='cancelled'&&bucket.match(r.created_at))
      const orderValue=bucketOrders.reduce((sum,r)=>sum+Number(r.total||0),0)
      const cashIn=payments.filter(r=>bucket.match(r.created_at)).reduce((sum,r)=>sum+Number(r.amount||0),0)
      const expense=cash.filter(r=>r.direction==='out'&&bucket.match(r.created_at)).reduce((sum,r)=>sum+Number(r.amount||0),0)
      const commission=commissions.filter(r=>bucket.match(r.earned_at)).reduce((sum,r)=>sum+Number(r.amount||0),0)
      return {
        label:bucket.label,
        omzet:orderValue,
        cashIn,
        net:orderValue-expense-commission,
        orders:bucketOrders.length
      }
    })
  },[orders,payments,cash,commissions,revenuePeriod,selectedMonth,businessClock])

  const maxMoney=Math.max(1,...chart.flatMap(x=>[x.omzet,x.cashIn]))
  const maxOrders=Math.max(1,...chart.map(x=>x.orders))

  const combinedChart=useMemo(()=>{
    const width=760
    const height=250
    const padX=36
    const padY=30
    const innerW=width-padX*2
    const innerH=height-padY*2
    const groupW=innerW/Math.max(1,chart.length)
    const barW=Math.max(8,Math.min(18,groupW/5))
    const moneyY=(value:number)=>padY+innerH-(Math.max(0,value)/maxMoney)*innerH
    const orderPoints=chart.map((item,index)=>({
      x:padX+groupW*(index+.5),
      y:padY+innerH-(item.orders/maxOrders)*innerH,
      value:item.orders,
      label:item.label
    }))
    return{width,height,padX,padY,innerH,groupW,barW,moneyY,orderPoints,orderLine:orderPoints.map(p=>`${p.x},${p.y}`).join(' ')}
  },[chart,maxMoney,maxOrders])

  const periodTitle=`Omzet / Barang Masuk ${selectedPeriodLabel}`

  const categoryRevenue=useMemo(()=>{


    const relevantOrders=orders.filter(o=>inPeriod(o.created_at)&&o.status!=='cancelled')
    const orderMap=new Map(relevantOrders.map(o=>[o.id,o]))
    const serviceCategory=new Map(services.map(s=>[s.id,s.category||'Reguler']))
    const grouped:Record<string,{amount:number;orders:Set<string>;items:number}>={}

    for(const item of orderItems){
      const order=orderMap.get(item.order_id)
      if(!order)continue
      const orderSubtotal=Math.max(0,Number(order.subtotal||0))
      const orderTotal=Math.max(0,Number(order.total||0))
      if(orderTotal<=0)continue

      // V113.0.70: kategori mengikuti NILAI BARANG MASUK, bukan hanya pembayaran.
      // Diskon order dialokasikan proporsional agar total kategori tetap sama dengan nilai order bersih.
      const discountRatio=orderSubtotal>0?Math.min(1,orderTotal/orderSubtotal):1
      const category=item.service_id?serviceCategory.get(item.service_id)||'Reguler':'Reguler'
      if(!grouped[category])grouped[category]={amount:0,orders:new Set<string>(),items:0}
      grouped[category].amount+=Number(item.subtotal||0)*discountRatio
      grouped[category].orders.add(order.id)
      grouped[category].items+=1
    }

    const total=Object.values(grouped).reduce((sum,v)=>sum+v.amount,0)
    return Object.entries(grouped)
      .map(([category,data])=>({
        category,
        amount:data.amount,
        orderCount:data.orders.size,
        itemCount:data.items,
        percentage:total>0?(data.amount/total)*100:0
      }))
      .sort((a,b)=>b.amount-a.amount)
  },[orders,orderItems,services,selectedPeriodStart,selectedPeriodEnd])

  const categoryDetails=useMemo(()=>{
    if(!selectedCategory)return []

    const relevantOrders=orders.filter(o=>inPeriod(o.created_at)&&o.status!=='cancelled')
    const orderMap=new Map(relevantOrders.map(o=>[o.id,o]))
    const serviceCategory=new Map(services.map(s=>[s.id,s.category||'Reguler']))

    return orderItems.flatMap(item=>{
      const order=orderMap.get(item.order_id)
      if(!order)return []
      const category=item.service_id?serviceCategory.get(item.service_id)||'Reguler':'Reguler'
      if(category!==selectedCategory)return []
      const orderSubtotal=Math.max(0,Number(order.subtotal||0))
      const orderTotal=Math.max(0,Number(order.total||0))
      const discountRatio=orderSubtotal>0?Math.min(1,orderTotal/orderSubtotal):1
      return [{
        orderNo:order.order_no,
        customer:order.customer_name,
        phone:order.customer_phone,
        service:item.service_name||selectedCategory,
        unit:item.unit||'',
        quantity:Number(item.quantity||0),
        amount:Number(item.subtotal||0)*discountRatio,
        date:order.created_at
      }]
    }).sort((a,b)=>new Date(b.date).getTime()-new Date(a.date).getTime())
  },[selectedCategory,orders,orderItems,services,selectedPeriodStart,selectedPeriodEnd])

  const selectedCategorySummary=useMemo(()=>({
    total:categoryDetails.reduce((sum,row)=>sum+row.amount,0),
    ordersCount:new Set(categoryDetails.map(row=>row.orderNo)).size,
    items:categoryDetails.length
  }),[categoryDetails])


  const ownerPeriodStart=selectedPeriodStart

  const {financial:ownerFinancial,loading:financialLoading,error:financialError}=useFinancialPeriod(businessDateKey(ownerPeriodStart),periodRange.toKey,isOwner,JSON.stringify([profile?.id,profile?.role,profile?.permissions]))

  const piutangDate=periodRange.toKey>businessDateKey()?businessDateKey():periodRange.toKey
  const piutangDateLabel=businessDateLabel(`${piutangDate}T12:00:00+07:00`,{day:'numeric',month:'long',year:'numeric'})
  const periodReceivable=useReceivablePeriod(piutangDate,isOwner,JSON.stringify([profile?.id,profile?.role,profile?.permissions]))

  const ownerPeriodOrders=useMemo(()=>orders.filter(r=>inPeriod(r.created_at)&&r.status!=='cancelled'),[orders,ownerPeriodStart,selectedPeriodEnd])
  const ownerPeriodCash=useMemo(()=>cash.filter(r=>inPeriod(r.created_at)),[cash,ownerPeriodStart,selectedPeriodEnd])
  const ownerExpense=ownerFinancial?.operating??0
  const ownerPeriodPayments=useMemo(()=>payments.filter(r=>inPeriod(r.created_at)),[payments,ownerPeriodStart,selectedPeriodEnd])
  const ownerCashIn=ownerPeriodPayments.reduce((s,r)=>s+Number(r.amount||0),0)
  const ownerOrderValue=ownerPeriodOrders.reduce((s,r)=>s+Number(r.total||0),0)
  const ownerPeriodCommissions=useMemo(()=>commissions.filter(r=>inPeriod(r.earned_at)),[commissions,ownerPeriodStart,selectedPeriodEnd])
  const ownerProductionCommission=ownerPeriodCommissions.filter(r=>r.commission_type==='production').reduce((s,r)=>s+Number(r.amount||0),0)
  const ownerCourierCommission=ownerPeriodCommissions.filter(r=>r.commission_type==='courier').reduce((s,r)=>s+Number(r.amount||0),0)
  const ownerCommission=ownerProductionCommission+ownerCourierCommission
  const ownerEmployeeCost=ownerFinancial?.employeeCost??ownerCommission
  const ownerProfit=ownerFinancial?.operatingNet??(ownerOrderValue-ownerExpense-ownerEmployeeCost)
  const ownerAfterReserve=ownerFinancial?.netAfterReserve??ownerProfit
  const ownerCashOperatingSurplus=ownerFinancial?.cashOperatingSurplus??(ownerCashIn-ownerExpense-ownerEmployeeCost)
  const ownerCash=ownerPeriodPayments.filter(r=>r.method==='cash').reduce((s,r)=>s+Number(r.amount),0)
  const ownerQris=ownerPeriodPayments.filter(r=>r.method==='qris').reduce((s,r)=>s+Number(r.amount),0)
  const ownerTransfer=ownerPeriodPayments.filter(r=>r.method==='transfer').reduce((s,r)=>s+Number(r.amount),0)
  const ownerAverage=ownerPeriodOrders.length?ownerPeriodOrders.reduce((s,r)=>s+Number(r.total||0),0)/ownerPeriodOrders.length:0

  const exportOwnerReport=()=>{
    if(!ownerFinancial||financialLoading||periodReceivable.total===undefined)return
    downloadXls({
      title:'Laporan Owner HappyLaundry',
      filename:`laporan-owner-${businessDateKey()}`,
      subtitle:periodTitle,
      headers:['Indikator','Nilai'],
      rows:[
        ['Omzet / Nilai Barang Masuk',ownerOrderValue],
        ['Kas Masuk (Terbayar)',ownerCashIn],
        ['Pengeluaran',ownerExpense],
        ['Biaya Karyawan',ownerEmployeeCost],
        ['Bagi Hasil Pengelola (Termasuk Biaya Karyawan)',ownerFinancial?.managerShare||0],
        ['Komisi Produksi',ownerProductionCommission],
        ['Komisi Kurir',ownerCourierCommission],
        ['Laba Bersih Operasional',ownerProfit],
        ['Laba Setelah Cadangan',ownerAfterReserve],
        ['Surplus Kas Operasional',ownerCashOperatingSurplus],
        [`Piutang per ${piutangDateLabel}`,periodReceivable.total],
        ['Tunai',ownerCash],
        ['QRIS',ownerQris],
        ['Transfer',ownerTransfer],
        ['Jumlah Order',ownerPeriodOrders.length],
        ['Rata-rata Nilai Order',ownerAverage],
        ['Sedang Diproses',processing],
        ['Siap Diambil',ready]
      ],
      summary:[['Omzet Barang Masuk',ownerOrderValue],['Kas Masuk',ownerCashIn],['Biaya Operasional',ownerExpense],['Biaya Karyawan',ownerEmployeeCost],
        ['Bagi Hasil Pengelola (Termasuk Biaya Karyawan)',ownerFinancial?.managerShare||0],['Laba Bersih Operasional',ownerProfit],['Laba Setelah Cadangan',ownerAfterReserve],['Surplus Kas Operasional',ownerCashOperatingSurplus]]
    })
  }


  const topCustomers=useMemo(()=>{
    const grouped=new Map<string,{
      name:string
      phone:string
      count:number
      total:number
      paid:number
      lastOrder:string
    }>()

    for(const order of orders){
      if(order.status==='cancelled')continue
      const key=(order.customer_phone||order.customer_name||order.id).trim().toLowerCase()
      const current=grouped.get(key)||{
        name:order.customer_name||'Pelanggan',
        phone:order.customer_phone||'',
        count:0,
        total:0,
        paid:0,
        lastOrder:order.created_at
      }

      current.count+=1
      current.total+=Number(order.total||0)
      current.paid+=Number(order.paid_amount||0)
      if(new Date(order.created_at)>new Date(current.lastOrder)){
        current.lastOrder=order.created_at
      }

      grouped.set(key,current)
    }

    return Array.from(grouped.values())
      .sort((a,b)=>b.count-a.count||b.total-a.total)
      .slice(0,5)
  },[orders])


  return <div className="owner-dashboard-page regular-report-page" data-typography="regular">
    <PageHeader eyebrow="OWNER DASHBOARD" title="Ringkasan Operasional" description="Pantau omzet, keuangan, pembayaran, order, proses cucian, dan piutang." hideBack
      action={<span className="dashboard-header-actions"><button type="button" className="secondary-button dashboard-display-chip" aria-expanded={displayOpen} onClick={()=>setDisplayOpen((open:boolean)=>!open)}><MonitorCog size={18}/> Tampilan: {density==='comfort'?'Comfort':density==='ultra'?'Ultra Compact':'Compact'}</button>{isOwner?<button type="button" className="secondary-button" disabled={financialLoading||!ownerFinancial||periodReceivable.total===undefined} onClick={exportOwnerReport}><FileSpreadsheet size={18}/> Export Laporan Owner</button>:null}</span>}
    />
    {message&&<div className="error-box inline-message">{message}</div>}

    {isOwner&&pendingDeletes>0&&
      <button type="button" className="dashboard-delete-approval-alert" onClick={()=>navigate('/delete-approvals')}>
        <span className="dashboard-delete-alert-icon"><ShieldAlert size={22}/></span>
        <span className="dashboard-delete-alert-copy">
          <b>Ada {pendingDeletes} permintaan hapus menunggu persetujuan</b>
          <small>Order atau Pengeluaran belum terhapus. Klik untuk periksa dan Setujui/Tolak.</small>
        </span>
        <span className="dashboard-delete-alert-count">{pendingDeletes>99?'99+':pendingDeletes}</span>
        <span className="dashboard-delete-alert-action">Periksa →</span>
      </button>}

    {isOwner&&<button type="button" className={`dashboard-attention-center ${attention.issueCount>0?'has-issues':'is-clear'}`} onClick={()=>setAttentionOpen(true)}>
      <span className="dashboard-attention-icon"><BellRing size={22}/></span>
      <span className="dashboard-attention-copy">
        <b>Perlu Perhatian</b>
        <small>{attention.issueCount>0
          ?(attention.uniqueCount>0?`${attention.uniqueCount} order memiliki hal yang perlu diperiksa`:'Ada permintaan atau bukti yang menunggu Owner')
          :'Tidak ada masalah operasional yang terdeteksi saat ini'}</small>
      </span>
      <span className="dashboard-attention-summary">
        <span className="att-debt"><WalletCards size={13}/> Piutang <b>{attention.unpaidRows.length}</b></span>
        <span className="att-late"><AlertTriangle size={13}/> Terlambat <b>{attention.overdueRows.length}</b></span>
        <span className="att-assign"><UserRoundX size={13}/> Penugasan <b>{attention.missingWorkerRows.length+attention.missingCourierRows.length}</b></span>
        <span className="att-ready"><Clock3 size={13}/> Siap lama <b>{attention.readyLongRows.length}</b></span>
      </span>
      <span className="dashboard-attention-total" title="Total peringatan: piutang, terlambat, siap lama, penugasan, tanpa tenggat, persetujuan hapus, bukti kurir, dan bayar online">{attention.issueCount>99?'99+':attention.issueCount}</span>
    </button>}

    {displayOpen&&<section className="panel dashboard-display-customizer">
      <div className="dashboard-display-title">
        <div className="dashboard-display-icon"><MonitorCog size={20}/></div>
        <div>
          <b>Tampilan Aplikasi</b>
          <small>Setiap karyawan dapat memilih ukuran tampilan yang nyaman di perangkat ini.</small>
        </div>
      </div>
      <div className="dashboard-density-options">
        <button type="button" className={density==='comfort'?'active':''} onClick={()=>applyDensity('comfort')}>
          <b>Comfort</b><span>Besar & lega</span>
        </button>
        <button type="button" className={density==='compact'?'active':''} onClick={()=>applyDensity('compact')}>
          <b>Compact</b><span>Rekomendasi</span>
        </button>
        <button type="button" className={density==='ultra'?'active':''} onClick={()=>applyDensity('ultra')}>
          <b>Ultra Compact</b><span>Data lebih banyak</span>
        </button>
      </div>
      <small className="dashboard-display-device-note">Pengaturan tersimpan di perangkat/browser ini dan tidak mengubah tampilan pengguna lain.</small>
      <button type="button" className="dashboard-display-toggle is-close" aria-expanded={true} onClick={()=>setDisplayOpen(false)}>Sembunyikan</button>
    </section>}
    <section className="stats-grid dashboard-stats">
      <StatCard label="Omzet / Barang Masuk Hari Ini" value={formatIDR(omzet)} caption={`Kas masuk ${formatIDR(cashIn)}`} icon={Banknote}/>
      <StatCard label="Order Hari Ini" value={String(today.length)} caption="Order masuk hari ini" icon={ShoppingBag}/>
      <StatCard label="Sedang Diproses" value={String(processing)} caption="Belum siap diambil" icon={WashingMachine}/>
      <article
        className={`stat-card dashboard-overdue-stat-card ${overdue>0?'has-overdue':''}`}
        role="button"
        tabIndex={0}
        onClick={()=>navigate('/orders?status=overdue')}
        onKeyDown={(event)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();navigate('/orders?status=overdue')}}}
        title="Lihat order terlambat"
      >
        <div className="stat-icon"><AlertTriangle size={24}/></div>
        <div><span>Terlambat</span><strong>{overdue}</strong><small>Klik untuk lihat order</small></div>
      </article>
      <StatCard label="Siap Diambil" value={String(ready)} caption="Menunggu pelanggan" icon={PackageCheck}/>
      <StatCard label="Selesai Hari Ini" value={String(completed)} caption="Order selesai" icon={CheckCircle2}/>
      <button type="button" className="dashboard-click-stat" onClick={()=>navigate('/receivables')} title="Buka daftar piutang">
        <StatCard label="Piutang Aktif Saat Ini" value={formatIDR(receivable)} caption="Sisa tagihan • Klik untuk lihat" icon={AlertTriangle}/>
      </button>
      <StatCard label="Kas Masuk Hari Ini" value={formatIDR(cashIn)} caption="Pembayaran diterima hari ini" icon={WalletCards}/>
    </section>
    {isOwner&&<section className="panel owner-business-report">
      <div className="panel-heading">
        <div><h3><TrendingUp size={18}/> Kontrol Bisnis Owner</h3><p>Omzet mengikuti nilai order/barang masuk. Piutang tidak mengurangi laba; Surplus Kas Operasional menunjukkan kas masuk setelah biaya periode.</p></div>
      </div>
      <>{financialLoading&&<p role="status">Memuat ringkasan periode...</p>}{financialError&&<div className="error-box">{financialError}</div>}{periodReceivable.loading&&<p role="status">Memuat piutang tanggal laporan...</p>}{periodReceivable.error&&<div className="error-box">{periodReceivable.error} <button type="button" className="secondary-button" onClick={periodReceivable.refresh}>Coba Lagi Piutang</button></div>}</>
      <div className="owner-business-kpis owner-business-kpis-six">
        <div><span>Omzet / Barang Masuk</span><strong className="dashboard-money-value">{formatIDR(ownerOrderValue)}</strong></div>
        <div><span>Kas Masuk</span><strong className="dashboard-money-value">{formatIDR(ownerCashIn)}</strong></div>
        <div><span>Biaya Operasional</span><strong className="dashboard-money-value">{ownerFinancial?formatIDR(ownerExpense):'—'}</strong></div>
        <div><span>Biaya Karyawan</span><strong className="dashboard-money-value">{ownerFinancial?formatIDR(ownerEmployeeCost):'—'}</strong></div>
        <div><span>Bagi Hasil Pengelola</span><strong className="dashboard-money-value">{ownerFinancial?formatIDR(ownerFinancial.managerShare):'—'}</strong></div>
        <div className={ownerProfit>=0?'profit-positive':'profit-negative'}><span>Laba Bersih Operasional</span><strong className="dashboard-money-value">{ownerFinancial?formatIDR(ownerProfit):'—'}</strong></div>
        <div className={ownerCashOperatingSurplus>=0?'profit-positive':'profit-negative'}><span>Surplus Kas Operasional</span><strong className="dashboard-money-value">{ownerFinancial?formatIDR(ownerCashOperatingSurplus):'—'}</strong></div>
        <button type="button" className="owner-receivable-period" disabled={periodReceivable.total===undefined} onClick={()=>navigate(`/receivables?as_of=${piutangDate}&view=historical`)}><span>Piutang per {piutangDateLabel}</span><strong className="dashboard-money-value">{periodReceivable.total===undefined?'—':formatIDR(periodReceivable.total)}</strong><small>Lihat rincian tanggal ini</small></button>
      </div>
      <div className="owner-payment-breakdown">
        <div><Banknote size={18}/><span>Tunai</span><b className="dashboard-money-value">{formatIDR(ownerCash)}</b></div>
        <div><Smartphone size={18}/><span>QRIS</span><b className="dashboard-money-value">{formatIDR(ownerQris)}</b></div>
        <div><Landmark size={18}/><span>Transfer</span><b className="dashboard-money-value">{formatIDR(ownerTransfer)}</b></div>
        <div><ShoppingBag size={18}/><span>Jumlah Order Masuk</span><b>{ownerPeriodOrders.length}</b></div>
        <div><WalletCards size={18}/><span>Rata-rata Order</span><b className="dashboard-money-value">{formatIDR(ownerAverage)}</b></div>
      </div>
    </section>}

    <section className="dashboard-grid">
      <article className="panel">
        <div className="panel-heading dashboard-revenue-heading">
          <div>
            <h3>{periodTitle}</h3>
            <p>Omzet/barang masuk, kas masuk, dan jumlah order pada periode yang sama.</p>
          </div>
          <div className="revenue-period-tabs">
            <button className={revenuePeriod==='today'?'active':''} onClick={()=>setRevenuePeriod('today')}>Hari Ini</button>
            <button className={revenuePeriod==='7d'?'active':''} onClick={()=>setRevenuePeriod('7d')}>7 Hari</button>
            <button className={revenuePeriod==='month'?'active':''} onClick={()=>setRevenuePeriod('month')}>Bulan Ini</button>
            <button className={revenuePeriod==='3m'?'active':''} onClick={()=>setRevenuePeriod('3m')}>3 Bulan</button>
            <button className={revenuePeriod==='6m'?'active':''} onClick={()=>setRevenuePeriod('6m')}>6 Bulan</button>
            <button className={revenuePeriod==='12m'?'active':''} onClick={()=>setRevenuePeriod('12m')}>12 Bulan</button>
            <button className={revenuePeriod==='selected-month'?'active':''} onClick={()=>setRevenuePeriod('selected-month')}>Pilih Bulan</button>
          </div>
        </div>
        <div className="dashboard-month-picker">
          {revenuePeriod==="selected-month"&&<><label>Bulan<select aria-label="Nama bulan" value={selectedMonth.slice(5)} onChange={e=>{setSelectedMonth(`${selectedMonth.slice(0,4)}-${e.target.value}`);setRevenuePeriod('selected-month')}}>
            {monthNames.map((name,index)=><option key={name} value={String(index+1).padStart(2,'0')}>{name}</option>)}
          </select></label>
          <label>Tahun<select aria-label="Tahun laporan" value={selectedMonth.slice(0,4)} onChange={e=>{setSelectedMonth(`${e.target.value}-${selectedMonth.slice(5)}`);setRevenuePeriod('selected-month')}}>
            {Array.from({length:21},(_,i)=>businessParts(businessClock).year-i).map(year=><option key={year} value={year}>{year}</option>)}
          </select></label></>}
          <span>Periode aktif: {selectedPeriodLabel} (WIB)</span>
        </div>
        <div className={`owner-combined-chart ${chart.length>12?"is-dense":""}`}>
          <div className="owner-chart-legend">
            <span className="legend-order-value">Omzet / Barang Masuk</span>
            <span className="legend-cash-in">Kas Masuk</span>
            <span className="legend-order-count">Jumlah Order</span>
          </div>
          <svg viewBox={`0 0 ${combinedChart.width} ${combinedChart.height}`} role="img" aria-label={periodTitle}>
            {[0,1,2,3,4].map(level=>{
              const y=combinedChart.padY+(combinedChart.innerH/4)*level
              return <line key={level} x1={combinedChart.padX} x2={combinedChart.width-combinedChart.padX} y1={y} y2={y} className="revenue-grid-line"/>
            })}
            {chart.map((item,index)=>{
              const center=combinedChart.padX+combinedChart.groupW*(index+.5)
              const values=[
                {value:item.omzet,x:center-combinedChart.barW*.65,cls:'owner-bar-order-value'},
                {value:item.cashIn,x:center+combinedChart.barW*.65,cls:'owner-bar-cash-in'}
              ]
              return <g key={`${item.label}-${index}`}>
                {values.map((bar,barIndex)=>{
                  const y=combinedChart.moneyY(bar.value)
                  const h=combinedChart.padY+combinedChart.innerH-y
                  return <rect key={barIndex} x={bar.x-combinedChart.barW/2} y={y} width={combinedChart.barW} height={Math.max(2,h)} rx="4" className={bar.cls}/>
                })}
              </g>
            })}
            {combinedChart.orderLine&&<polyline points={combinedChart.orderLine} fill="none" className="owner-order-line"/>}
            {combinedChart.orderPoints.map((point,index)=><g key={`${point.label}-orders-${index}`}>
              <circle cx={point.x} cy={point.y} r="5" className="owner-order-point"/>
              <text x={point.x} y={Math.max(14,point.y-10)} textAnchor="middle" className="owner-order-count-text">{point.value}</text>
            </g>)}
          </svg>
          <div className="owner-chart-labels">
            {chart.map((item,index)=><div key={`${item.label}-summary-${index}`}>
              <b>{item.label}</b>
              <span>Barang {formatIDR(item.omzet)}</span>
              <span>Kas {formatIDR(item.cashIn)}</span>
              <strong>{item.orders} order</strong>
            </div>)}
          </div>
        </div>
      </article>
      <article className="panel">
        <div className="panel-heading"><div><h3>Status Order</h3><p>Order aktif saat ini + selesai sesuai periode grafik.</p></div></div>
        <div className="status-summary">
          {(['received','washing','drying','ironing','packing','ready'] as const).map(s=><div key={s}><span className={`status-dot status-${s}`}/><span>{statusLabels[s]}</span><b>{orders.filter(r=>r.status===s).length}</b></div>)}
          <div><span className="status-dot status-completed"/><span>Selesai / Terkirim <small>({selectedPeriodLabel})</small></span><b>{selectedPeriodCompleted}</b></div>
        </div>
      </article>
    </section>
    <section className="panel dashboard-category-revenue">
      <div className="panel-heading">
        <div>
          <h3>Omzet / Barang Masuk per Kategori Layanan</h3>
          <p>Nilai barang masuk dan persentase kontribusi berdasarkan order pada periode grafik di atas.</p>
        </div>
      </div>
      {categoryRevenue.length===0
        ? <div className="table-empty">Belum ada omzet kategori pada periode ini.</div>
        : <div className="category-card-list">
            {categoryRevenue.map((item,index)=><button
              type="button"
              className="category-card-row"
              key={item.category}
              onClick={()=>setSelectedCategory(item.category)}
              title={`Klik untuk lihat detail ${item.category}`}
            >
              <span className={`category-card-rank rank-${index+1}`}>{index+1}</span>
              <div className="category-card-info">
                <b>{item.category}</b>
                <small>Klik untuk lihat detail layanan & order</small>
              </div>
              <div className="category-card-stat">
                <span>Order</span>
                <strong>{item.orderCount}</strong>
              </div>
              <div className="category-card-stat">
                <span>Item Layanan</span>
                <strong>{item.itemCount}</strong>
              </div>
              <div className="category-card-stat">
                <span>Barang Masuk</span>
                <strong>{formatIDR(item.amount)}</strong>
              </div>
              <div className="category-card-stat category-card-percent">
                <span>Kontribusi</span>
                <strong>{item.percentage.toFixed(1)}%</strong>
              </div>
            </button>)}
          </div>}
    </section>
    <section className="panel dashboard-top-customers">
      <div className="panel-heading dashboard-top-customers-heading">
        <div>
          <h3><Users size={18}/> Pelanggan dengan Transaksi Terbanyak</h3>
          <p>5 pelanggan paling aktif berdasarkan jumlah order. Order dibatalkan tidak dihitung.</p>
        </div>
        <button type="button" className="secondary-button" onClick={()=>navigate('/customers')}>Lihat Pelanggan</button>
      </div>

      {topCustomers.length===0
        ? <div className="table-empty">Belum ada transaksi pelanggan.</div>
        : <div className="top-customer-list">
            {topCustomers.map((customer,index)=><button
              type="button"
              className="top-customer-row"
              key={`${customer.phone}-${customer.name}-${index}`}
              onClick={()=>navigate(`/orders?customer=${encodeURIComponent(customer.phone||customer.name)}`)}
              title="Klik untuk lihat order pelanggan"
            >
              <span className={`top-customer-rank rank-${index+1}`}>
                {index===0?<Crown size={16}/>:index+1}
              </span>
              <div className="top-customer-info">
                <b>{customer.name}</b>
                <small>{customer.phone||'Tanpa nomor telepon'}</small>
              </div>
              <div className="top-customer-stat">
                <span>Transaksi</span>
                <strong>{customer.count}</strong>
              </div>
              <div className="top-customer-stat">
                <span>Total Belanja</span>
                <strong>{formatIDR(customer.total)}</strong>
              </div>
              <div className="top-customer-stat">
                <span>Terakhir</span>
                <strong>{new Date(customer.lastOrder).toLocaleDateString('id-ID')}</strong>
              </div>
            </button>)}
          </div>}
    </section>

    <section className="panel recent-orders">
      <div className="panel-heading"><div><h3>Order Terbaru</h3><p>10 transaksi terbaru.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Order</th><th>Pelanggan</th><th>Status</th><th>Total</th><th>Sisa</th><th>Dibuat</th></tr></thead>
      <tbody>{orders.slice(0,10).map(r=><tr key={r.id}><td><b>{r.order_no}</b></td><td><b>{r.customer_name}</b><small>{r.customer_phone}</small></td><td><span className={`badge status-${r.status}`}>{statusLabels[r.status]}</span></td><td>{formatIDR(r.total)}</td><td>{formatIDR(Math.max(0,Number(r.total)-Number(r.paid_amount)))}</td><td>{new Date(r.created_at).toLocaleString('id-ID')}</td></tr>)}
      {orders.length===0&&<tr><td colSpan={6} className="table-empty">Belum ada order.</td></tr>}</tbody></table></div>
    </section>
    {attentionOpen&&<Modal title="Pusat Peringatan Operasional" onClose={()=>setAttentionOpen(false)} className="dashboard-attention-modal">
      <div className="attention-modal-summary">
        <div><span>Order perlu diperiksa</span><b>{attention.uniqueCount}</b></div>
        <div><span>Total peringatan</span><b>{attention.issueCount}</b></div>
      </div>
      <div className="attention-issue-list">
        <button type="button" className={attention.overdueRows.length?'has-count':''} onClick={()=>navigate('/orders?status=overdue')}>
          <span className="attention-issue-icon"><AlertTriangle size={18}/></span>
          <span><b>Order Terlambat</b><small>Lewat estimasi selesai dan belum siap.</small></span>
          <strong>{attention.overdueRows.length}</strong>
        </button>
        <button type="button" className={attention.unpaidRows.length?'has-count':''} onClick={()=>navigate('/receivables')}>
          <span className="attention-issue-icon"><WalletCards size={18}/></span>
          <span><b>Belum Lunas / Piutang</b><small>Masih ada sisa tagihan pelanggan.</small></span>
          <strong>{attention.unpaidRows.length}</strong>
        </button>
        <button type="button" className={attention.readyLongRows.length?'has-count':''} onClick={()=>navigate('/orders?attention=ready_long')}>
          <span className="attention-issue-icon"><PackageCheck size={18}/></span>
          <span><b>Siap Diambil Lebih dari 24 Jam</b><small>Perlu follow-up pelanggan.</small></span>
          <strong>{attention.readyLongRows.length}</strong>
        </button>
        <button type="button" className={attention.missingWorkerRows.length?'has-count':''} onClick={()=>navigate('/orders?assignment=missing_worker')}>
          <span className="attention-issue-icon"><Users size={18}/></span>
          <span><b>Yang Mengerjakan Belum Diisi</b><small>Penugasan produksi masih kosong.</small></span>
          <strong>{attention.missingWorkerRows.length}</strong>
        </button>
        <button type="button" className={attention.missingCourierRows.length?'has-count':''} onClick={()=>navigate('/orders?assignment=missing_courier')}>
          <span className="attention-issue-icon"><UserRoundX size={18}/></span>
          <span><b>Kurir Belum Diisi</b><small>Penugasan kurir masih kosong.</small></span>
          <strong>{attention.missingCourierRows.length}</strong>
        </button>
        <button type="button" className={attention.noDueRows.length?'has-count':''} onClick={()=>navigate('/orders?attention=no_due')}>
          <span className="attention-issue-icon"><Clock3 size={18}/></span>
          <span><b>Estimasi Selesai Belum Diisi</b><small>Order aktif tanpa tanggal estimasi.</small></span>
          <strong>{attention.noDueRows.length}</strong>
        </button>
        {pendingDeletes>0&&<button type="button" className="has-count" onClick={()=>navigate('/delete-approvals')}>
          <span className="attention-issue-icon"><ShieldAlert size={18}/></span>
          <span><b>Permintaan Hapus Menunggu</b><small>Perlu persetujuan Owner.</small></span>
          <strong>{pendingDeletes}</strong>
        </button>}
        {pendingProofs.courier>0&&<button type="button" className="has-count" onClick={()=>navigate('/payments#cek-bukti-kurir')}>
          <span className="attention-issue-icon"><Truck size={18}/></span>
          <span><b>Bukti Kurir Perlu Dicek</b><small>Cek apakah foto kurir juga bukti pembayaran.</small></span>
          <strong>{pendingProofs.courier}</strong>
        </button>}
        {pendingProofs.online>0&&<button type="button" className="has-count" onClick={()=>navigate('/payments#konfirmasi-online')}>
          <span className="attention-issue-icon"><ImageIcon size={18}/></span>
          <span><b>Bukti Pembayaran Online</b><small>Dari halaman lacak pelanggan, menunggu konfirmasi.</small></span>
          <strong>{pendingProofs.online}</strong>
        </button>}
      </div>
      <div className="attention-modal-actions">
        <button type="button" className="secondary-button" onClick={()=>setAttentionOpen(false)}>Tutup</button>
        <button type="button" className="primary-button" onClick={()=>{setAttentionOpen(false);void load()}}>Refresh Data</button>
      </div>
    </Modal>}

    {selectedCategory&&<Modal title={`Detail Kategori ${selectedCategory} — ${selectedPeriodLabel}`} onClose={()=>setSelectedCategory(null)} className="category-detail-modal" bodyClassName="category-detail-body">
      <div className="category-detail-summary">
        <div><span>Total Nilai</span><b>{formatIDR(selectedCategorySummary.total)}</b></div>
        <div><span>Order</span><b>{selectedCategorySummary.ordersCount}</b></div>
        <div><span>Item Layanan</span><b>{selectedCategorySummary.items}</b></div>
      </div>
      <div className="table-wrap category-detail-table">
        <table>
          <thead><tr><th>Tanggal</th><th>Order</th><th>Pelanggan</th><th>Layanan</th><th>Qty</th><th>Nilai</th></tr></thead>
          <tbody>
            {categoryDetails.length===0
              ? <tr><td colSpan={6} className="table-empty">Tidak ada detail pada periode ini.</td></tr>
              : categoryDetails.map((row,index)=><tr key={`${row.orderNo}-${row.service}-${index}`}>
                  <td>{businessDateLabel(row.date)}</td>
                  <td><b>{row.orderNo}</b></td>
                  <td><b>{row.customer}</b><small>{row.phone||'-'}</small></td>
                  <td>{row.service}</td>
                  <td>{row.quantity.toLocaleString('id-ID')} {row.unit}</td>
                  <td><b>{formatIDR(row.amount)}</b></td>
                </tr>)}
          </tbody>
        </table>
      </div>
      <div className="category-detail-actions"><button type="button" className="secondary-button" onClick={()=>setSelectedCategory(null)}>Tutup</button></div>
    </Modal>}
  </div>
}
