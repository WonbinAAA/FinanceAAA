// Owner-approved provisional balance = latest reported balance - subsequent cash payments.
// No interest rates, fee estimates or principal allocations are inferred.
import {moneyCents} from './schema.js';
import {activeDebtPayments,paymentVersion,paidForMonth,repaymentVersion} from './debt-installments.js';

export function minimumState(debt,plans,items,month,fallbackBalance=0) {
  const payments=activeDebtPayments(items,debt.debt_id);
  const reports=items.filter(item=>item.debt_id===debt.debt_id&&item.status==='ACTIVE'&&item.transaction_type==='BALANCE_SNAPSHOT')
    .sort((a,b)=>a._row-b._row);
  const report=reports.at(-1),paid=payments.reduce((sum,item)=>sum+moneyCents(item.amount),0);
  const raw=report?moneyCents(report.amount)+(moneyCents(report.paid_at_setting)||0)-paid:moneyCents(fallbackBalance);
  if(!Number.isSafeInteger(raw))throw new Error('ยอดหนี้เกินขอบเขตที่รองรับ');
  const plan=plans.filter(plan=>plan.debt_id===debt.debt_id&&plan.status==='ACTIVE'&&plan.plan_kind==='MINIMUM'&&plan.due_month.slice(0,7)===month)
    .sort((a,b)=>a._row-b._row).at(-1);
  const due=plan?Math.max(0,moneyCents(plan.amount)+(moneyCents(plan.paid_at_setting)||0)-paidForMonth(items,debt.debt_id,month)):0;
  const estimated=!report||report.payment_version!==paymentVersion(items,debt.debt_id);
  return {minimum_configured:true,schedule_configured:false,balance:Math.max(0,raw)/100,
    balance_is_estimated:estimated,
    reported_balance:report?Number(report.amount):fallbackBalance,balance_updated_at:report?.transaction_date||'',
    minimum_due_known:Boolean(plan),minimum_due_date:plan?.due_date||'',minimum_plan_month:month,
    due_amount:raw<=0&&!estimated?0:due/100,needs_due:!plan&&raw>0,balance_components_recorded:false,balance_breakdown:null,
    schedule_version:repaymentVersion(debt,plans,items),
    balance_history:reports.map(row=>({date:row.transaction_date,balance:Number(row.amount)}))};
}

