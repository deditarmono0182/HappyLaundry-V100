import {CashAdvanceNotifications} from '../components/CashAdvanceNotifications'
import {attendanceError,attendanceEventAction,loadAttendanceState,recordEmployeeAttendance} from '../lib/attendance'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { LayoutDashboard, ShoppingBag, Users, WashingMachine, Package, Truck, WalletCards,
  CreditCard, Settings, LogOut, Menu, X, Sparkles, Calculator, BarChart3, DatabaseBackup, QrCode, CircleDollarSign, AlertTriangle, CalendarCheck2, ScanLine, Target, ShieldAlert, ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useAuth } from '../lib/auth'
import { canAccess, type PermissionKey } from '../lib/permissions'
import { PWAInstallButton } from '../components/PWAInstallButton'
import { Modal } from '../components/Modal'
import { ThemeToggle } from '../components/ThemeToggle'
import { formatIDR } from '../lib/format'
import type { OrderRow } from '../types/order'
import { supabase } from '../lib/supabase'
import { businessCutoffForSession, businessDateKey, businessParts } from '../lib/businessTime'

const items: Array<{ to: string; label: string; icon: typeof LayoutDashboard; roles?: string[]; permission?: PermissionKey }> = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard' },
  { to: '/cashier', label: 'Kasir', icon: Calculator, permission: 'cashier' },
  { to: '/orders', label: 'Order', icon: ShoppingBag, permission: 'orders' },
  { to: '/qr-scan', label: 'QR Center', icon: QrCode, permission: 'qr_center' },
  { to: '/production', label: 'Produksi', icon: WashingMachine, permission: 'production' },
  { to: '/customers', label: 'Pelanggan', icon: Users, permission: 'customers' },
  { to: '/services', label: 'Layanan & Harga', icon: Sparkles, permission: 'services' },
  { to: '/inventory', label: 'Stok Bahan', icon: Package, roles: ['owner', 'staff'] },
  { to: '/suppliers', label: 'Supplier', icon: Truck, roles: ['owner', 'staff'] },
  { to: '/payments', label: 'Pembayaran', icon: CreditCard, permission: 'payments' },
  { to: '/finance-reports', label: 'Keuangan & Laporan', icon: BarChart3, roles: ['owner'] },
  { to: '/cash', label: 'Kas Harian', icon: WalletCards, roles: ['owner', 'cashier'] },
  { to: '/daily-closing', label: 'Closing Harian', icon: CalendarCheck2, permission: 'cash' },
  { to: '/finance', label: 'Keuangan', icon: CircleDollarSign, permission: 'finance' },
  { to: '/profit-target', label: 'Laba & Target', icon: Target, roles: ['owner'] },
  { to: '/delete-approvals', label: 'Persetujuan Hapus', icon: ShieldAlert, roles: ['owner'] },
  { to: '/receivables', label: 'Piutang', icon: AlertTriangle, permission: 'receivables' },
  { to: '/reports', label: 'Laporan Owner', icon: BarChart3, permission: 'reports' },
  { to: '/profit-loss', label: 'Laba Rugi', icon: CircleDollarSign, roles: ['owner'] },
  { to: '/attendance', label: 'Absen', icon: ScanLine, roles: ['employee'] },
  { to: '/payroll', label: 'Absensi & Gaji', icon: CalendarCheck2, roles: ['owner'] },
  { to: '/my-payroll', label: 'Gaji Saya', icon: WalletCards, roles: ['employee'] },
  { to: '/backup', label: 'Backup Data', icon: DatabaseBackup, permission: 'backup' },
  { to: '/settings', label: 'Pengaturan', icon: Settings, permission: 'settings' }
]

