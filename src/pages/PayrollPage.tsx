import {useAuth} from '../lib/auth'
import {PayrollPaymentCancellation} from '../components/PayrollPaymentCancellation'
import {payrollSettlement} from '../lib/payrollSettlement'
import {loadCommissionLedger} from '../lib/commissionLedger'
import {PayrollDeductionCorrectionModal,type DeductionCorrectionTarget} from '../components/PayrollDeductionCorrectionModal'
import {ManagerShareSettings} from '../components/ManagerShareSettings'
import {loadManagerReport,type ManagerReport} from '../lib/managerShare'
import {buildPayrollExport} from '../lib/payrollExport'
import {CashAdvanceWarning} from '../components/CashAdvanceWarning'
import {cashAdvanceBlocked,useCashAdvanceLimit} from '../lib/cashAdvanceLimit'
import { Fragment, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarCheck2, CheckCircle2, ChevronDown, ChevronUp, FileSpreadsheet, FileText, Gift,
  HandCoins, MoreHorizontal, Pencil, Plus, ReceiptText, Save, Search, Settings2, Trash2, UsersRound, WalletCards
} from 'lucide-react'
import { Modal } from '../components/Modal'
import {AttendanceHistoryModal} from '../components/AttendanceHistoryModal'
import { PageHeader } from '../components/PageHeader'
import { StatCard } from '../components/StatCard'
import { downloadXls, printPdf } from '../lib/exportData'
import { formatRupiah } from '../lib/format'
import { supabase } from '../lib/supabase'
import { readDashboardPages } from '../lib/dashboardPages'
import { BUSINESS_TIME_ZONE, businessDateKey, businessMonthKey } from '../lib/businessTime'

type AttendanceStatus='present'|'permission'|'sick'|'absent'

interface Employee{
  id:string
  full_name:string
  login_id:string
  phone:string|null
  is_active:boolean
}

interface Attendance{
  id:string
  employee_id:string
  attendance_date:string
  status:AttendanceStatus
  note:string|null
  attendance_source?:string|null
  check_in_at?:string|null
  override_reason?:string|null
  overridden_at?:string|null
}

interface PayrollSetting{
  employee_id:string
  attendance_rate:number
  monthly_allowance:number
}

interface PayrollShare{
  id?:string
  employee_id:string
  category:string
  share_percent:number
}

interface PayrollAdjustment{
  employee_id:string
  payroll_month:string
  bonus:number
}

interface PayrollPayment{
  id:string
  employee_id:string
  payroll_month:string
  amount:number
  payment_method:string
  note:string|null
  paid_at:string
  created_by:string|null
}

interface CashAdvance{
  id:string
  employee_id:string
  amount:number
  remaining_amount:number
  note:string|null
  issued_at:string
  cancelled_at?:string|null
  cancel_reason?:string|null
}

interface CashAdvanceDeduction{
  id:string
  cash_advance_id:string
  employee_id:string
  payroll_month:string
  amount:number
  created_at:string
}

interface EmployeeCommissionSetting{
  employee_id:string
  production_percent:number
  courier_percent:number
}

interface CommissionLedgerRow{
  order_id:string
  order_no:string
  employee_id:string
  commission_type:'production'|'courier'
  base_amount:number
  percent:number
  amount:number
  earned_at:string
}

interface Payment{
  order_id:string
  amount:number
  created_at:string
}

interface PayrollOrder{
  id:string
  subtotal:number
  total:number
  status:string
  created_at:string
}

interface OrderItem{
  order_id:string
  service_id:string|null
  subtotal:number
}

interface Service{
  id:string
  category:string
}

const statusLabels:Record<AttendanceStatus,string>={
  present:'Hadir',
  permission:'Izin',
  sick:'Sakit',
  absent:'Alpha'
}

const today=()=>businessDateKey()
const currentMonth=()=>businessMonthKey()
const monthRange=(month:string)=>{
  const [y,m]=month.split('-').map(Number)
  const start=`${month}-01`
  const endDate=new Date(y,m,0)
  const end=`${y}-${String(m).padStart(2,'0')}-${String(endDate.getDate()).padStart(2,'0')}`
  return{start,end}
}