export function createMinimumOperations(h) {
  const {SH,rows,append,ensure,audit,now,today,date,id,write,validateTx,newTx,category,mutate,lock}=h;
  const find=debtId=>{
    const debt=rows(SH.DEBTS).find(row=>row.debt_id===debtId&&row.status!=='VOID');
    if(!debt)throw new Error('ไม่พบเจ้าหนี้');return debt;
  };
  const checkedDate=value=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))throw new Error('กรุณาระบุวันที่ให้ถูกต้อง');
    return date(value);
  };
  const balance=value=>{
    const cents=moneyCents(value);if(cents===null||cents<0)throw new Error('กรุณากรอกยอดหนี้ตั้งแต่ศูนย์ขึ้นไป');return cents/100;
  };
  const version=(debt,expected)=>{
    if(JSON.stringify(expected)!==JSON.stringify(repaymentVersion(debt,rows(SH.DEBT_PLAN),rows(SH.DEBT_TX))))
      throw new Error('ข้อมูลหนี้เปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก');
  };
  const report=(debt,amount,day,linked='')=>{
    for(const field of ['paid_at_setting','payment_version'])ensure(SH.DEBT_TX,field,field);
    const included=activeDebtPayments(rows(SH.DEBT_TX),debt.debt_id).filter(item=>item.transaction_date<=day);
    const paid=included.reduce((sum,item)=>sum+moneyCents(item.amount),0);
    if(!Number.isSafeInteger(paid))throw new Error('ยอดชำระสะสมเกินขอบเขตที่รองรับ');
    const item={debt_transaction_id:id('DTX'),debt_id:debt.debt_id,transaction_date:day,transaction_type:'BALANCE_SNAPSHOT',
      amount,paid_at_setting:paid/100,payment_version:paymentVersion(included,debt.debt_id),
      linked_transaction_id:linked,description:'ยอดหนี้ล่าสุดตามแอป',status:'ACTIVE',created_at:now(),updated_at:now()};
    append(SH.DEBT_TX,item);
    audit('DEBT_TRANSACTION',item.debt_transaction_id,'CREATE','','',JSON.stringify(item),'เจ้าของอัปเดตยอดคงเหลือตามแอป ไม่เปลี่ยนยอดบัญชี');
  };
  return {
    saveDebtMinimum:input=>lock(()=>{
      const amount=balance(input.balance),day=checkedDate(input.balance_date||today());
      const hasMinimum=input.minimum_amount!==''&&input.minimum_amount!=null;
      const minimum=hasMinimum?balance(input.minimum_amount):null;
      const dueDate=hasMinimum?checkedDate(input.due_date):'';
      let debt;
      if(input.debt_id){debt=find(input.debt_id);version(debt,input.expected_version);}
      else{
        const name=String(input.debt_name||'').trim();
        if(!name||name.length>100)throw new Error('กรุณาระบุชื่อเจ้าหนี้ 1–100 ตัวอักษร');
        if(rows(SH.DEBTS).some(row=>row.status!=='VOID'&&row.debt_name.trim().toLowerCase()===name.toLowerCase()))
          throw new Error('มีเจ้าหนี้ชื่อนี้แล้ว กรุณาเลือกจากรายชื่อ');
        debt={debt_id:id('DEB'),user_id:'USR001',debt_name:name,debt_type:'OTHER',opening_balance:0,start_date:today(),due_day:Number((dueDate||day).slice(-2)),status:'ACTIVE',due_amount:0};
        append(SH.DEBTS,debt);debt=find(debt.debt_id);
        audit('DEBT',debt.debt_id,'CREATE','','',JSON.stringify(debt),'เพิ่มเจ้าหนี้แบบจ่ายขั้นต่ำ');
      }
      if(debt.payment_tracking!=='MINIMUM'){
        ensure(SH.DEBTS,'payment_tracking','วิธีติดตามการชำระ');
        const previous=debt.payment_tracking||'';debt.payment_tracking='MINIMUM';write(SH.DEBTS,debt._row,debt);
        audit('DEBT',debt.debt_id,'UPDATE','payment_tracking',previous,'MINIMUM','ใช้ยอดหนี้ล่าสุดและการชำระขั้นต่ำ');
      }
      report(debt,amount,day);
      if(hasMinimum){
        for(const field of ['plan_kind','paid_at_setting','due_date'])ensure(SH.DEBT_PLAN,field,field);
        const month=dueDate.slice(0,7);
        for(const plan of rows(SH.DEBT_PLAN).filter(row=>row.debt_id===debt.debt_id&&row.status==='ACTIVE'&&row.plan_kind==='MINIMUM'&&row.due_month.slice(0,7)===month)){
          plan.status='VOID';plan.updated_at=now();write(SH.DEBT_PLAN,plan._row,plan);
          audit('DEBT_PLAN',plan.plan_id,'VOID','status','ACTIVE','VOID','อัปเดตยอดขั้นต่ำตามแอป');
        }
        const plan={plan_id:id('DPL'),debt_id:debt.debt_id,due_month:month,due_date:dueDate,amount:minimum,
          paid_at_setting:paidForMonth(rows(SH.DEBT_TX),debt.debt_id,month)/100,plan_kind:'MINIMUM',status:'ACTIVE',created_at:now(),updated_at:now()};
        append(SH.DEBT_PLAN,plan);audit('DEBT_PLAN',plan.plan_id,'CREATE','','',JSON.stringify(plan),'ขั้นต่ำที่ยังต้องจ่ายตามแอป');
      }
      return mutate({id:debt.debt_id});
    }),
    payDebtMinimum:input=>lock(()=>{
      const debt=find(input.debt_id);
      if(debt.payment_tracking!=='MINIMUM')throw new Error('กรุณาตั้งรูปแบบจ่ายขั้นต่ำก่อนชำระ');
      version(debt,input.expected_version);
      const cents=moneyCents(input.amount);if(!(cents>0))throw new Error('กรุณากรอกยอดที่จ่ายมากกว่าศูนย์');
      const day=checkedDate(input.transaction_date),month=String(input.due_month||'');
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new Error('เดือนที่ชำระไม่ถูกต้อง');
      const confirmed=input.remaining_balance!==''&&input.remaining_balance!=null;
      const remaining=confirmed?balance(input.remaining_balance):null;
      const tx=newTx(validateTx({transaction_type:'EXPENSE',transaction_date:day,amount:cents/100,
        account_id:input.account_id,category_id:category(),expense_owner:'PERSONAL',
        description:'ชำระหนี้ '+debt.debt_name+' · เดือน '+month,source_type:'WEB',status:'ACTIVE'}));
      ensure(SH.DEBT_TX,'due_month','เดือนค่างวด');
      const item={debt_transaction_id:id('DTX'),debt_id:debt.debt_id,transaction_date:day,transaction_type:'MINIMUM_PAYMENT',
        due_month:month,amount:cents/100,account_id:input.account_id,linked_transaction_id:tx.transaction_id,
        description:tx.description,status:'ACTIVE',created_at:now(),updated_at:now()};
      append(SH.TX,tx);append(SH.DEBT_TX,item);
      audit('TRANSACTION',tx.transaction_id,'CREATE','','',JSON.stringify(tx),'ชำระหนี้ตามยอดเงินจริง');
      audit('DEBT_TRANSACTION',item.debt_transaction_id,'CREATE','','',JSON.stringify(item),'ประมาณยอดคงเหลือจากยอดล่าสุดลบยอดที่จ่าย โดยไม่สมมติดอกเบี้ย');
      if(confirmed)report(debt,remaining,today(),tx.transaction_id);
      return mutate({id:tx.transaction_id});
    }),
  };
}
