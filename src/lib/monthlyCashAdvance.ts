import {businessMonthKey} from './businessTime'

type Issue={id:string;employee_id:string;issued_at:string;amount:number;cancelled_at:string|null}
type Deduction={employee_id:string;cash_advance_id:string;created_at:string;payroll_month:string;amount:number}
type Repayment={employee_id:string;created_at:string;amount:number;method:'cash'|'transfer';cancelled_at:string|null}
type Correction={cash_advance_id:string;old_amount:number;corrected_at:string;id:string}
export type MonthlyCashAdvance={issued:number;salary:number;cash:number;transfer:number}
export const emptyMonthlyCashAdvance=():MonthlyCashAdvance=>({issued:0,salary:0,cash:0,transfer:0})
export function monthlyCashAdvance(month:string,issues:Issue[],deductions:Deduction[],payments:Repayment[],corrections:Correction[]){
  const rows=new Map<string,MonthlyCashAdvance>()
  const active=new Set(issues.filter(a=>!a.cancelled_at).map(a=>a.id))
  const original=new Map<string,number>()
  for(const c of [...corrections].sort((a,b)=>Date.parse(a.corrected_at)-Date.parse(b.corrected_at)||a.id.localeCompare(b.id)))
    if(!original.has(c.cash_advance_id))original.set(c.cash_advance_id,Number(c.old_amount))
  const add=(id:string,field:keyof MonthlyCashAdvance,amount:number)=>{
    const row=rows.get(id)||emptyMonthlyCashAdvance()
    row[field]+=Number(amount)
    rows.set(id,row)
  }
  for(const a of issues)if(active.has(a.id)&&businessMonthKey(a.issued_at)===month)add(a.employee_id,'issued',a.amount)
  for(const d of deductions)if(active.has(d.cash_advance_id)&&String(d.payroll_month||'').slice(0,7)===month)add(d.employee_id,'salary',d.amount)
  for(const p of payments)if(!p.cancelled_at&&businessMonthKey(p.created_at)===month)add(p.employee_id,p.method,p.amount)
  return rows
}
