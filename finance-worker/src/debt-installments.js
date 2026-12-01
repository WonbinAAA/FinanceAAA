import {moneyCents} from './schema.js';

function monthDate(month, day) {
  const last = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate();
  return month+'-'+String(Math.min(Number(day)||1,last)).padStart(2,'0');
}

export const paymentTypes=['PAYMENT','INSTALLMENT_PAYMENT','MINIMUM_PAYMENT'];
export const activeDebtPayments=(items,debtId)=>items.filter(item=>item.debt_id===debtId&&item.status==='ACTIVE'&&paymentTypes.includes(item.transaction_type));
export const paymentVersion=(items,debtId)=>JSON.stringify(activeDebtPayments(items,debtId).map(item=>item.debt_transaction_id).sort());
export function repaymentVersion(debt,plans,items) {
  return ['M:'+(debt.payment_tracking||'LEGACY'),
    ...plans.filter(plan=>plan.debt_id===debt.debt_id&&plan.status==='ACTIVE').map(plan=>'P:'+plan.plan_id),
    ...items.filter(item=>item.debt_id===debt.debt_id&&item.status==='ACTIVE'&&[...paymentTypes,'BALANCE_SNAPSHOT'].includes(item.transaction_type))
      .map(item=>'T:'+item.debt_transaction_id)].sort();
}

export function paidForMonth(items, debtId, month) {
  return activeDebtPayments(items,debtId).filter(item=>
    item.transaction_type==='PAYMENT'?item.transaction_date.slice(0,7)===month:item.due_month===month)
    .reduce((sum,item)=>sum+moneyCents(item.amount),0);
}

export function installmentState(debt, plans, items, month) {
  const latest=new Map();
  for(const plan of plans.filter(plan=>plan.debt_id===debt.debt_id&&plan.status==='ACTIVE'&&plan.plan_kind!=='MINIMUM')
    .sort((a,b)=>a._row-b._row)) latest.set(plan.due_month.slice(0,7),plan);
  const installments=[...latest.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([dueMonth,plan])=>{
    const paid=paidForMonth(items,debt.debt_id,dueMonth);
    const baseline=plan.paid_at_setting!==''&&plan.paid_at_setting!=null
      ? moneyCents(plan.paid_at_setting)
      : items.filter(item=>item.debt_id===debt.debt_id&&item.status==='ACTIVE'&&item.transaction_type==='PAYMENT'
        &&item.transaction_date.slice(0,7)===dueMonth&&item.created_at<=plan.created_at)
        .reduce((sum,item)=>sum+moneyCents(item.amount),0);
    const remaining=Math.max(0,moneyCents(plan.amount)+baseline-paid);
    return {plan_id:plan.plan_id,due_month:dueMonth,due_date:plan.due_date||monthDate(dueMonth,debt.due_day),
      remaining_amount:remaining/100,paid_amount:paid/100,completed:remaining===0};
  });
  const remaining=installments.reduce((sum,item)=>sum+moneyCents(item.remaining_amount),0);
  if(!Number.isSafeInteger(remaining))throw new Error('ยอดรวมค่างวดเกินขอบเขตที่รองรับ');
  return {installments,schedule_version:repaymentVersion(debt,plans,items),
    schedule_configured:debt.payment_tracking==='INSTALLMENTS',installment_remaining:remaining/100,
    installment_due:installments.filter(item=>item.due_month<=month).reduce((sum,item)=>sum+moneyCents(item.remaining_amount),0)/100,
    payment_history:items.filter(item=>item.debt_id===debt.debt_id&&paymentTypes.includes(item.transaction_type))
      .sort((a,b)=>b.transaction_date.localeCompare(a.transaction_date)||b._row-a._row)
      .map(item=>({transaction_id:item.linked_transaction_id,date:item.transaction_date,amount:item.amount,
        due_month:item.due_month||item.transaction_date.slice(0,7),account_id:item.account_id,status:item.status}))};
}