// Pengelompokan menu samping. Hanya tata letak; hak akses tetap dari daftar items di atas.
const navGroups:Array<{key:string;label:string;routes:string[]}>=[
  {key:'order',label:'Kasir & Order',routes:['/cashier','/orders','/qr-scan','/production','/customers']},
  {key:'masuk',label:'Uang Masuk',routes:['/payments','/receivables']},
  {key:'kas',label:'Kas & Closing',routes:['/cash','/daily-closing']},
  {key:'laporan',label:'Keuangan & Laporan',routes:['/finance-reports','/finance','/profit-target','/reports','/profit-loss']},
  {key:'gaji',label:'Absensi & Gaji',routes:['/attendance','/payroll','/my-payroll']},
  {key:'master',label:'Data Master',routes:['/services','/inventory','/suppliers']},
  {key:'sistem',label:'Sistem',routes:['/delete-approvals','/backup','/settings']}
]
const NAV_OPEN_KEY='happylaundry-nav-open'
function readNavOpen():string[]{try{const v=JSON.parse(localStorage.getItem(NAV_OPEN_KEY)||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'):[]}catch{return []}}

export function AppLayout() {
  const navigate=useNavigate()
  const location=useLocation()
  const [open,setOpen]=useState(false)
  const [online,setOnline]=useState(navigator.onLine)
  const [pendingDeletes,setPendingDeletes]=useState(0)
  const [navOpen,setNavOpen]=useState<string[]>(readNavOpen)
  const [showDeleteToast,setShowDeleteToast]=useState(false)
  const [attendanceGate,setAttendanceGate]=useState<{attendance_required:boolean;attended_today:boolean;checked_out:boolean;within_work_hours:boolean;logout_at:string|null;work_start:string;work_end:string}|null>(null)
  const [attendanceNotice,setAttendanceNotice]=useState('')
  const [problemOrders,setProblemOrders]=useState<OrderRow[]>([])
  const [problemAlertOpen,setProblemAlertOpen]=useState(false)
  const [problemAlertLoading,setProblemAlertLoading]=useState(false)
  const autoGpsAttendanceRef=useRef(false)
  const autoGpsDayRef=useRef('')

  const { profile, signOut } = useAuth()
  const role = profile?.role ?? 'staff'
  const isOwner=role==='owner'
  const employeeWorkPermissionCount=useMemo(()=>{
    if(role!=='employee'||!profile?.permissions)return 0
    return Object.values(profile.permissions).filter(Boolean).length
  },[role,profile?.permissions])


  const problemSummary=useMemo(()=>{
    const now=Date.now()
    const overdue=problemOrders.filter(row=>Boolean(row.due_at)&&!['ready','completed','cancelled'].includes(row.status)&&new Date(row.due_at as string).getTime()<now)
    const unpaid=problemOrders.filter(row=>row.status!=='cancelled'&&Math.max(0,Number(row.total)-Number(row.paid_amount))>0)
    const ready=problemOrders.filter(row=>row.status==='ready')
    const stale=problemOrders.filter(row=>{
      if(!['received','washing','drying','ironing','packing'].includes(row.status))return false
      const anchor=row.progress_last_at||row.created_at
      return now-new Date(anchor).getTime()>=4*60*60*1000
    })
    return{overdue,unpaid,ready,stale}
  },[problemOrders])

  const problemReasons=(row:OrderRow)=>{
    const reasons:string[]=[]
    if(row.due_at&&!['ready','completed','cancelled'].includes(row.status)&&new Date(row.due_at).getTime()<Date.now())reasons.push('Terlambat')
    if(row.status==='ready')reasons.push('Siap diambil')
    if(row.status!=='cancelled'&&Math.max(0,Number(row.total)-Number(row.paid_amount))>0)reasons.push('Belum lunas')
    if(['received','washing','drying','ironing','packing'].includes(row.status)){
      const anchor=row.progress_last_at||row.created_at
      if(Date.now()-new Date(anchor).getTime()>=4*60*60*1000)reasons.push('Belum update >4 jam')
    }
    return reasons
  }

  const refreshPendingDeletes=useCallback(async(showToast=false)=>{
    if(!isOwner){
      setPendingDeletes(0)
      setShowDeleteToast(false)
      return
    }
    const {count,error}=await supabase
      .from('v11306_delete_requests')
      .select('id',{count:'exact',head:true})
      .eq('status','pending')
    if(error)return
    const next=count||0
    setPendingDeletes(previous=>{
      if(next>0&&(showToast||next>previous))setShowDeleteToast(true)
      return next
    })
  },[isOwner])

  useEffect(()=>{
    if(!isOwner)return
    void refreshPendingDeletes(true)

    const timer=window.setInterval(()=>{void refreshPendingDeletes(false)},30000)
    const channel=supabase
      .channel('owner-delete-approval-notification')
      .on(
        'postgres_changes',
        {event:'*',schema:'public',table:'v11306_delete_requests'},
        ()=>{void refreshPendingDeletes(false)}
      )
      .subscribe()

    const onFocus=()=>{void refreshPendingDeletes(false)}
    const onDeleteChanged=()=>{void refreshPendingDeletes(false)}
    window.addEventListener('focus',onFocus)
    window.addEventListener('happylaundry-delete-requests-changed',onDeleteChanged)

    return()=>{
      window.clearInterval(timer)
      window.removeEventListener('focus',onFocus)
      window.removeEventListener('happylaundry-delete-requests-changed',onDeleteChanged)
      void supabase.removeChannel(channel)
    }
  },[isOwner,refreshPendingDeletes])

  useEffect(()=>{
    if(!profile?.id)return
    let active=true

    const checkDailyProblemOrders=async()=>{
      const today=businessDateKey()
      const reminderKey=`happylaundry-order-problem-reminder:${profile.id}:${today}`
      if(localStorage.getItem(reminderKey)==='shown')return

      setProblemAlertLoading(true)
      const{data,error}=await supabase
        .from('v100_orders_view')
        .select('*')
        .neq('status','cancelled')
        .order('created_at',{ascending:false})
      if(!active){setProblemAlertLoading(false);return}
      if(error){setProblemAlertLoading(false);return}

      const now=Date.now()
      const rows=((data as OrderRow[])||[]).filter(row=>{
        const overdue=Boolean(row.due_at)&&!['ready','completed','cancelled'].includes(row.status)&&new Date(row.due_at as string).getTime()<now
        const unpaid=row.status!=='cancelled'&&Math.max(0,Number(row.total)-Number(row.paid_amount))>0
        const ready=row.status==='ready'
        const anchor=row.progress_last_at||row.created_at
        const stale=['received','washing','drying','ironing','packing'].includes(row.status)&&now-new Date(anchor).getTime()>=4*60*60*1000
        return overdue||unpaid||ready||stale
      })

      setProblemOrders(rows)
      setProblemAlertLoading(false)
      if(rows.length>0){
        localStorage.setItem(reminderKey,'shown')
        setProblemAlertOpen(true)
      }
    }

    const timer=window.setTimeout(()=>{void checkDailyProblemOrders()},2500)
    return()=>{active=false;window.clearTimeout(timer)}
  },[profile?.id])

  useEffect(()=>{
    const yes=()=>setOnline(true)
    const no=()=>setOnline(false)
    window.addEventListener('online',yes);window.addEventListener('offline',no)
    return()=>{window.removeEventListener('online',yes);window.removeEventListener('offline',no)}
  },[])

  useEffect(()=>{
    if(role!=='employee'){
      setAttendanceGate(null)
      setAttendanceNotice('')
      autoGpsAttendanceRef.current=false
      return
    }

    let active=true
    let timer:number|undefined

    const autoCheckIn=async()=>{
      if(autoGpsAttendanceRef.current||!active)return
      autoGpsAttendanceRef.current=true
      setAttendanceNotice('Memeriksa GPS untuk Absen Masuk otomatis...')

      try{
        const {result}=await recordEmployeeAttendance(profile?.id||'','check_in')

        if(!active)return
        if(result?.ok){
          setAttendanceGate(previous=>({
            attendance_required:previous?.attendance_required??true,
            attended_today:true,
            checked_out:attendanceEventAction(result)==='check_out',
            within_work_hours:previous?.within_work_hours??true,
            logout_at:previous?.logout_at??null,
            work_start:previous?.work_start??'',
            work_end:previous?.work_end??''
          }))
          setAttendanceNotice('')
          window.dispatchEvent(new CustomEvent('happylaundry-attendance-changed',{
            detail:{action:attendanceEventAction(result)}
          }))
          if(result.action!=='already_done'&&window.location.pathname==='/attendance')navigate('/',{replace:true})
        }
      }catch(error){
        if(!active)return
        const text=attendanceError(error)
        setAttendanceNotice(text)
        if(window.location.pathname!=='/attendance')navigate('/attendance',{replace:true})
      }
    }

    const checkAttendance=async()=>{
      let state:NonNullable<typeof attendanceGate>&{attendance_date?:string}
      try{state=await loadAttendanceState() as NonNullable<typeof attendanceGate>&{attendance_date?:string}}
      catch(error){if(active){setAttendanceNotice(attendanceError(error));if(window.location.pathname!=='/attendance')navigate('/attendance',{replace:true})}return}
      if(!active)return
      const key=`${profile?.id}:${state.attendance_date||businessDateKey()}`
      if(autoGpsDayRef.current!==key){autoGpsDayRef.current=key;autoGpsAttendanceRef.current=false}
      setAttendanceGate(state)

      if(state.attendance_required&&!state.attended_today){
        if(state.within_work_hours){
          void autoCheckIn()
        }else{
          setAttendanceNotice(`Akses kerja belum aktif. Jam kerja ${state.work_start}–${state.work_end}.`)
          if(window.location.pathname!=='/attendance')navigate('/attendance',{replace:true})
        }
      }else if(state.attendance_required&&state.checked_out){
        setAttendanceNotice('Absen Pulang sudah tercatat. Sesi kerja hari ini telah selesai.')
        if(window.location.pathname!=='/attendance')navigate('/attendance',{replace:true})
      }else{
        setAttendanceNotice('')
      }
    }

    const firstCheck=window.setTimeout(()=>{void checkAttendance()},300)
    timer=window.setInterval(()=>{void checkAttendance()},15000)

    const changed=(event?:Event)=>{
      const detail=(event as CustomEvent<{action?:'check_in'|'check_out'}>|undefined)?.detail
      if(detail?.action==='check_in'){
        autoGpsAttendanceRef.current=true
        setAttendanceGate(previous=>({
          attendance_required:previous?.attendance_required??true,
          attended_today:true,
          checked_out:false,
          within_work_hours:previous?.within_work_hours??true,
          logout_at:previous?.logout_at??null,
          work_start:previous?.work_start??'',
          work_end:previous?.work_end??''
        }))
        setAttendanceNotice('')
        if(window.location.pathname==='/attendance')navigate('/',{replace:true})
      }else if(detail?.action==='check_out'){
        setAttendanceGate(previous=>({
          attendance_required:previous?.attendance_required??true,
          attended_today:true,
          checked_out:true,
          within_work_hours:previous?.within_work_hours??true,
          logout_at:previous?.logout_at??null,
          work_start:previous?.work_start??'',
          work_end:previous?.work_end??''
        }))
      }
      window.setTimeout(()=>{void checkAttendance()},250)
    }

    const onFocus=()=>{void checkAttendance()}
    const onVisibility=()=>{if(document.visibilityState==='visible')void checkAttendance()}
    window.addEventListener('focus',onFocus)
    document.addEventListener('visibilitychange',onVisibility)
    window.addEventListener('happylaundry-attendance-changed',changed as EventListener)

    return()=>{
      active=false
      window.clearTimeout(firstCheck)
      if(timer)window.clearInterval(timer)
      window.removeEventListener('focus',onFocus)
      document.removeEventListener('visibilitychange',onVisibility)
      window.removeEventListener('happylaundry-attendance-changed',changed as EventListener)
    }
  },[role,profile?.id,navigate])

  // V113.0.50 - Auto logout karyawan setiap melewati batas pukul 21:00.
  // Marker sesi disimpan saat login sehingga jika aplikasi ditutup pada jam 21:00,
  // sesi lama tetap diputus saat aplikasi dibuka kembali setelah melewati batas.
  useEffect(()=>{
    if(role!=='employee')return

    let active=true
    let signingOut=false
    const markerKey='happylaundry-employee-session-start'

    const nextNinePmAfter=(startedAt:number)=>businessCutoffForSession(startedAt,21,0)

    const enforceNightlyLogout=async()=>{
      if(!active||signingOut)return
      const now=Date.now()
      let startedAt=Number(localStorage.getItem(markerKey)||0)

      // Lindungi login baru dari race auth/session mobile.
      // Selama 2 menit pertama setelah login, jangan pernah melakukan auto-logout.
      // Ini tidak memengaruhi tombol Keluar manual.
      if(Number.isFinite(startedAt)&&startedAt>0&&now-startedAt<120000){
        return
      }

      // Sesi lama dari versi sebelum V113.0.50 belum memiliki marker.
      // Jika pertama kali terdeteksi sudah lewat pukul 21:00, putuskan langsung.
      if(!Number.isFinite(startedAt)||startedAt<=0){
        const current=businessParts(now)
        if(current.hour>=21){
          signingOut=true
          await signOut()
          if(active)navigate('/login',{replace:true})
          return
        }
        startedAt=now
        localStorage.setItem(markerKey,String(startedAt))
      }

      if(now>=nextNinePmAfter(startedAt)){
        signingOut=true
        await signOut()
        if(active)navigate('/login',{replace:true})
      }
    }

    void enforceNightlyLogout()
    const timer=window.setInterval(()=>{void enforceNightlyLogout()},30000)
    const onFocus=()=>{void enforceNightlyLogout()}
    const onVisibility=()=>{if(document.visibilityState==='visible')void enforceNightlyLogout()}
    window.addEventListener('focus',onFocus)
    document.addEventListener('visibilitychange',onVisibility)

    return()=>{
      active=false
      window.clearInterval(timer)
      window.removeEventListener('focus',onFocus)
      document.removeEventListener('visibilitychange',onVisibility)
    }
  },[role,navigate,signOut])

  useEffect(()=>{
    const prepare=(root:ParentNode=document)=>{
      root.querySelectorAll<HTMLInputElement>('input[type="number"]').forEach(input=>{
        input.inputMode='decimal'
        input.setAttribute('enterkeyhint','done')
        input.classList.add('flex-number-input')
      })
    }

    const handleFocus=(event:FocusEvent)=>{
      const input=event.target as HTMLInputElement|null
      if(!input||input.type!=='number')return
      window.setTimeout(()=>{
        try{input.select()}catch{}
      },0)
    }

    prepare()
    const observer=new MutationObserver(records=>{
      for(const record of records){
        for(const node of Array.from(record.addedNodes)){
          if(node instanceof HTMLElement)prepare(node)
        }
      }
    })
    observer.observe(document.body,{childList:true,subtree:true})
    document.addEventListener('focusin',handleFocus)

    return()=>{
      observer.disconnect()
      document.removeEventListener('focusin',handleFocus)
    }
  },[])
  const visibleItems=items.filter(item => {
    const ownerFinanceRoutes=new Set(['/cash','/daily-closing','/finance','/profit-target','/receivables','/reports','/profit-loss'])
    if(isOwner&&ownerFinanceRoutes.has(item.to))return false
    const allowed=item.permission ? canAccess(profile,item.permission) : (item.roles?.includes(role)??false)
    if(!allowed)return false
    if(role==='employee'&&attendanceGate?.attendance_required&&(!attendanceGate.attended_today||attendanceGate.checked_out))return item.to==='/attendance'
    return true
  })
  // Navigasi bawah di HP: maksimal 4 tujuan utama yang boleh diakses peran ini + tombol Menu.
  // Disembunyikan di Kasir karena halaman itu punya bilah total/bayar sendiri di bagian bawah.
  const bottomItems=['/','/cashier','/orders','/production','/customers']
    .map(to=>visibleItems.find(item=>item.to===to))
    .filter((item):item is typeof items[number]=>Boolean(item))
    .slice(0,4)
  const showBottomNav=bottomItems.length>0&&location.pathname!=='/cashier'
  return (
    <div className={`app-shell ${showBottomNav?'has-bottom-nav':''}`}>
      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <img src="/logo-happylaundry.jpg" alt="HappyLaundry" />
          <div><strong>HappyLaundry</strong><span>Enterprise V113.0.175</span></div>
          <button className="icon-button drawer-close-button" onClick={() => setOpen(false)} aria-label="Tutup menu"><X size={20} /></button>
        </div>
        <nav>
          {(()=>{
            const renderLink=({ to, label, icon: Icon }:typeof items[number])=>(
              <NavLink key={to} to={to} onClick={() => setOpen(false)}>
                <Icon size={19}/>
                <span>{label}</span>
                {to==='/delete-approvals'&&pendingDeletes>0&&
                  <b className="delete-approval-nav-badge" aria-label={`${pendingDeletes} permintaan hapus menunggu`}>
                    {pendingDeletes>99?'99+':pendingDeletes}
                  </b>}
              </NavLink>
            )
            const grouped=new Set(navGroups.flatMap(g=>g.routes))
            const path=location.pathname
            const nodes:ReactElement[]=visibleItems.filter(i=>!grouped.has(i.to)).map(renderLink)
            navGroups.forEach(g=>{
              const list=visibleItems.filter(i=>g.routes.includes(i.to))
              if(list.length===0)return
              if(list.length===1){nodes.push(renderLink(list[0]));return}
              const hasActive=list.some(i=>i.to==='/'?path==='/':path===i.to||path.startsWith(i.to+'/'))
              const expanded=hasActive||navOpen.includes(g.key)
              const badge=g.key==='sistem'&&pendingDeletes>0
              nodes.push(<div className="nav-group" key={'group:'+g.key}>
                <button type="button" className={`nav-group-head ${expanded?'open':''}`} aria-expanded={expanded} onClick={()=>{
                  const next=navOpen.includes(g.key)?navOpen.filter(k=>k!==g.key):[...navOpen,g.key]
                  setNavOpen(next);try{localStorage.setItem(NAV_OPEN_KEY,JSON.stringify(next))}catch{}
                }}>
                  <span>{g.label}</span>
                  {badge&&!expanded&&<b className="delete-approval-nav-badge" aria-label={`${pendingDeletes} permintaan hapus menunggu`}>{pendingDeletes>99?'99+':pendingDeletes}</b>}
                  <ChevronDown size={16}/>
                </button>
                {expanded&&<div className="nav-group-items">{list.map(renderLink)}</div>}
              </div>)
            })
            return nodes
          })()}
        </nav>
        <div className="sidebar-footer">
          <div className="account"><b>{profile?.full_name || 'Pengguna'}</b><span>{role.toUpperCase()}</span></div>
          <button className="signout-button" onClick={() => signOut()}><LogOut size={18} />Keluar</button>
        </div>
      </aside>
      {open && <button className="overlay" onClick={() => setOpen(false)} aria-label="Tutup menu" />}

      {showBottomNav&&<nav className="mobile-bottom-nav" aria-label="Navigasi utama">
        {bottomItems.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to==='/'}>
            <Icon size={22}/>
            <span>{to==='/'?'Beranda':label}</span>
          </NavLink>
        ))}
        <button type="button" onClick={() => setOpen(true)} aria-label="Buka menu lengkap">
          <Menu size={22}/>
          <span>Menu</span>
        </button>
      </nav>}

      {isOwner&&showDeleteToast&&pendingDeletes>0&&
        <div className="delete-approval-toast" role="status">
          <div className="delete-approval-toast-icon"><ShieldAlert size={20}/></div>
          <div>
            <b>{pendingDeletes} permintaan hapus menunggu</b>
            <span>Ada Order/Pengeluaran yang perlu persetujuan Owner.</span>
          </div>
          <button type="button" className="delete-toast-open" onClick={()=>{
            setShowDeleteToast(false)
            navigate('/delete-approvals')
          }}>Lihat</button>
          <button type="button" className="delete-toast-close" aria-label="Tutup notifikasi" onClick={()=>setShowDeleteToast(false)}><X size={15}/></button>
        </div>}

      {problemAlertOpen&&
        <Modal title="⚠ Peringatan Order Hari Ini" onClose={()=>setProblemAlertOpen(false)}>
          <div className="daily-order-alert">
            <div className="daily-order-alert-summary">
              <div className={problemSummary.overdue.length?'danger':''}><span>Terlambat</span><b>{problemSummary.overdue.length}</b></div>
              <div className={problemSummary.unpaid.length?'warning':''}><span>Belum Lunas / DP</span><b>{problemSummary.unpaid.length}</b></div>
              <div className={problemSummary.ready.length?'info':''}><span>Siap Diambil</span><b>{problemSummary.ready.length}</b></div>
              <div className={problemSummary.stale.length?'danger':''}><span>Belum Update &gt;4 Jam</span><b>{problemSummary.stale.length}</b></div>
            </div>
            <p className="daily-order-alert-note">Peringatan ini muncul otomatis satu kali setiap hari ketika akun masuk ke aplikasi, baik Owner maupun Karyawan.</p>
            {problemAlertLoading?<div className="daily-order-alert-empty">Memeriksa order...</div>:
              <div className="daily-order-alert-list">
                {problemOrders.slice(0,12).map(row=>{
                  const outstanding=Math.max(0,Number(row.total)-Number(row.paid_amount))
                  const reasons=problemReasons(row)
                  return <article key={row.id}>
                    <div>
                      <b>{row.order_no}</b>
                      <span>{row.customer_name}</span>
                      <small>{reasons.join(' • ')}</small>
                    </div>
                    <div>
                      {outstanding>0&&<b>{formatIDR(outstanding)}</b>}
                      <small>{row.due_at?`Estimasi ${new Date(row.due_at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'})}`:'Tanpa estimasi'}</small>
                    </div>
                  </article>
                })}
                {problemOrders.length>12&&<div className="daily-order-alert-more">+ {problemOrders.length-12} order lainnya perlu dicek.</div>}
              </div>}
            <div className="daily-order-alert-actions">
              <button type="button" className="secondary-button" onClick={()=>setProblemAlertOpen(false)}>Nanti</button>
              <button type="button" className="primary-button" onClick={()=>{setProblemAlertOpen(false);navigate(problemSummary.stale.length?'/production':'/orders')}}>{problemSummary.stale.length?'Buka Produksi':'Buka Daftar Order'}</button>
            </div>
          </div>
        </Modal>}

      <main className="main-content">
        <header className="topbar">
          <button className="icon-button drawer-menu-button" onClick={() => setOpen(true)} aria-label="Buka menu"><Menu size={22} /></button>
          <div className="topbar-branding">
            <h1>HappyLaundry</h1>
            <span>Sistem Operasional Laundry</span>
          </div>
          <div className="topbar-actions"><ThemeToggle/><CashAdvanceNotifications/><PWAInstallButton/><div className={`status-chip ${online?'':'offline'}`}>● {online?'Online':'Offline'}</div></div>
        </header>
        <div className="page-container">
          {role==='employee'&&attendanceNotice&&<div className="attendance-access-notice">{attendanceNotice}</div>}
          {role==='employee'&&attendanceGate?.attended_today&&!attendanceGate.checked_out&&employeeWorkPermissionCount===0&&
            <div className="warning-box inline-message">
              Absensi sudah aktif, tetapi akun ini belum memiliki hak akses menu kerja. Owner perlu membuka Pengaturan Karyawan dan mengaktifkan Kasir / Order / Produksi atau menu lain untuk akun ini.
            </div>}
          <Outlet />
        </div>
      </main>
    </div>
  )
}