export function PayrollPage(){
  const {profile}=useAuth()
  const isOwner=profile?.role==='owner'
  const[deductionCorrection,setDeductionCorrection]=useState<DeductionCorrectionTarget|null>(null)
  const[cashAdvanceOverride,setCashAdvanceOverride]=useState('')
  const[managerReport,setManagerReport]=useState<ManagerReport|null>(null)
  const[managerError,setManagerError]=useState('')
  const[employees,setEmployees]=useState<Employee[]>([])
  const[attendance,setAttendance]=useState<Attendance[]>([])
  const[settings,setSettings]=useState<PayrollSetting[]>([])
  const[shares,setShares]=useState<PayrollShare[]>([])
  const[adjustments,setAdjustments]=useState<PayrollAdjustment[]>([])
  const[payrollPayments,setPayrollPayments]=useState<PayrollPayment[]>([])
  const[cashAdvances,setCashAdvances]=useState<CashAdvance[]>([])
  const[cashAdvanceDeductions,setCashAdvanceDeductions]=useState<CashAdvanceDeduction[]>([])
  const[employeeCommissionSettings,setEmployeeCommissionSettings]=useState<EmployeeCommissionSetting[]>([])
  const[commissionLedger,setCommissionLedger]=useState<CommissionLedgerRow[]>([])
  const[payments,setPayments]=useState<Payment[]>([])
  const[orders,setOrders]=useState<PayrollOrder[]>([])
  const[orderItems,setOrderItems]=useState<OrderItem[]>([])
  const[services,setServices]=useState<Service[]>([])
  const[tab,setTab]=useState<'attendance'|'payroll'>('attendance')
  const[attendanceDate,setAttendanceDate]=useState(today())
  const[month,setMonth]=useState(currentMonth())
  const[query,setQuery]=useState('')
  const[message,setMessage]=useState('')
  const[success,setSuccess]=useState('')
  const[loading,setLoading]=useState(true)
  const[busy,setBusy]=useState(false)
  const[settingsEmployee,setSettingsEmployee]=useState<Employee|null>(null)
  const[detailEmployee,setDetailEmployee]=useState<Employee|null>(null)
  const[expandedPayroll,setExpandedPayroll]=useState<Record<string,boolean>>({})
  const[actionEmployee,setActionEmployee]=useState<Employee|null>(null)
  const[selectedCashAdvanceId,setSelectedCashAdvanceId]=useState<string|null>(null)
  const payrollOpenedRef=useRef<string|null>(null)
  const togglePayrollRow=(id:string)=>{
    const opening=!expandedPayroll[id]
    payrollOpenedRef.current=opening?id:null
    setExpandedPayroll({...expandedPayroll,[id]:opening})
  }
  useEffect(()=>{
    const id=payrollOpenedRef.current
    if(!id)return
    payrollOpenedRef.current=null
    window.setTimeout(()=>document.getElementById(`payroll-detail-${id}`)?.scrollIntoView({block:'nearest',behavior:'smooth'}),60)
  },[expandedPayroll])
  const[attendanceHistoryEmployee,setAttendanceHistoryEmployee]=useState<Employee|null>(null)
  const[paymentEmployee,setPaymentEmployee]=useState<Employee|null>(null)
  const[cashAdvanceEmployee,setCashAdvanceEmployee]=useState<Employee|null>(null)
  const[cashAdvanceForm,setCashAdvanceForm]=useState({amount:'0',note:''})
  const[cancelCashAdvance,setCancelCashAdvance]=useState<CashAdvance|null>(null)
  const[cancelCashAdvanceReason,setCancelCashAdvanceReason]=useState('')
  const[correctCashAdvance,setCorrectCashAdvance]=useState<CashAdvance|null>(null)
  const[correctCashAdvanceForm,setCorrectCashAdvanceForm]=useState({amount:'0',note:'',reason:''})
  const[paymentForm,setPaymentForm]=useState({amount:'0',payment_method:'Transfer',note:''})
  const[settingForm,setSettingForm]=useState({
    attendance_rate:'0',
    monthly_allowance:'0',
    production_percent:'0',
    courier_percent:'0'
  })
  const[shareDraft,setShareDraft]=useState<Array<{category:string;share_percent:string}>>([])
  const[bonusDraft,setBonusDraft]=useState<Record<string,string>>({})
  const[overrideTarget,setOverrideTarget]=useState<{employee:Employee;status:AttendanceStatus;date:string;dates?:string[]}|null>(null)
  const[overrideReason,setOverrideReason]=useState('')
  const attendanceOverridePending=useRef(false)
  const loanSavePending=useRef(false)
  const salaryPaymentPending=useRef(false)
  const loadSequence=useRef(0)

  const cashAdvanceLimit=useCashAdvanceLimit(cashAdvanceEmployee?.id||'',!!cashAdvanceEmployee)

  const correctionLimit=useCashAdvanceLimit(correctCashAdvance?.employee_id||'',!!correctCashAdvance)

  const load=useCallback(async()=>{
    const sequence=++loadSequence.current
    setLoading(true);setMessage('');setManagerReport(null);setManagerError('')
    try{
    const range=monthRange(month)
    const managerTask=loadManagerReport(month).then(report=>({report,error:''})).catch(e=>({report:null,error:e instanceof Error?e.message:String(e)}))
    const [e,a,s,shr,adj,payrollPay,ca,cd,ecs,ledger,p,o,oi,sv,managerResult]=await Promise.all([
      supabase.from('v109_users').select('id,full_name,login_id,phone,is_active').eq('is_active',true).order('full_name'),
      supabase.from('v111_attendance').select('*').gte('attendance_date',range.start).lte('attendance_date',range.end),
      supabase.from('v111_employee_payroll_settings').select('*'),
      supabase.from('v111_employee_revenue_shares').select('*'),
      supabase.from('v111_payroll_adjustments').select('*').eq('payroll_month',range.start),
      supabase.from('v113_payroll_payments').select('*').eq('payroll_month',range.start).order('paid_at',{ascending:false}),
      supabase.from('v113072_employee_cash_advances').select('id,employee_id,amount,remaining_amount,note,issued_at,cancelled_at,cancel_reason').order('issued_at',{ascending:false}),
      supabase.from('v113072_cash_advance_deductions').select('id,cash_advance_id,employee_id,payroll_month,amount,created_at').eq('payroll_month',range.start),
      supabase.from('v113_employee_commission_settings').select('*'),
      loadCommissionLedger(range.start,range.end),
      supabase.from('v100_payments').select('order_id,amount,created_at').gte('created_at',`${range.start}T00:00:00`).lte('created_at',`${range.end}T23:59:59.999`),
      supabase.from('v100_orders_view').select('id,subtotal,total,status,created_at').gte('created_at',`${range.start}T00:00:00`).lte('created_at',`${range.end}T23:59:59.999`),
      // Dibaca per halaman: item nota sudah lebih dari 1.000 baris.
      readDashboardPages(()=>supabase.from('v100_order_items').select('order_id,service_id,subtotal').order('id',{ascending:true})),
      supabase.from('v100_services').select('id,category'),
      managerTask
    ])
    if(sequence!==loadSequence.current)return
    setManagerReport(managerResult.report);setManagerError(managerResult.error)
    const error=e.error||a.error||s.error||shr.error||adj.error||payrollPay.error||ca.error||cd.error||ecs.error||ledger.error||p.error||o.error||oi.error||sv.error
    if(error){setMessage(error.message);setManagerError('Data gaji belum lengkap. Muat ulang sebelum membayar atau mengekspor.')}
    else{
      setEmployees((e.data as Employee[])||[])
      setAttendance((a.data as Attendance[])||[])
      setSettings((s.data as PayrollSetting[])||[])
      setShares((shr.data as PayrollShare[])||[])
      setAdjustments((adj.data as PayrollAdjustment[])||[])
      setPayrollPayments((payrollPay.data as PayrollPayment[])||[])
      setCashAdvances((ca.data as CashAdvance[])||[])
      setCashAdvanceDeductions((cd.data as CashAdvanceDeduction[])||[])
      setEmployeeCommissionSettings((ecs.data as EmployeeCommissionSetting[])||[])
      setCommissionLedger((ledger.data as CommissionLedgerRow[])||[])
      setPayments((p.data as Payment[])||[])
      setOrders((o.data as PayrollOrder[])||[])
      setOrderItems((oi.data as OrderItem[])||[])
      setServices((sv.data as Service[])||[])
      const drafts:Record<string,string>={}
      for(const row of (adj.data as PayrollAdjustment[])||[])drafts[row.employee_id]=String(Number(row.bonus||0))
      setBonusDraft(drafts)
    }
    }catch(e){if(sequence===loadSequence.current){setMessage(e instanceof Error?e.message:String(e));setManagerError('Data gaji belum lengkap. Muat ulang sebelum membayar atau mengekspor.')}}
    finally{if(sequence===loadSequence.current)setLoading(false)}
  },[month])

  useEffect(()=>{void load()},[load])

  // V113.0.52 - Owner dashboard mengikuti pergantian hari operasional WIB,
  // bukan zona waktu perangkat Owner. Jika halaman tetap terbuka melewati 00:00 WIB,
  // tanggal absensi otomatis pindah ke hari baru.
  useEffect(()=>{
    let lastDate=businessDateKey()
    const syncBusinessDate=()=>{
      const nextDate=businessDateKey()
      if(nextDate===lastDate)return
      lastDate=nextDate
      setAttendanceDate(nextDate)
      setMonth(businessMonthKey())
    }
    const timer=window.setInterval(syncBusinessDate,30000)
    const onFocus=()=>syncBusinessDate()
    window.addEventListener('focus',onFocus)
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',onFocus)}
  },[])

  const attendanceMap=useMemo(()=>{
    const map=new Map<string,Attendance>()
    attendance.forEach(a=>map.set(`${a.employee_id}|${a.attendance_date}`,a))
    return map
  },[attendance])

  const settingMap=useMemo(()=>new Map(settings.map(s=>[s.employee_id,s])),[settings])
  const employeeCommissionSettingMap=useMemo(()=>new Map(employeeCommissionSettings.map(s=>[s.employee_id,s])),[employeeCommissionSettings])

  const sharesByEmployee=useMemo(()=>{
    const map=new Map<string,PayrollShare[]>()
    for(const share of shares){
      const list=map.get(share.employee_id)||[]
      list.push(share)
      map.set(share.employee_id,list)
    }
    return map
  },[shares])
  const adjustmentMap=useMemo(()=>new Map(adjustments.map(a=>[a.employee_id,a])),[adjustments])

  const monthlyRevenue=payments.reduce((sum,p)=>sum+Number(p.amount||0),0)

  const categoryRevenue=useMemo(()=>{
    const serviceCategory=new Map(services.map(service=>[
      service.id,(service.category||'Kiloan').trim()||'Kiloan'
    ]))

    const itemsByOrder=new Map<string,OrderItem[]>()
    for(const item of orderItems){
      const list=itemsByOrder.get(item.order_id)||[]
      list.push(item)
      itemsByOrder.set(item.order_id,list)
    }

    const grouped:Record<string,number>={}

    // V113.0.76: dasar bagi hasil = nilai order/barang masuk bulan tersebut,
    // sama dengan dashboard dan rincian Keuangan.
    for(const order of orders){
      if(order.status==='cancelled')continue
      const orderTotal=Math.max(0,Number(order.total||0))
      if(orderTotal<=0)continue
      const items=itemsByOrder.get(order.id)||[]
      const itemTotal=items.reduce((sum,item)=>sum+Math.max(0,Number(item.subtotal||0)),0)

      if(items.length===0||itemTotal<=0){
        grouped['Kiloan']=(grouped['Kiloan']||0)+orderTotal
        continue
      }

      for(const item of items){
        const subtotal=Math.max(0,Number(item.subtotal||0))
        if(subtotal<=0)continue
        const category=item.service_id
          ? serviceCategory.get(item.service_id)||'Kiloan'
          : 'Kiloan'
        grouped[category]=(grouped[category]||0)+(orderTotal*(subtotal/itemTotal))
      }
    }

    return grouped
  },[orders,orderItems,services])

  const serviceCategories=useMemo(()=>Array.from(new Set([
    ...services.map(s=>(s.category||'Kiloan').trim()||'Kiloan'),
    ...Object.keys(categoryRevenue),
    'Kiloan','Satuan','Express','Premium'
  ])).sort((a,b)=>a.localeCompare(b,'id')),[services,categoryRevenue])

  const payrollRows=useMemo(()=>employees.map(employee=>{
    const setting=settingMap.get(employee.id)
    const presentDays=attendance.filter(a=>a.employee_id===employee.id&&a.status==='present').length
    const permissionDays=attendance.filter(a=>a.employee_id===employee.id&&a.status==='permission').length
    const sickDays=attendance.filter(a=>a.employee_id===employee.id&&a.status==='sick').length
    const absentDays=attendance.filter(a=>a.employee_id===employee.id&&a.status==='absent').length
    const attendanceRate=Number(setting?.attendance_rate||0)
    const attendancePay=presentDays*attendanceRate
    const allowance=Number(setting?.monthly_allowance||0)

    const employeeShares=sharesByEmployee.get(employee.id)||[]
    const shareDetails=employeeShares.map(share=>{
      const baseRevenue=Number(categoryRevenue[share.category]||0)
      const percent=Number(share.share_percent||0)
      const amount=baseRevenue*(percent/100)
      return{
        category:share.category,
        percent,
        baseRevenue,
        amount
      }
    })
    const revenueShare=shareDetails.reduce((sum,item)=>sum+item.amount,0)

    const employeeLedger=commissionLedger.filter(item=>item.employee_id===employee.id)
    const productionCommission=employeeLedger
      .filter(item=>item.commission_type==='production')
      .reduce((sum,item)=>sum+Number(item.amount||0),0)
    const courierCommission=employeeLedger
      .filter(item=>item.commission_type==='courier')
      .reduce((sum,item)=>sum+Number(item.amount||0),0)
    const orderCommission=productionCommission+courierCommission

    const bonus=Number(bonusDraft[employee.id]??adjustmentMap.get(employee.id)?.bonus??0)
    const manager=managerReport?.rows.find(r=>r.employee_id===employee.id)
    const managerShare=Number(manager?.amount||0)
    const managerPercent=Number(manager?.percent||0)
    const managerBase=Number(managerReport?.profit_base||0)
    const grossTotal=attendancePay+allowance+bonus+revenueShare+orderCommission+managerShare
    const cashAdvanceApplied=cashAdvanceDeductions
      .filter(item=>item.employee_id===employee.id)
      .reduce((sum,item)=>sum+Number(item.amount||0),0)
    const cashAdvanceOutstanding=cashAdvances
      .filter(item=>item.employee_id===employee.id&&!item.cancelled_at)
      .reduce((sum,item)=>sum+Number(item.remaining_amount||0),0)
    const paymentHistory=payrollPayments.filter(item=>item.employee_id===employee.id)
    const paidAmount=paymentHistory.reduce((sum,item)=>sum+Number(item.amount||0),0)
    const {net:total,remaining:outstanding}=payrollSettlement(grossTotal,cashAdvanceApplied,paidAmount)
    const payrollBalance=total-cashAdvanceOutstanding
    const paymentStatus=grossTotal>0&&total<=0&&cashAdvanceApplied>0?'cashbon':total<=0&&paidAmount<=0?'nil':paidAmount<=0?'unpaid':outstanding>0?'partial':'paid'

    return{
      employee,presentDays,permissionDays,sickDays,absentDays,
      attendanceRate,attendancePay,allowance,
      shareDetails,revenueShare,productionCommission,courierCommission,orderCommission,
      commissionOrderCount:new Set(employeeLedger.map(item=>item.order_id)).size,
      courierOrderCount:new Set(employeeLedger.filter(item=>item.commission_type==='courier').map(item=>item.order_id)).size,
      commissionDetails:[...employeeLedger].sort((a,b)=>new Date(b.earned_at).getTime()-new Date(a.earned_at).getTime()),
      bonus,managerShare,managerPercent,managerBase,grossTotal,cashAdvanceApplied,cashAdvanceOutstanding,total,payrollBalance,paymentHistory,paidAmount,outstanding,paymentStatus
    }
  }),[employees,settingMap,sharesByEmployee,attendance,categoryRevenue,commissionLedger,bonusDraft,adjustmentMap,payrollPayments,cashAdvances,cashAdvanceDeductions,managerReport])

  const filteredEmployees=useMemo(()=>{
    const key=query.toLowerCase().trim()
    if(!key)return employees
    return employees.filter(e=>`${e.full_name} ${e.login_id} ${e.phone||''}`.toLowerCase().includes(key))
  },[employees,query])

  const filteredPayroll=useMemo(()=>{
    const ids=new Set(filteredEmployees.map(e=>e.id))
    return payrollRows.filter(r=>ids.has(r.employee.id))
  },[payrollRows,filteredEmployees])

  const setAttendanceStatus=(employee:Employee,status:AttendanceStatus,date=attendanceDate)=>{
    const existing=attendanceMap.get(`${employee.id}|${date}`)
    setOverrideTarget({employee,status,date})
    setOverrideReason(
      status==='present' && !existing
        ? 'Kendala koneksi / GPS / QR'
        : existing?.override_reason||''
    )
    setMessage('')
    setSuccess('')
  }

  const saveAttendanceOverride=async(event:FormEvent)=>{
    event.preventDefault()
    if(!overrideTarget||attendanceOverridePending.current)return

    const reason=overrideReason.trim()
    if(!reason){
      setMessage('Alasan perubahan absensi wajib diisi.')
      return
    }

    attendanceOverridePending.current=true
    setBusy(true)
    setMessage('')
    setSuccess('')

    try{
    const targetDates=overrideTarget.dates&&overrideTarget.dates.length?overrideTarget.dates:[overrideTarget.date]
    let savedCount=0,lastMessage=''
    for(let index=0;index<targetDates.length;index++){
      const date=targetDates[index]
      const{data,error}=await supabase.rpc('v111_owner_override_attendance',{
        p_employee_id:overrideTarget.employee.id,
        p_attendance_date:date,
        p_status:overrideTarget.status,
        p_reason:reason
      })
      if(error){
        const remaining=targetDates.slice(index)
        setMessage(savedCount>0?`${savedCount} tanggal berhasil disimpan. Gagal pada ${date}: ${error.message}. Tanggal yang tersisa masih terpilih, silakan coba lagi.`:error.message)
        if(savedCount>0){setOverrideTarget((current:{employee:Employee;status:AttendanceStatus;date:string;dates?:string[]}|null)=>current?{...current,date:remaining[0],dates:remaining}:current);await load()}
        setBusy(false)
        return
      }
      savedCount++
      const result=(Array.isArray(data)?data[0]:data) as {message?:string}|null
      lastMessage=result?.message||''
    }
    setOverrideTarget(null)
    setOverrideReason('')
    const statusText:string=statusLabels[overrideTarget.status as AttendanceStatus]
    setSuccess(targetDates.length>1?`${overrideTarget.employee.full_name}: ${statusText} berhasil disimpan untuk ${targetDates.length} tanggal.`:(lastMessage||`${overrideTarget.employee.full_name}: ${statusText} berhasil disimpan.`))
    await load()
    }catch(error){setMessage(error instanceof Error?error.message:'Koreksi absensi gagal disimpan. Coba lagi.')}
    finally{attendanceOverridePending.current=false;setBusy(false)}
  }

  const openSettings=(employee:Employee)=>{
    const row=settingMap.get(employee.id)
    setSettingsEmployee(employee)
    const commissionRow=employeeCommissionSettingMap.get(employee.id)
    setSettingForm({
      attendance_rate:String(Number(row?.attendance_rate||0)),
      monthly_allowance:String(Number(row?.monthly_allowance||0)),
      production_percent:String(Number(commissionRow?.production_percent||0)),
      courier_percent:String(Number(commissionRow?.courier_percent||0))
    })
    const employeeShares=sharesByEmployee.get(employee.id)||[]
    setShareDraft(
      employeeShares.length
        ? employeeShares.map(item=>({
            category:item.category,
            share_percent:String(Number(item.share_percent||0))
          }))
        : [{category:'Kiloan',share_percent:'0'}]
    )
    setMessage('')
  }

  const saveSettings=async(event:FormEvent)=>{
    event.preventDefault()
    if(!settingsEmployee)return
    setBusy(true);setMessage('')
    const payload={
      employee_id:settingsEmployee.id,
      attendance_rate:Math.max(0,Number(settingForm.attendance_rate)||0),
      monthly_allowance:Math.max(0,Number(settingForm.monthly_allowance)||0),
      updated_at:new Date().toISOString()
    }

    const cleanShares=shareDraft
      .map(item=>({
        employee_id:settingsEmployee.id,
        category:item.category,
        share_percent:Math.max(0,Math.min(100,Number(item.share_percent)||0)),
        updated_at:new Date().toISOString()
      }))
      .filter((item,index,array)=>
        item.category&&
        array.findIndex(x=>x.category===item.category)===index
      )

    const settingsResult=await supabase
      .from('v111_employee_payroll_settings')
      .upsert(payload,{onConflict:'employee_id'})

    if(settingsResult.error){
      setMessage(settingsResult.error.message)
      setBusy(false)
      return
    }

    const commissionSettingsResult=await supabase
      .from('v113_employee_commission_settings')
      .upsert({
        employee_id:settingsEmployee.id,
        production_percent:Math.max(0,Math.min(100,Number(settingForm.production_percent)||0)),
        courier_percent:Math.max(0,Math.min(100,Number(settingForm.courier_percent)||0)),
        updated_at:new Date().toISOString()
      },{onConflict:'employee_id'})

    if(commissionSettingsResult.error){
      setMessage(commissionSettingsResult.error.message)
      setBusy(false)
      return
    }

    const deleteResult=await supabase
      .from('v111_employee_revenue_shares')
      .delete()
      .eq('employee_id',settingsEmployee.id)

    if(deleteResult.error){
      setMessage(deleteResult.error.message)
      setBusy(false)
      return
    }

    if(cleanShares.length){
      const insertResult=await supabase
        .from('v111_employee_revenue_shares')
        .insert(cleanShares)
      if(insertResult.error){
        setMessage(insertResult.error.message)
        setBusy(false)
        return
      }
    }

    setSettingsEmployee(null)
    setSuccess(`Komponen gaji ${settingsEmployee.full_name} berhasil disimpan.`)
    await load()
    setBusy(false)
  }

  const saveBonuses=async()=>{
    setBusy(true);setMessage('');setSuccess('')
    const range=monthRange(month)
    const payload=employees.map(employee=>({
      employee_id:employee.id,
      payroll_month:range.start,
      bonus:Math.max(0,Number(bonusDraft[employee.id]||0)),
      updated_at:new Date().toISOString()
    }))
    const{error}=await supabase
      .from('v111_payroll_adjustments')
      .upsert(payload,{onConflict:'employee_id,payroll_month'})
    if(error)setMessage(error.message)
    else{
      setSuccess('Bonus bulanan berhasil disimpan.')
      await load()
    }
    setBusy(false)
  }

  const openPayrollPayment=(employee:Employee)=>{
    if(managerError||!managerReport||loading)return
    const row=payrollRows.find(item=>item.employee.id===employee.id)
    const outstanding=Math.max(0,Number(row?.outstanding||0))
    setPaymentEmployee(employee)
    setPaymentForm({amount:String(Math.round(outstanding)),payment_method:'Transfer',note:''})
    setMessage('')
    setSuccess('')
  }

  const openCashAdvance=(employee:Employee)=>{
    setCashAdvanceOverride('')
    setCashAdvanceEmployee(employee)
    setCashAdvanceForm({amount:'0',note:''})
    setMessage('');setSuccess('')
  }

  const saveCashAdvance=async(event:FormEvent)=>{
    event.preventDefault()
    if(!cashAdvanceEmployee||loanSavePending.current)return
    const amount=Number(cashAdvanceForm.amount)
    if(!Number.isFinite(amount)||amount<=0){setMessage('Nominal kas bon harus lebih dari Rp 0.');return}
    if(cashAdvanceBlocked(cashAdvanceLimit,amount,true,cashAdvanceOverride)){setMessage('Periksa batas kasbon dan isi alasan persetujuan Owner.');return}
    loanSavePending.current=true;setBusy(true);setMessage('');setSuccess('')
    try{
      const add=await supabase.rpc('v113137_add_cash_advance',{
        p_employee_id:cashAdvanceEmployee.id,p_amount:amount,
        p_note:cashAdvanceForm.note.trim()||null,p_payroll_entry:true,p_override_reason:cashAdvanceOverride.trim()||null
      })
      if(add.error)throw add.error
      const name=cashAdvanceEmployee.full_name
      setCashAdvanceEmployee(null);setCashAdvanceForm({amount:'0',note:''})
      await load()
      setSuccess(`Kas bon ${name} sebesar ${formatRupiah(amount)} dicatat tanpa memotong gaji. Tentukan nominal melalui menu Potongan Kasbon.`)
    }catch(e){setMessage(String((e as {message?:string})?.message||e));cashAdvanceLimit.refresh()}
    finally{loanSavePending.current=false;setBusy(false)}
  }

  const openDeductionCorrection=(employee:Employee,historyOnly=false)=>{
    if(loading||managerError||!managerReport)return
    const row=payrollRows.find(r=>r.employee.id===employee.id)
    if(!row)return
    setDetailEmployee(null)
    setDeductionCorrection({employee,month,deduction:row.cashAdvanceApplied,remaining:row.cashAdvanceOutstanding,gross:row.grossTotal,paid:row.paidAmount,historyOnly})
  }

  const openCorrectCashAdvance=(item:CashAdvance)=>{
    setCorrectCashAdvance(item)
    setCorrectCashAdvanceForm({
      amount:String(Number(item.amount||0)),
      note:item.note||'',
      reason:''
    })
    setMessage('')
    setSuccess('')
  }

  const saveCorrectCashAdvance=async(event:FormEvent)=>{
    event.preventDefault()
    if(!correctCashAdvance)return

    const amount=Math.max(0,Number(correctCashAdvanceForm.amount)||0)
    const deducted=Math.max(0,Number(correctCashAdvance.amount||0)-Number(correctCashAdvance.remaining_amount||0))
    const reason=correctCashAdvanceForm.reason.trim()

    if(amount<=0){setMessage('Nominal kas bon harus lebih dari Rp 0.');return}
    if(amount+0.01<deducted){
      setMessage(`Nominal tidak boleh lebih kecil dari kas bon yang sudah dipotong (${formatRupiah(deducted)}).`)
      return
    }
    if(reason.length<5){
      setMessage('Alasan koreksi minimal 5 karakter.')
      return
    }

    if(cashAdvanceBlocked(correctionLimit,Math.max(0,Number(correctCashAdvanceForm.amount)-Number(correctCashAdvance.amount)),true,correctCashAdvanceForm.reason)){setMessage('Periksa batas kasbon dan isi alasan persetujuan Owner.');return}
    setBusy(true);setMessage('');setSuccess('')
    const result=await supabase.rpc('v113137_correct_cash_advance',{
      p_cash_advance_id:correctCashAdvance.id,
      p_new_amount:amount,
      p_new_note:correctCashAdvanceForm.note.trim()||null,
      p_reason:reason
    })
    if(result.error){
      setMessage(result.error.message)
      setBusy(false)
      return
    }

    setCorrectCashAdvance(null)
    setCorrectCashAdvanceForm({amount:'0',note:'',reason:''})
    setSuccess('Koreksi kas bon berhasil disimpan. Sisa kas bon dan audit koreksi sudah diperbarui.')
    await load()
    setBusy(false)
  }

  const confirmCancelCashAdvance=async(event:FormEvent)=>{
    event.preventDefault()
    if(!cancelCashAdvance)return
    const reason=cancelCashAdvanceReason.trim()
    if(!reason){setMessage('Alasan pembatalan kas bon wajib diisi.');return}
    setBusy(true);setMessage('');setSuccess('')
    const result=await supabase.rpc('v113074_cancel_cash_advance',{
      p_cash_advance_id:cancelCashAdvance.id,
      p_reason:reason
    })
    if(result.error){setMessage(result.error.message);setBusy(false);return}
    setCancelCashAdvance(null);setCancelCashAdvanceReason('')
    setSuccess('Kas bon berhasil dibatalkan. Potongan gaji yang belum dibayar sudah dikembalikan otomatis.')
    await load()
    setBusy(false)
  }

  const savePayrollPayment=async(event:FormEvent)=>{
    event.preventDefault()
    if(managerError||!managerReport||loading||salaryPaymentPending.current)return
    if(!paymentEmployee)return
    const row=payrollRows.find(item=>item.employee.id===paymentEmployee.id)
    const outstanding=Math.max(0,Number(row?.outstanding||0))
    const amount=Number(paymentForm.amount)
    if(!Number.isSafeInteger(amount)){setMessage('Nominal pembayaran harus berupa rupiah bulat.');return}
    if(amount<=0){setMessage('Nominal pembayaran harus lebih dari Rp 0.');return}
    if(amount>outstanding){setMessage(`Nominal melebihi sisa gaji ${formatRupiah(outstanding)}.`);return}
    salaryPaymentPending.current=true
    setBusy(true);setMessage('');setSuccess('')
    try{
    const range=monthRange(month)
    const{error}=await supabase.from('v113_payroll_payments').insert({
      employee_id:paymentEmployee.id,
      payroll_month:range.start,
      amount,
      payment_method:paymentForm.payment_method,
      note:paymentForm.note.trim()||null,
      paid_at:new Date().toISOString()
    })
    if(error){setMessage(error.message);return}
    const employeeName=paymentEmployee.full_name
    setPaymentEmployee(null)
    setPaymentForm({amount:'0',payment_method:'Transfer',note:''})
    setSuccess(`Pembayaran gaji ${employeeName} sebesar ${formatRupiah(amount)} berhasil dicatat.`)
    await load()
    }catch(error){setMessage(error instanceof Error?error.message:'Pembayaran belum dapat dikonfirmasi. Muat ulang riwayat sebelum mencoba lagi.')}
    finally{salaryPaymentPending.current=false;setBusy(false)}
  }

  const attendanceExport=()=>({
    title:'Daftar Hadir Karyawan',
    filename:`absensi-${month}`,
    subtitle:`Periode ${month}`,
    headers:['Karyawan','ID Akun','Hadir','Izin','Sakit','Alpha'],
    rows:filteredPayroll.map(r=>[
      r.employee.full_name,r.employee.login_id,
      r.presentDays,r.permissionDays,r.sickDays,r.absentDays
    ]),
    summary:[
      ['Total Karyawan',filteredPayroll.length],
      ['Total Kehadiran',filteredPayroll.reduce((s,r)=>s+r.presentDays,0)]
    ] as Array<[string,string|number]>
  })

  const payrollExport=()=>buildPayrollExport(filteredPayroll,month,monthlyRevenue)

  const commissionDetailExport=(employee:Employee)=>{
    const row=payrollRows.find(item=>item.employee.id===employee.id)
    const details=row?.commissionDetails||[]
    return{
      title:`Detail Gaji & Komisi — ${employee.full_name}`,
      filename:`detail-gaji-komisi-${employee.login_id||employee.full_name}-${month}`,
      subtitle:`Periode ${month} • ID Akun ${employee.login_id||'-'}`,
      headers:['No. Order','Peran','Nilai Order','Persentase','Komisi','Tanggal Hak'],
      rows:details.map(item=>[
        item.order_no,
        item.commission_type==='production'?'Produksi':'Kurir',
        Math.round(Number(item.base_amount||0)),
        `${Number(item.percent||0).toFixed(2)}%`,
        Math.round(Number(item.amount||0)),
        new Date(item.earned_at).toLocaleString('id-ID')
      ]),
      summary:[
        ['Uang Kehadiran',Math.round(row?.attendancePay||0)],
        ['Tunjangan',Math.round(row?.allowance||0)],
        ['Bonus',Math.round(row?.bonus||0)],
        ['Bagi Hasil Kategori',Math.round(row?.revenueShare||0)],
        ['Bagi Hasil Pengelola',Math.round(row?.managerShare||0)],
        ['Persentase Pengelola',`${row?.managerPercent||0}%`],
        ['Dasar Laba Sebelum Pengelola',Math.round(row?.managerBase||0)],
        ['Komisi Produksi',Math.round(row?.productionCommission||0)],
        ['Komisi Kurir',Math.round(row?.courierCommission||0)],
        ['Total Komisi Order',Math.round(row?.orderCommission||0)],
        ['Gaji Kotor',Math.round(row?.grossTotal||0)],
        ['Potongan Kas Bon Periode Ini',Math.round(row?.cashAdvanceApplied||0)],
        ['Sisa Kas Bon',Math.round(row?.cashAdvanceOutstanding||0)],
        ['Gaji Bersih (Potongan Tercatat)',Math.round(row?.total||0)],
        ['Saldo Setelah Sisa Kas Bon (Simulasi)',Math.round(row?.payrollBalance||0)],
        ['Sudah Dibayar',Math.round(row?.paidAmount||0)],
        ['Sisa Gaji',Math.round(row?.outstanding||0)],
        ['Status Pembayaran',row?.paymentStatus==='cashbon'?'Terpotong Kas Bon':row?.paymentStatus==='nil'?'Nihil':row?.paymentStatus==='paid'?'Lunas':row?.paymentStatus==='partial'?'Sebagian':'Belum Dibayar'],
        ...((row?.paymentHistory||[]).map((payment,index)=>[
          `Pembayaran ${index+1}`,
          `${new Date(payment.paid_at).toLocaleString('id-ID')} • ${payment.payment_method} • ${formatRupiah(Number(payment.amount||0))}${payment.note?` • ${payment.note}`:''}`
        ] as [string,string|number]))
      ] as Array<[string,string|number]>
    }
  }

  const activeCourierEntries=commissionLedger.filter(r=>r.commission_type==='courier'&&employees.some(e=>e.id===r.employee_id))
  const courierUniqueOrderCount=new Set(activeCourierEntries.map(r=>r.order_id)).size

  const totalPayroll=payrollRows.reduce((sum,r)=>sum+r.total,0)
  const totalCashAdvanceApplied=payrollRows.reduce((sum,r)=>sum+r.cashAdvanceApplied,0)
  const totalCashAdvanceOutstanding=payrollRows.reduce((sum,r)=>sum+r.cashAdvanceOutstanding,0)
  const totalPresent=payrollRows.reduce((sum,r)=>sum+r.presentDays,0)
  const totalOrderCommission=payrollRows.reduce((sum,r)=>sum+r.orderCommission,0)
  const totalPaidPayroll=payrollRows.reduce((sum,r)=>sum+r.paidAmount,0)
  const totalOutstandingPayroll=payrollRows.reduce((sum,r)=>sum+r.outstanding,0)

  return <>
    <PageHeader
      eyebrow="HR & PAYROLL"
      title="Absensi & Penggajian"
      description="Kelola kehadiran dan hitung gaji dari uang hadir, tunjangan, bonus, bagi hasil kategori, serta komisi per order."
      action={<div className="payroll-page-actions">
        <button className="secondary-button" disabled={loading||(tab==='payroll'&&!!managerError)} onClick={()=>downloadXls(tab==='attendance'?attendanceExport():payrollExport())}><FileSpreadsheet size={16}/>XLS</button>
        <button className="secondary-button" disabled={loading||(tab==='payroll'&&!!managerError)} onClick={()=>printPdf(tab==='attendance'?attendanceExport():payrollExport())}><FileText size={16}/>PDF</button>
      </div>}
    />

    <section className="panel payroll-toolbar">
      <div className="payroll-tabs">
        <button className={tab==='attendance'?'active':''} onClick={()=>setTab('attendance')}><CalendarCheck2 size={17}/>Daftar Hadir</button>
        <button className={tab==='payroll'?'active':''} onClick={()=>setTab('payroll')}><WalletCards size={17}/>Daftar Gaji</button>
      </div>
      <label>Bulan<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
      {tab==='attendance'&&<label>Tanggal<input type="date" value={attendanceDate} onChange={e=>setAttendanceDate(e.target.value)}/></label>}
      <label className="search-box payroll-search"><Search size={17}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari karyawan atau ID Akun"/></label>
    </section>

    {message&&<div className="error-box inline-message">{message}</div>}
    {success&&<div className="success-box inline-message"><CheckCircle2 size={17}/>{success}</div>}

    {tab==='attendance'?<>
      <section className="panel attendance-auto-info">
        <CalendarCheck2 size={20}/>
        <div>
          <b>Absensi QR + GPS Aktif</b>
          <span>Login saja tidak dihitung Hadir. Karyawan harus scan QR toko dan lolos verifikasi radius GPS. Owner tetap dapat override manual jika ada kendala.</span>
        </div>
      </section>

      <section className="stats-grid payroll-stats">
        <StatCard icon={UsersRound} label="Karyawan Aktif" value={String(employees.length)} caption="Karyawan yang dapat diabsen"/>
        <StatCard icon={CalendarCheck2} label="Total Hadir Bulan Ini" value={String(totalPresent)} caption="Akumulasi hari hadir"/>
        <StatCard icon={HandCoins} label="Penerimaan Bulan Ini" value={formatRupiah(monthlyRevenue)} caption="Pembayaran masuk bulan ini"/>
      </section>

      <section className="panel data-panel">
        <div className="attendance-date-title">
          <div><b>Absensi {new Intl.DateTimeFormat('id-ID',{timeZone:BUSINESS_TIME_ZONE,weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(`${attendanceDate}T12:00:00+07:00`))}</b><small>Klik status untuk mencatat atau mengubah kehadiran.</small></div>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Karyawan</th><th>ID Akun</th><th>Status Hari Ini</th><th>Pilih Kehadiran</th></tr></thead>
            <tbody>
              {loading&&<tr><td colSpan={4} className="table-empty">Memuat absensi...</td></tr>}
              {!loading&&filteredEmployees.length===0&&<tr><td colSpan={4} className="table-empty">Tidak ada karyawan.</td></tr>}
              {filteredEmployees.map(employee=>{
                const current=attendanceMap.get(`${employee.id}|${attendanceDate}`)?.status
                return <tr key={employee.id}>
                  <td><b>{employee.full_name}</b>{employee.phone&&<small>{employee.phone}</small>}</td>
                  <td><b>{employee.login_id}</b></td>
                  <td>
                    <span className={`attendance-badge attendance-${current||'none'}`}>{current?statusLabels[current]:'Belum Absen'}</span>
                    {attendanceMap.get(`${employee.id}|${attendanceDate}`)?.attendance_source==='login'&&
                      <small className="attendance-auto-note">
                        Auto Login
                        {attendanceMap.get(`${employee.id}|${attendanceDate}`)?.check_in_at
                          ? ` • ${new Intl.DateTimeFormat('id-ID',{timeZone:BUSINESS_TIME_ZONE,hour:'2-digit',minute:'2-digit'}).format(new Date(attendanceMap.get(`${employee.id}|${attendanceDate}`)!.check_in_at!))}`
                          : ''}
                      </small>}
                    {attendanceMap.get(`${employee.id}|${attendanceDate}`)?.attendance_source==='owner_override'&&
                      <small className="attendance-owner-note" title={attendanceMap.get(`${employee.id}|${attendanceDate}`)?.override_reason||''}>
                        Manual Owner
                        {attendanceMap.get(`${employee.id}|${attendanceDate}`)?.override_reason
                          ? ` • ${attendanceMap.get(`${employee.id}|${attendanceDate}`)!.override_reason}`
                          : ''}
                      </small>}
                    {attendanceMap.get(`${employee.id}|${attendanceDate}`)?.attendance_source==='qr_gps'&&
                      <small className="attendance-qr-gps-note">
                        QR + GPS
                        {attendanceMap.get(`${employee.id}|${attendanceDate}`)?.check_in_at
                          ? ` • ${new Intl.DateTimeFormat('id-ID',{timeZone:BUSINESS_TIME_ZONE,hour:'2-digit',minute:'2-digit'}).format(new Date(attendanceMap.get(`${employee.id}|${attendanceDate}`)!.check_in_at!))}`
                          : ''}
                      </small>}
                  </td>
                  <td><div className="attendance-actions">
                    {(['present','permission','sick','absent'] as AttendanceStatus[]).map(status=>
                      <button
                        type="button"
                        key={status}
                        className={`${current===status?'active ':''}attendance-${status}`}
                        disabled={busy}
                        onClick={()=>setAttendanceStatus(employee,status)}
                      >{statusLabels[status]}</button>
                    )}
                    <button type="button" className="secondary-button" disabled={busy} onClick={()=>setAttendanceHistoryEmployee(employee)}>Riwayat Hadir</button>
                  </div></td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>:<>
      {managerError&&<div className="error-box">{managerError} Daftar dan pembayaran gaji ditahan sampai data pengelola berhasil dimuat. <button className="secondary-button" onClick={()=>void load()}>Muat Ulang</button></div>}
      {managerError&&managerReport&&<ManagerShareSettings key={month} month={month} employees={employees} report={managerReport} onSaved={load}/>}
      {!managerError&&<>
      <section className="stats-grid payroll-stats">
        <StatCard icon={HandCoins} label="Penerimaan Bulan Ini" value={formatRupiah(monthlyRevenue)} caption="Pembayaran masuk bulan ini"/>
        <StatCard icon={WalletCards} label="Gaji Bersih" value={formatRupiah(totalPayroll)} caption={`${employees.length} karyawan aktif`}/>
        <StatCard icon={HandCoins} label="Kas Bon Dipotong" value={formatRupiah(totalCashAdvanceApplied)} caption={`Sisa kas bon ${formatRupiah(totalCashAdvanceOutstanding)}`}/>
        <StatCard icon={Gift} label="Komisi Order" value={formatRupiah(totalOrderCommission)} caption="Produksi + kurir (hak)"/>
        <StatCard icon={CheckCircle2} label="Gaji Dibayar" value={formatRupiah(totalPaidPayroll)} caption={`Sisa ${formatRupiah(totalOutstandingPayroll)}`}/>
      </section>

      <section className="panel payroll-formula">
        <HandCoins size={21}/>
        <div><b>Rumus Gaji</b><span>Gaji bersih = gaji kotor − potongan kasbon yang sudah tercatat pada periode ini. Saldo setelah kasbon = gaji bersih − sisa utang kasbon (simulasi). Sisa utang tidak otomatis menjadi potongan baru.</span></div>
      </section>

      <section className="panel data-panel payroll-list-panel">
        <div className="payroll-table-head payroll-list-fixed-head">
          <div><b>Daftar Gaji — {new Date(`${month}-01T00:00:00`).toLocaleDateString('id-ID',{month:'long',year:'numeric'})}</b><small>{month<'2026-11'?'Komisi periode sebelum November 2026 dipertahankan sesuai rincian tersimpan saat perubahan aturan. Pelunasan kemudian tidak menghitung komisi lama kembali.':'Mulai November 2026, komisi produksi dan kurir masuk pada bulan order lunas. DP belum dihitung. Komisi yang sudah tercatat sebelum November tidak dihitung ulang. Order batal tidak dihitung pada aturan baru.'}</small></div>
          <button className="primary-button" onClick={()=>void saveBonuses()} disabled={busy}><Save size={16}/>{busy?'Menyimpan...':'Simpan Bonus'}</button>
        </div>
        <div className="info-box">Komisi kurir periode ini: <b>{courierUniqueOrderCount} nota unik</b> • <b>{activeCourierEntries.length} hak komisi kurir aktif</b>. Satu nota tim dapat memiliki beberapa penerima. Nota tanpa pembayaran lunas atau bukti antar tetap dihitung setelah kurir ditetapkan.</div>
        <div className="table-wrap payroll-list-scroll">
          <table className="payroll-table payroll-table-compact">
            <thead><tr>
              <th>Karyawan</th><th>Hadir</th><th>Gaji Kotor</th><th>Kas Bon</th><th>Dibayar</th><th>Sisa</th><th>Status</th><th>Aksi</th>
            </tr></thead>
            <tbody>
              {filteredPayroll.map(r=>{
                const isOpen=!!expandedPayroll[r.employee.id]
                return <Fragment key={r.employee.id}>
                <tr className={`payroll-main-row ${isOpen?'is-open':''}`}>
                  <td className="pr-name"><b>{r.employee.full_name}</b><small>{r.employee.login_id}</small></td>
                  <td className="pr-hadir"><b>{r.presentDays} hari</b><small>I{r.permissionDays} · S{r.sickDays} · A{r.absentDays}</small></td>
                  <td className="pr-gross"><span className="pr-label">Gaji kotor</span><b>{formatRupiah(r.grossTotal)}</b>
                    <button type="button" className="payroll-expand-button" aria-expanded={isOpen} onClick={()=>togglePayrollRow(r.employee.id)}>{isOpen?'Sembunyikan':'Rincian'}{isOpen?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button></td>
                  <td className="pr-kas"><span className="pr-label">Kas bon</span><b>Sisa {formatRupiah(r.cashAdvanceOutstanding)}</b><small>Potongan periode ini: − {formatRupiah(r.cashAdvanceApplied)}</small><small className={r.payrollBalance<0?'payroll-negative':''}>Saldo setelah kasbon: {formatRupiah(r.payrollBalance)}</small></td>
                  <td className="pr-paid"><span className="pr-label">Dibayar</span><b>{formatRupiah(r.paidAmount)}</b></td>
                  <td className="pr-sisa"><span className="pr-label">Sisa dibayar</span><b className={r.outstanding>0?'payroll-outstanding':'payroll-paid'}>{formatRupiah(r.outstanding)}</b></td>
                  <td className="pr-status"><span className={`payroll-payment-status ${r.paymentStatus}`}>{r.paymentStatus==='cashbon'?'Terpotong Kas Bon':r.paymentStatus==='nil'?'Nihil':r.paymentStatus==='paid'?'Lunas':r.paymentStatus==='partial'?'Sebagian':'Belum Dibayar'}</span></td>
                  <td className="pr-actions">
                    <div className="payroll-row-actions payroll-row-actions-compact">
                      <button type="button" className="payroll-expand-toggle" aria-expanded={isOpen} onClick={()=>togglePayrollRow(r.employee.id)}>{isOpen?'Sembunyikan':'Rincian'}{isOpen?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button>
                      {r.outstanding>0
                        ? <button className="finance-row-action payroll-pay-button" onClick={()=>openPayrollPayment(r.employee)}><HandCoins size={15}/>Bayar</button>
                        : <button className="finance-row-action" onClick={()=>setDetailEmployee(r.employee)}><ReceiptText size={15}/>Detail</button>}
                      <button type="button" className="finance-row-action payroll-more-button" aria-label={`Aksi lain untuk ${r.employee.full_name}`} title="Aksi lain" onClick={()=>setActionEmployee(r.employee)}><MoreHorizontal size={18}/></button>
                    </div>
                  </td>
                </tr>
                {isOpen&&<tr className="payroll-detail-row" id={`payroll-detail-${r.employee.id}`}>
                  <td colSpan={8}>
                    <div className="payroll-detail-grid">
                      <div><span>Tarif / hari</span><b>{formatRupiah(r.attendanceRate)}</b></div>
                      <div><span>Uang hadir</span><b>{formatRupiah(r.attendancePay)}</b></div>
                      <div><span>Tunjangan</span><b>{formatRupiah(r.allowance)}</b></div>
                      <div><span>Bonus</span><input className="payroll-bonus-input" type="number" min="0" value={bonusDraft[r.employee.id]??String(r.bonus)} onChange={e=>setBonusDraft({...bonusDraft,[r.employee.id]:e.target.value})}/></div>
                      <div>
                        <span>Bagi hasil kategori</span><b>{formatRupiah(r.revenueShare)}</b>
                        {r.shareDetails.length
                          ? <div className="payroll-share-lines">
                              {r.shareDetails.map(item=><small key={item.category}>
                                {item.category}: {item.percent.toFixed(2)}% × {formatRupiah(item.baseRevenue)} = {formatRupiah(item.amount)}
                              </small>)}
                            </div>
                          : <small>Belum ada kategori bagi hasil</small>}
                      </div>
                      <div>
                        <span>Komisi order</span><b>{formatRupiah(r.orderCommission)}</b>
                        <div className="payroll-share-lines">
                          <small>Produksi: {formatRupiah(r.productionCommission)}</small>
                          <small>Kurir: {formatRupiah(r.courierCommission)}</small>
                          <small>{r.courierOrderCount} nota kurir • {r.commissionOrderCount} nota komisi total</small>
                        </div>
                      </div>
                      <div><span>Bagi hasil pengelola</span><b>{formatRupiah(r.managerShare)}</b><small>{r.managerPercent}% × {formatRupiah(Math.max(0,r.managerBase))}</small></div>
                    </div>
                  </td>
                </tr>}
                </Fragment>
              })}
              {filteredPayroll.length===0&&<tr><td colSpan={8} className="table-empty">Belum ada karyawan aktif.</td></tr>}
            </tbody>
          </table>
        </div>
        {actionEmployee&&<Modal title={`Aksi — ${actionEmployee.full_name}`} onClose={()=>setActionEmployee(null)}>
          <div className="payroll-action-menu">
            <button type="button" className="finance-row-action" onClick={()=>{const e=actionEmployee;setActionEmployee(null);setDetailEmployee(e)}}><ReceiptText size={16}/>Detail</button>
            <button type="button" className="finance-row-action cash-advance-button" onClick={()=>{const e=actionEmployee;setActionEmployee(null);openCashAdvance(e)}}><HandCoins size={16}/>Kas Bon</button>
            <button type="button" className="finance-row-action" onClick={()=>{const e=actionEmployee;setActionEmployee(null);openDeductionCorrection(e,true)}}><ReceiptText size={16}/>Potongan Kasbon</button>
            <button type="button" className="finance-row-action" onClick={()=>{const e=actionEmployee;setActionEmployee(null);openSettings(e)}}><Settings2 size={16}/>Atur</button>
          </div>
        </Modal>}
      </section>
      {managerReport&&<ManagerShareSettings key={month} month={month} employees={employees} report={managerReport} onSaved={load}/>}
      </>}
    </>}

    {deductionCorrection&&<PayrollDeductionCorrectionModal target={deductionCorrection}
      onClose={()=>setDeductionCorrection(null)}
      onSaved={async()=>{
        const name=deductionCorrection.employee.full_name
        setDeductionCorrection(null)
        await load()
        setSuccess(`Transaksi kasbon ${name} tersimpan. Sisa utang dan sisa gaji diperbarui.`)
      }}
    />}

    {attendanceHistoryEmployee&&!overrideTarget&&<AttendanceHistoryModal
      employee={attendanceHistoryEmployee} initialMonth={month}
      onClose={()=>setAttendanceHistoryEmployee(null)}
      onCorrect={(dates:string[],status:AttendanceStatus)=>{
        const sorted=[...dates].sort()
        setMonth(sorted[0].slice(0,7));setAttendanceDate(sorted[0])
        setAttendanceStatus(attendanceHistoryEmployee,status,sorted[0])
        setOverrideTarget((current:{employee:Employee;status:AttendanceStatus;date:string;dates?:string[]}|null)=>current?{...current,dates:sorted}:current)
      }}
    />}

    {detailEmployee&&!managerError&&!loading&&(()=>{
      const row=payrollRows.find(item=>item.employee.id===detailEmployee.id)
      const details=row?.commissionDetails||[]
      const cashHistory=cashAdvances.filter(item=>item.employee_id===detailEmployee.id)
      const selectedKas=cashHistory.find((item:typeof cashHistory[number])=>item.id===selectedCashAdvanceId&&!item.cancelled_at)
      return <Modal title={`Detail Gaji & Komisi — ${detailEmployee.full_name}`} onClose={()=>setDetailEmployee(null)}>
        <div className="payroll-detail-summary">
          <div><span>Uang Kehadiran ({row?.presentDays||0} hari)</span><b>{formatRupiah(row?.attendancePay||0)}</b></div>
          <div><span>Tunjangan</span><b>{formatRupiah(row?.allowance||0)}</b></div>
          <div><span>Bonus</span><b>{formatRupiah(row?.bonus||0)}</b>
            {Number(row?.bonus||0)!==Number(adjustmentMap.get(detailEmployee.id)?.bonus||0)&&<small role="status">Belum disimpan. Tutup detail, lalu klik Simpan Bonus di Daftar Gaji.</small>}
          </div>
          <div><span>Bagi Hasil Kategori</span><b>{formatRupiah(row?.revenueShare||0)}</b></div>
          <div><span>Total Komisi Order</span><b>{formatRupiah(row?.orderCommission||0)}</b></div>
          <div><span>Produksi</span><b>{formatRupiah(row?.productionCommission||0)}</b></div>
          <div><span>Kurir</span><b>{formatRupiah(row?.courierCommission||0)}</b></div>
          <div><span>Bagi Hasil Pengelola</span><b>{formatRupiah(row?.managerShare||0)}</b><small>{row?.managerPercent||0}% × dasar laba {formatRupiah(Math.max(0,row?.managerBase||0))}</small></div>
          <div><span>Gaji Kotor</span><b>{formatRupiah(row?.grossTotal||0)}</b></div>
          <div><span>Potongan Kas Bon</span><b>− {formatRupiah(row?.cashAdvanceApplied||0)}</b></div>
          <div><span>Sisa Kas Bon</span><b>{formatRupiah(row?.cashAdvanceOutstanding||0)}</b></div>
          <div><span>Gaji Bersih (Potongan Tercatat)</span><b>{formatRupiah(row?.total||0)}</b></div>
          <div><span>Sudah Dibayar</span><b>{formatRupiah(row?.paidAmount||0)}</b></div>
          <div><span>Sisa Gaji</span><b>{formatRupiah(row?.outstanding||0)}</b></div>
        </div>
        <div className="payroll-detail-head payroll-payment-history-head">
          <b>Riwayat Kas Bon</b>
          <small>Kas bon yang belum habis dipotong akan tersimpan sebagai saldo untuk periode berikutnya.</small>
        </div>
        <div className="table-wrap payroll-payment-history-wrap">
          <table className="payroll-commission-detail pl-list pl-list-kasbon">
            <thead><tr><th>Tanggal</th><th>Nominal</th><th>Sisa</th><th>Status</th><th>Keterangan</th></tr></thead>
            <tbody>
              {cashHistory.map(item=><tr key={item.id} className={`${item.cancelled_at?'cash-advance-cancelled':'pl-selectable'} ${selectedCashAdvanceId===item.id&&!item.cancelled_at?'is-selected':''}`} tabIndex={item.cancelled_at?undefined:0} aria-selected={item.cancelled_at?undefined:selectedCashAdvanceId===item.id} onClick={()=>{if(!item.cancelled_at)setSelectedCashAdvanceId(item.id)}} onKeyDown={(e:{key:string;preventDefault:()=>void})=>{if(!item.cancelled_at&&(e.key==='Enter'||e.key===' ')){e.preventDefault();setSelectedCashAdvanceId(item.id)}}}>
                <td data-label="Tanggal">{!item.cancelled_at&&<span className="pl-radio" aria-hidden="true"/>}{new Date(item.issued_at).toLocaleString('id-ID')}</td>
                <td data-label="Nominal"><b>{formatRupiah(Number(item.amount||0))}</b></td>
                <td data-label="Sisa">{item.cancelled_at?'-':formatRupiah(Number(item.remaining_amount||0))}</td>
                <td data-label="Status"><span className={`cash-advance-status ${item.cancelled_at?'cancelled':'active'}`}>{item.cancelled_at?'Dibatalkan':'Aktif'}</span></td>
                <td data-label="Keterangan" className="pl-note-cell">{item.cancelled_at?`Batal: ${item.cancel_reason||'-'}`:(item.note||'-')}</td>
              </tr>)}
              {cashHistory.length===0&&<tr><td colSpan={5} className="table-empty">Belum ada kas bon.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="cash-advance-hint">Klik salah satu kasbon di atas, lalu pakai tombol Koreksi atau Batalkan di bagian bawah.</p>
        <div className="payroll-detail-head payroll-payment-history-head">
          <b>Riwayat Pembayaran Gaji</b>
          <small>Catatan pembayaran tersimpan per periode untuk mencegah pembayaran dobel.</small>
        </div>
        <div className="table-wrap payroll-payment-history-wrap">
          <table className="payroll-commission-detail pl-list pl-list-bayar">
            <thead><tr><th>Tanggal</th><th>Metode</th><th>Nominal</th><th>Catatan</th></tr></thead>
            <tbody>
              {(row?.paymentHistory||[]).map(payment=><tr key={payment.id}>
                <td data-label="Tanggal">{new Date(payment.paid_at).toLocaleString('id-ID')}</td>
                <td data-label="Metode">{payment.payment_method}</td>
                <td data-label="Nominal"><b>{formatRupiah(Number(payment.amount||0))}</b></td>
                <td data-label="Catatan" className="pl-note-cell">{payment.note||'-'}</td>
              </tr>)}
              {(row?.paymentHistory||[]).length===0&&<tr><td colSpan={4} className="table-empty">Belum ada pembayaran gaji pada periode ini.</td></tr>}
            </tbody>
          </table>
        </div>
        <PayrollPaymentCancellation employee={detailEmployee} month={month} payments={row?.paymentHistory||[]} isOwner={isOwner} onChanged={load}/>
        <div className="payroll-detail-head">
          <b>Sumber Komisi dari Order</b>
          <small>Gunakan rincian ini untuk pengecekan jika ada komplain pekerjaan atau komisi karyawan.</small>
        </div>
        <div className="table-wrap payroll-commission-detail-wrap">
          <table className="payroll-commission-detail pl-list pl-list-komisi">
            <thead><tr><th>Order</th><th>Peran</th><th>Nilai Order</th><th>%</th><th>Komisi</th><th>Tanggal Hak</th></tr></thead>
            <tbody>
              {details.map((item,index)=><tr key={`${item.order_id}-${item.commission_type}-${index}`}>
                <td><b>{item.order_no}</b></td>
                <td data-label="Peran">{item.commission_type==='production'?'Produksi':'Kurir'}</td>
                <td data-label="Nilai order">{formatRupiah(Number(item.base_amount||0))}</td>
                <td data-label="Persen">{Number(item.percent||0).toFixed(2)}%</td>
                <td><b>{formatRupiah(Number(item.amount||0))}</b></td>
                <td data-label="Tanggal hak">{new Date(item.earned_at).toLocaleString('id-ID')}</td>
              </tr>)}
              {details.length===0&&<tr><td colSpan={6} className="table-empty">Belum ada komisi order pada periode ini.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="modal-actions">
          <div className="modal-actions-selection">{selectedKas?<>Kasbon dipilih: <b>{new Date(selectedKas.issued_at).toLocaleString('id-ID')}</b> • {formatRupiah(Number(selectedKas.amount||0))}</>:'Belum ada kasbon dipilih'}</div>
          <button type="button" className="secondary-button" disabled={!selectedKas} onClick={()=>selectedKas&&openCorrectCashAdvance(selectedKas)}><Pencil size={16}/>Koreksi Kasbon</button>
          <button type="button" className="secondary-button danger-soft" disabled={!selectedKas} onClick={()=>{if(selectedKas){setCancelCashAdvance(selectedKas);setCancelCashAdvanceReason('')}}}><Trash2 size={16}/>Batalkan Kasbon</button>
          <button className="secondary-button" onClick={()=>openDeductionCorrection(detailEmployee,true)}><ReceiptText size={16}/>Potongan Kasbon</button>
          {(row?.outstanding||0)>0&&<button className="primary-button" onClick={()=>{setDetailEmployee(null);openPayrollPayment(detailEmployee)}}><HandCoins size={16}/>Catat Pembayaran</button>}
          <button className="secondary-button" onClick={()=>downloadXls(commissionDetailExport(detailEmployee))}><FileSpreadsheet size={16}/>Export XLS</button>
          <button className="secondary-button" onClick={()=>printPdf(commissionDetailExport(detailEmployee))}><FileText size={16}/>Cetak / PDF</button>
          <button className="secondary-button" onClick={()=>setDetailEmployee(null)}>Tutup</button>
        </div>
      </Modal>
    })()}

    {correctCashAdvance&&(()=>{
      const alreadyDeducted=Math.max(0,Number(correctCashAdvance.amount||0)-Number(correctCashAdvance.remaining_amount||0))
      const newAmount=Math.max(0,Number(correctCashAdvanceForm.amount)||0)
      const newRemaining=Math.max(0,newAmount-alreadyDeducted)
      return <Modal title="Koreksi Kas Bon — Owner" onClose={()=>!busy&&setCorrectCashAdvance(null)}>
        <form className="modal-form" onSubmit={saveCorrectCashAdvance}>
          <div className="payroll-payment-card">
            <div><span>Nominal Sebelumnya</span><b>{formatRupiah(Number(correctCashAdvance.amount||0))}</b></div>
            <div><span>Sudah Dilunasi (Gaji / Pembayaran)</span><b>{formatRupiah(alreadyDeducted)}</b></div>
            <div><span>Sisa Setelah Koreksi</span><b>{formatRupiah(newRemaining)}</b></div>
          </div>
          <label>Nominal Kas Bon yang Benar
            <input
              type="number"
              min={Math.max(1,Math.ceil(alreadyDeducted))}
              value={correctCashAdvanceForm.amount}
              onChange={e=>setCorrectCashAdvanceForm({...correctCashAdvanceForm,amount:e.target.value})}
              required
            />
          </label>
          <label>Keterangan
            <textarea
              rows={3}
              value={correctCashAdvanceForm.note}
              onChange={e=>setCorrectCashAdvanceForm({...correctCashAdvanceForm,note:e.target.value})}
              placeholder="Keterangan kas bon"
            />
          </label>
          <CashAdvanceWarning state={correctionLimit} amount={Math.max(0,newAmount-Number(correctCashAdvance.amount))} owner={true} reason={correctCashAdvanceForm.reason} onReason={reason=>setCorrectCashAdvanceForm({...correctCashAdvanceForm,reason})} onRefresh={correctionLimit.refresh} showReason={false}/>
          <label>Alasan Koreksi / Persetujuan Owner atas Kelebihan Kasbon
            <textarea
              rows={3}
              value={correctCashAdvanceForm.reason}
              onChange={e=>setCorrectCashAdvanceForm({...correctCashAdvanceForm,reason:e.target.value})}
              placeholder="Contoh: salah input nominal kas bon"
              required
            />
          </label>
          <div className="info-box">
            Nominal tidak boleh lebih kecil dari kasbon yang sudah dilunasi melalui potongan gaji atau pembayaran. Perubahan nominal akan tercatat di audit dan penyesuaian kas.
          </div>
          {message&&<div className="error-box">{message}</div>}
          <div className="form-actions">
            <button type="button" className="secondary-button" onClick={()=>setCorrectCashAdvance(null)} disabled={busy}>Batal</button>
            <button className="primary-button" disabled={busy||newAmount<=0||correctCashAdvanceForm.reason.trim().length<5||cashAdvanceBlocked(correctionLimit,Math.max(0,newAmount-Number(correctCashAdvance.amount)),true,correctCashAdvanceForm.reason)}>
              <Pencil size={16}/>{busy?'Menyimpan...':'Simpan Koreksi'}
            </button>
          </div>
        </form>
      </Modal>
    })()}

    {cancelCashAdvance&&<Modal title="Batalkan Kas Bon" onClose={()=>!busy&&setCancelCashAdvance(null)}>
      <form className="modal-form" onSubmit={confirmCancelCashAdvance}>
        <div className="payroll-setting-note"><Trash2 size={18}/><div><b>Kas Bon {formatRupiah(Number(cancelCashAdvance.amount||0))}</b><span>Pembatalan tidak menghapus riwayat. Jika potongan gaji belum dibayar, potongan akan dikembalikan otomatis.</span></div></div>
        <label>Alasan Pembatalan
          <textarea rows={3} value={cancelCashAdvanceReason} onChange={e=>setCancelCashAdvanceReason(e.target.value)} placeholder="Contoh: salah input nominal / kas bon dibatalkan"/>
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={()=>setCancelCashAdvance(null)} disabled={busy}>Batal</button>
          <button className="danger-button" disabled={busy||!cancelCashAdvanceReason.trim()}><Trash2 size={16}/>{busy?'Memproses...':'Batalkan Kas Bon'}</button>
        </div>
      </form>
    </Modal>}

    {cashAdvanceEmployee&&(()=>{
      const row=payrollRows.find(item=>item.employee.id===cashAdvanceEmployee.id)
      return <Modal title={`Kas Bon — ${cashAdvanceEmployee.full_name}`} onClose={()=>!busy&&setCashAdvanceEmployee(null)}>
        <form className="modal-form" onSubmit={saveCashAdvance}>
          <div className="payroll-payment-card">
            <div><span>Gaji Kotor Periode Ini</span><b>{formatRupiah(row?.grossTotal||0)}</b></div>
            <div><span>Kas Bon Sudah Dipotong</span><b>{formatRupiah(row?.cashAdvanceApplied||0)}</b></div>
            <div><span>Sisa Kas Bon Lama</span><b>{formatRupiah(row?.cashAdvanceOutstanding||0)}</b></div>
          </div>
          <label>Nominal Kas Bon
            <input type="number" min="1" value={cashAdvanceForm.amount} onChange={e=>setCashAdvanceForm({...cashAdvanceForm,amount:e.target.value})} placeholder="Contoh: 200000"/>
          </label>
          <label>Keterangan
            <textarea rows={3} value={cashAdvanceForm.note} onChange={e=>setCashAdvanceForm({...cashAdvanceForm,note:e.target.value})} placeholder="Contoh: Kas bon kebutuhan keluarga"/>
          </label>
          <CashAdvanceWarning state={cashAdvanceLimit} amount={Number(cashAdvanceForm.amount)} owner={true} reason={cashAdvanceOverride} onReason={setCashAdvanceOverride} onRefresh={cashAdvanceLimit.refresh}/>
          <div className="info-box">Simpan Kas Bon hanya mencatat pinjaman dan saldo utang, tanpa memotong gaji. Setelah tersimpan, gunakan Potongan Kasbon → Tambah Potongan untuk menentukan nominal yang disepakati.</div>
          {message&&<div className="error-box">{message}</div>}
          <div className="form-actions">
            <button type="button" className="secondary-button" onClick={()=>setCashAdvanceEmployee(null)} disabled={busy}>Batal</button>
            <button className="primary-button" disabled={busy||Number(cashAdvanceForm.amount)<=0||cashAdvanceBlocked(cashAdvanceLimit,Number(cashAdvanceForm.amount),true,cashAdvanceOverride)}><Save size={16}/>{busy?'Menyimpan...':'Simpan Kas Bon'}</button>
          </div>
        </form>
      </Modal>
    })()}

    {paymentEmployee&&!managerError&&!loading&&(()=>{
      const row=payrollRows.find(item=>item.employee.id===paymentEmployee.id)
      return <Modal title={`Pembayaran Gaji — ${paymentEmployee.full_name}`} onClose={()=>!busy&&setPaymentEmployee(null)}>
        <form className="modal-form" onSubmit={savePayrollPayment}>
          <div className="payroll-payment-card">
            <div><span>Gaji Bersih (Potongan Tercatat)</span><b>{formatRupiah(row?.total||0)}</b></div>
            <div><span>Sudah Dibayar</span><b>{formatRupiah(row?.paidAmount||0)}</b></div>
            <div><span>Sisa</span><b>{formatRupiah(row?.outstanding||0)}</b></div>
          </div>
          <label>Nominal Pembayaran
            <input type="number" min="1" step="1" max={row?.outstanding||0} value={paymentForm.amount} onChange={e=>setPaymentForm({...paymentForm,amount:e.target.value})}/>
          </label>
          <label>Metode Pembayaran
            <select value={paymentForm.payment_method} onChange={e=>setPaymentForm({...paymentForm,payment_method:e.target.value})}>
              <option>Transfer</option><option>Tunai</option><option>QRIS</option><option>Lainnya</option>
            </select>
          </label>
          <label>Catatan
            <textarea rows={3} value={paymentForm.note} onChange={e=>setPaymentForm({...paymentForm,note:e.target.value})} placeholder="Opsional, contoh: Transfer BCA 13 Agustus"/>
          </label>
          {message&&<div className="error-box">{message}</div>}
          <div className="form-actions">
            <button type="button" className="secondary-button" onClick={()=>setPaymentEmployee(null)} disabled={busy}>Batal</button>
            <button className="primary-button" disabled={busy||Number(paymentForm.amount)<=0}><Save size={16}/>{busy?'Menyimpan...':'Catat Pembayaran'}</button>
          </div>
        </form>
      </Modal>
    })()}

    {overrideTarget&&<Modal
      title={`Ubah Absensi — ${overrideTarget.employee.full_name}`}
      onClose={()=>!busy&&setOverrideTarget(null)}
    >
      <form className="modal-form" onSubmit={saveAttendanceOverride}>
        <div className="attendance-override-card">
          <CalendarCheck2 size={22}/>
          <div>
            <b>Status: {statusLabels[overrideTarget.status]}</b>
            <span>{overrideTarget.dates&&overrideTarget.dates.length>1
              ?`${overrideTarget.dates.length} tanggal: ${overrideTarget.dates.map((d:string)=>new Intl.DateTimeFormat('id-ID',{timeZone:BUSINESS_TIME_ZONE,day:'numeric',month:'short'}).format(new Date(`${d}T12:00:00+07:00`))).join(', ')}`
              :new Intl.DateTimeFormat('id-ID',{timeZone:BUSINESS_TIME_ZONE,weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(`${overrideTarget.date}T12:00:00+07:00`))}</span>
          </div>
        </div>

        {overrideTarget.status==='present'&&<div className="attendance-override-info">
          Gunakan Hadir Manual jika karyawan memang hadir tetapi gagal absen otomatis karena koneksi, GPS, kamera, atau QR.
        </div>}

        <label>Alasan / Catatan Owner
          <textarea
            rows={3}
            value={overrideReason}
            onChange={e=>setOverrideReason(e.target.value)}
            placeholder="Contoh: Karyawan hadir, internet toko mati saat jam masuk."
            autoFocus
          />
        </label>

        {message&&<div className="error-box">{message}</div>}

        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setOverrideTarget(null)} disabled={busy}>Batal</button>
          <button className="primary-button" disabled={busy||!overrideReason.trim()}>
            <Save size={16}/>{busy?'Menyimpan...':'Simpan Absensi Manual'}
          </button>
        </div>
      </form>
    </Modal>}

    {settingsEmployee&&<Modal title={`Komponen Gaji — ${settingsEmployee.full_name}`} onClose={()=>setSettingsEmployee(null)}>
      <form className="modal-form" onSubmit={saveSettings}>
        <div className="payroll-setting-note">
          <HandCoins size={20}/>
          <div><b>Pengaturan gaji tetap</b><span>Bonus diisi per bulan langsung dari tabel gaji.</span></div>
        </div>
        <label>Uang Kehadiran per Hari
          <input type="number" min="0" value={settingForm.attendance_rate} onChange={e=>setSettingForm({...settingForm,attendance_rate:e.target.value})}/>
        </label>
        <label>Tunjangan Bulanan
          <input type="number" min="0" value={settingForm.monthly_allowance} onChange={e=>setSettingForm({...settingForm,monthly_allowance:e.target.value})}/>
        </label>
        <div className="multi-share-section">
          <div className="multi-share-heading">
            <div>
              <b>Komisi per Order</b>
              <small>Persentase ini otomatis di-snapshot ke nota/order saat karyawan atau kurir dipilih di Kasir.</small>
            </div>
          </div>
          <div className="form-grid-two">
            <label>Komisi Produksi (%)
              <input type="number" min="0" max="100" step="0.01" value={settingForm.production_percent} onChange={e=>setSettingForm({...settingForm,production_percent:e.target.value})}/>
            </label>
            <label>Komisi Kurir (%)
              <input type="number" min="0" max="100" step="0.01" value={settingForm.courier_percent} onChange={e=>setSettingForm({...settingForm,courier_percent:e.target.value})}/>
            </label>
          </div>
        </div>
        <div className="multi-share-section">
          <div className="multi-share-heading">
            <div>
              <b>Bagi Hasil per Kategori Layanan</b>
              <small>Satu karyawan bisa memiliki lebih dari satu kategori dengan persentase berbeda.</small>
            </div>
            <button
              type="button"
              className="secondary-button"
              onClick={()=>setShareDraft([...shareDraft,{category:serviceCategories.find(category=>!shareDraft.some(item=>item.category===category))||'Kiloan',share_percent:'0'}])}
              disabled={shareDraft.length>=serviceCategories.length}
            >
              <Plus size={15}/>Tambah Kategori
            </button>
          </div>

          <div className="multi-share-list">
            {shareDraft.map((item,index)=>{
              const baseRevenue=Number(categoryRevenue[item.category]||0)
              const percent=Math.max(0,Number(item.share_percent)||0)
              const amount=baseRevenue*(percent/100)
              return <div className="multi-share-row" key={`${item.category}-${index}`}>
                <label>Kategori
                  <select
                    value={item.category}
                    onChange={e=>{
                      const next=[...shareDraft]
                      next[index]={...next[index],category:e.target.value}
                      setShareDraft(next)
                    }}
                  >
                    {serviceCategories.map(category=><option
                      key={category}
                      value={category}
                      disabled={shareDraft.some((x,i)=>i!==index&&x.category===category)}
                    >{category}</option>)}
                  </select>
                </label>

                <label>Persentase (%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={item.share_percent}
                    onChange={e=>{
                      const next=[...shareDraft]
                      next[index]={...next[index],share_percent:e.target.value}
                      setShareDraft(next)
                    }}
                  />
                </label>

                <div className="multi-share-result">
                  <span>Omzet kategori</span>
                  <b>{formatRupiah(baseRevenue)}</b>
                  <span>Bagi hasil</span>
                  <b>{formatRupiah(amount)}</b>
                </div>

                <button
                  type="button"
                  className="icon-button multi-share-remove"
                  title="Hapus kategori"
                  onClick={()=>setShareDraft(shareDraft.filter((_,i)=>i!==index))}
                >
                  <Trash2 size={16}/>
                </button>
              </div>
            })}
          </div>

          <div className="multi-share-total">
            <span>Total perkiraan bagi hasil</span>
            <b>{formatRupiah(shareDraft.reduce((sum,item)=>{
              const base=Number(categoryRevenue[item.category]||0)
              const percent=Math.max(0,Number(item.share_percent)||0)
              return sum+(base*(percent/100))
            },0))}</b>
          </div>
        </div>
        {message&&<div className="error-box">{message}</div>}
        <div className="form-actions">
          <button type="button" className="secondary-button" onClick={()=>setSettingsEmployee(null)}>Batal</button>
          <button className="primary-button" disabled={busy}>{busy?'Menyimpan...':'Simpan Komponen Gaji'}</button>
        </div>
      </form>
    </Modal>}
  </>
}