export function createInstallmentOperations(h) {
  const {SH,rows,append,ensure,audit,now,today,date,id,write,validateTx,newTx,category,mutate,lock}=h;
  const find=debtId=>{
    const debt=rows(SH.DEBTS).find(row=>row.debt_id===debtId&&row.status!=='VOID');
    if(!debt)throw new Error('ไม่พบเจ้าหนี้');
    return debt;
  };
  const state=debt=>installmentState(debt,rows(SH.DEBT_PLAN),rows(SH.DEBT_TX),today().slice(0,7));
  const enable=debt=>{
    if(debt.payment_tracking==='INSTALLMENTS')return;
    ensure(SH.DEBTS,'payment_tracking','วิธีติดตามการชำระ');
    const previous=debt.payment_tracking||'';
    debt.payment_tracking='INSTALLMENTS';
    write(SH.DEBTS,debt._row,debt);
    audit('DEBT',debt.debt_id,'UPDATE','payment_tracking',previous,'INSTALLMENTS','ใช้ตารางค่างวดตามแอป');
  };
  const planFields=()=>['paid_at_setting','due_date'].forEach(key=>ensure(SH.DEBT_PLAN,key,key));
  return {
    saveDebtSchedule:input=>lock(()=>{
      if(!Array.isArray(input.installments)||input.installments.length>120)throw new Error('กรุณาตรวจรายการงวด');
      const seen=new Set();
      const submitted=input.installments.map(row=>{
        if(!/^\d{4}-\d{2}-\d{2}$/.test(String(row.due_date||'')))throw new Error('กรุณาระบุวันครบกำหนดแต่ละงวด');
        const day=date(row.due_date),month=day.slice(0,7),amount=moneyCents(row.amount);
        if(seen.has(month))throw new Error('แต่ละเดือนต้องมีค่างวดรวมเพียงรายการเดียว');
        if(amount===null||amount<0)throw new Error('กรุณากรอกยอดค่างวดตั้งแต่ศูนย์ขึ้นไป');
        seen.add(month);
        return {due_date:day,due_month:month,amount:amount/100};
      });
      if(!Number.isSafeInteger(submitted.reduce((sum,row)=>sum+moneyCents(row.amount),0)))throw new Error('ยอดรวมค่างวดเกินขอบเขตที่รองรับ');
      let debt;
      if(input.debt_id){
        debt=find(input.debt_id);
        if(JSON.stringify(input.expected_version)!==JSON.stringify(state(debt).schedule_version))
          throw new Error('ตารางผ่อนเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก');
      }else{
        const name=String(input.debt_name||'').trim();
        if(!name||name.length>100)throw new Error('กรุณาระบุชื่อเจ้าหนี้ 1–100 ตัวอักษร');
        if(rows(SH.DEBTS).some(row=>row.status!=='VOID'&&row.debt_name.trim().toLowerCase()===name.toLowerCase()))
          throw new Error('มีเจ้าหนี้ชื่อนี้แล้ว กรุณาเลือกจากรายชื่อ');
        if(!submitted.length)throw new Error('กรุณาเพิ่มค่างวดอย่างน้อย 1 เดือน');
        debt={debt_id:id('DEB'),user_id:'USR001',debt_name:name,debt_type:'OTHER',opening_balance:0,
          start_date:today(),due_day:Number(submitted[0].due_date.slice(-2)),status:'ACTIVE',note:'',due_amount:0};
        append(SH.DEBTS,debt);
        debt=find(debt.debt_id);
        audit('DEBT',debt.debt_id,'CREATE','','',JSON.stringify(debt),'เพิ่มเจ้าหนี้และตารางผ่อน');
      }
      const previous=state(debt);
      planFields();
      const changed=new Set(submitted.map(row=>row.due_month));
      for(const plan of rows(SH.DEBT_PLAN).filter(plan=>plan.debt_id===debt.debt_id&&plan.status==='ACTIVE'&&plan.plan_kind!=='MINIMUM')){
        const old=previous.installments.find(row=>row.due_month===plan.due_month.slice(0,7));
        if(!changed.has(plan.due_month.slice(0,7))&&old?.completed)continue;
        plan.status='VOID';plan.updated_at=now();
        write(SH.DEBT_PLAN,plan._row,plan);
        audit('DEBT_PLAN',plan.plan_id,'VOID','status','ACTIVE','VOID','อัปเดตตารางตามแอป');
      }
      for(const item of submitted){
        const paid=paidForMonth(rows(SH.DEBT_TX),debt.debt_id,item.due_month);
        const plan={plan_id:id('DPL'),debt_id:debt.debt_id,...item,paid_at_setting:paid/100,
          status:'ACTIVE',created_at:now(),updated_at:now()};
        append(SH.DEBT_PLAN,plan);
        audit('DEBT_PLAN',plan.plan_id,'CREATE','','',JSON.stringify(plan),'ยอดที่ยังต้องจ่ายตามแอป');
      }
      enable(debt);
      return mutate({id:debt.debt_id});
    }),
    payDebtInstallment:input=>lock(()=>{
      const debt=find(input.debt_id),current=state(debt),installment=current.installments.find(item=>item.due_month===input.due_month);
      if(!current.schedule_configured)throw new Error('กรุณาบันทึกตารางผ่อนตามยอดล่าสุดในแอปก่อนชำระ');
      if(!installment||installment.plan_id!==input.plan_id)throw new Error('งวดนี้เปลี่ยนแล้ว กรุณาเปิดตารางล่าสุด');
      const amount=moneyCents(input.amount);
      if(!(amount>0)||amount>moneyCents(installment.remaining_amount))throw new Error('ยอดชำระต้องมากกว่าศูนย์และไม่เกินยอดงวดที่เลือก');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(String(input.transaction_date||'')))throw new Error('กรุณาระบุวันที่จ่าย');
      const day=date(input.transaction_date);
      const tx=newTx(validateTx({transaction_type:'EXPENSE',transaction_date:day,amount:amount/100,
        account_id:input.account_id,category_id:category(),expense_owner:'PERSONAL',
        description:'ชำระหนี้ '+debt.debt_name+' · งวด '+installment.due_month,source_type:'WEB',status:'ACTIVE'}));
      ensure(SH.DEBT_TX,'due_month','เดือนค่างวด');
      const payment={debt_transaction_id:id('DTX'),debt_id:debt.debt_id,transaction_date:day,
        transaction_type:'INSTALLMENT_PAYMENT',due_month:installment.due_month,amount:amount/100,
        account_id:input.account_id,linked_transaction_id:tx.transaction_id,description:tx.description,
        status:'ACTIVE',created_at:now(),updated_at:now()};
      append(SH.TX,tx);
      append(SH.DEBT_TX,payment);
      audit('TRANSACTION',tx.transaction_id,'CREATE','','',JSON.stringify(tx),'ชำระค่างวดตามยอดจ่ายจริง');
      audit('DEBT_TRANSACTION',payment.debt_transaction_id,'CREATE','','',JSON.stringify(payment),'ชำระงวด '+installment.due_month);
      enable(debt);
      return mutate({id:tx.transaction_id});
    }),
  };
}
