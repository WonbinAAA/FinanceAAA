(function () {
  const oldOpenDebtDialog=openDebtDialog;
  let editingId='',editingVersion=[],payingId='',paymentPlans=[],showCompleted=false;
  const debtById=id=>(BOOT?.debts||[]).find(debt=>debt.debt_id===id);
  const monthName=month=>new Intl.DateTimeFormat('th-TH',{month:'long',year:'numeric',timeZone:'UTC'})
    .format(new Date(month+'-01T00:00:00Z'));
  const calculatorIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="3"/><path d="M8 6h8v4H8zM8 14h1m6 0h1m-8 4h1m6 0h1"/></svg>';
  function logo(name) {
    const normalized=String(name||'').trim().toLowerCase();
    const brand=/shopee|seasycash|spaylater|ช้อปปี้/.test(normalized)?'shopee.png'
      :/tiktok|ติ๊กต็อก/.test(normalized)?'tiktok.ico'
      :/line\s*bk/.test(normalized)?'line-bk.svg'
      :/umay|ยูเมะ/.test(normalized)?'umayplus.png':'';
    return brand?'<span class="creditor-logo"><img src="/creditor-logos/'+brand+'" alt="'+esc(name)+'"></span>'
      :'<span class="creditor-logo creditor-custom" aria-hidden="true">'+esc((name||'฿').slice(0,1))+'</span>';
  }
  const root=document.createElement('div');
  root.innerHTML=`
    <dialog id="debtScheduleDialog" class="installment-dialog" aria-labelledby="installmentScheduleTitle"><form class="dialog-body" id="debtScheduleForm">
      <div class="dialog-head"><h2 id="installmentScheduleTitle">ตารางผ่อนรายเดือน</h2><button type="button" class="close" aria-label="ปิดตารางผ่อน" data-close-schedule>×</button></div>
      <div class="field"><label>เจ้าหนี้</label><details class="creditor-picker" id="installmentCreditorPicker"><summary id="installmentCreditorLabel"></summary><div id="installmentCreditorChoices" class="creditor-choices"></div></details></div>
      <div class="field" id="newCreditorField"><label for="installmentCreditorName">ชื่อเจ้าหนี้</label><input id="installmentCreditorName" maxlength="100" placeholder="เช่น SPayLater"></div>
      <div class="schedule-column-head"><span>วันครบกำหนด</span><span>ยอดที่ยังต้องจ่าย</span></div>
      <div id="installmentRows"></div>
      <button type="button" class="secondary" id="addInstallmentRow">+ เพิ่มงวด</button>
      <div class="schedule-total"><span>ยอดผ่อนที่ยังต้องจ่าย</span><b id="installmentScheduleTotal">฿0.00</b></div>
      <p class="installment-error" id="installmentScheduleError" role="alert"></p>
      <div class="actions"><button type="button" class="secondary" data-close-schedule>ยกเลิก</button><button class="primary" id="installmentScheduleSave">บันทึกตาราง</button></div>
    </form></dialog>
    <dialog id="installmentPayDialog" class="installment-dialog" aria-labelledby="installmentPayTitle"><form class="dialog-body" id="installmentPayForm">
      <div class="dialog-head"><h2 id="installmentPayTitle">ชำระงวด</h2><button type="button" class="close" aria-label="ปิดชำระงวด" data-close-payment>×</button></div>
      <div class="installment-pay-creditor" id="installmentPayCreditor"></div>
      <div class="field"><label for="installmentPayMonth">งวดที่ชำระ</label><select id="installmentPayMonth"></select></div>
      <p id="installmentPayRemaining" class="installment-pay-remaining"></p>
      <div class="field"><label class="calculator-field-label" for="installmentPaymentAmount"><span>ยอดที่จ่าย (บาท)</span><button type="button" class="calculator-trigger" data-calculator="installmentPaymentAmount" aria-label="คำนวณยอดชำระ">${calculatorIcon}</button></label><input id="installmentPaymentAmount" type="number" step="0.01" min="0.01" required inputmode="decimal"></div>
      <div class="field"><label for="installmentPaymentDate">วันที่จ่าย</label><input id="installmentPaymentDate" type="date" required></div>
      <div class="field"><label for="installmentPaymentAccount">บัญชีที่ใช้จ่าย</label><select id="installmentPaymentAccount" required></select></div>
      <p class="installment-error" id="installmentPayError" role="alert"></p>
      <div class="actions"><button type="button" class="secondary" data-close-payment>ยกเลิก</button><button class="primary" id="installmentPaySave">บันทึกการชำระ</button></div>
    </form></dialog>`;
  document.body.append(root);
  root.querySelectorAll('[data-close-schedule]').forEach(button=>button.onclick=()=>$('debtScheduleDialog').close());
  root.querySelectorAll('[data-close-payment]').forEach(button=>button.onclick=()=>$('installmentPayDialog').close());

  function currentRows() {
    return [...$('installmentRows').querySelectorAll('.schedule-row')].map(row=>({
      due_date:row.querySelector('[data-due-date]').value,amount:row.querySelector('[data-due-amount]').value,
    }));
  }
  function updateTotal() {
    const total=currentRows().reduce((sum,row)=>sum+Math.round(Number(row.amount||0)*100),0);
    $('installmentScheduleTotal').textContent=Number.isSafeInteger(total)?money(total/100):'—';
  }
  function renderRows(rows) {
    $('installmentRows').innerHTML=rows.map((row,index)=>`<div class="schedule-row">
      <input type="date" data-due-date aria-label="วันครบกำหนดงวดที่ ${index+1}" value="${esc(row.due_date)}" required>
      <input type="number" data-due-amount aria-label="ยอดงวดที่ ${index+1}" value="${esc(row.amount)}" inputmode="decimal" min="0" step="0.01" required>
      <button type="button" class="schedule-remove" data-remove-row="${index}" aria-label="เอางวดที่ ${index+1} ออก">×</button></div>`).join('');
    updateTotal();
  }
  function nextDate(day) {
    const start=day?new Date(day+'T00:00:00Z'):new Date(BOOT.today+'T00:00:00Z');
    const dayNumber=start.getUTCDate();
    if(day)start.setUTCMonth(start.getUTCMonth()+1,1);
    const last=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
    start.setUTCDate(Math.min(dayNumber,last));
    return start.toISOString().slice(0,10);
  }
  function chooseCreditor(id) {
    editingId=id;
    const debt=debtById(id);
    editingVersion=[...(debt?.schedule_version||[])];
    $('installmentCreditorLabel').innerHTML=logo(debt?.debt_name)+'<span>'+esc(debt?.debt_name||'เพิ่มเจ้าหนี้')+'</span><span aria-hidden="true">⌄</span>';
    $('newCreditorField').hidden=Boolean(debt);
    $('installmentCreditorName').required=!debt;
    $('installmentCreditorName').value='';
    $('installmentCreditorPicker').open=false;
    $('installmentScheduleError').textContent='';
    const pending=(debt?.installments||[]).filter(row=>!row.completed);
    renderRows(pending.length?pending.map(row=>({due_date:row.due_date,amount:row.remaining_amount.toFixed(2)}))
      :[{due_date:nextDate(),amount:''}]);
  }
  function openSchedule(id='') {
    if(!requireFreshData())return;
    $('installmentCreditorChoices').innerHTML=(BOOT.debts||[]).map(debt=>
      '<button type="button" data-pick-creditor="'+esc(debt.debt_id)+'">'+logo(debt.debt_name)+'<span>'+esc(debt.debt_name)+'</span></button>').join('')
      +'<button type="button" data-pick-creditor="">+ เพิ่มเจ้าหนี้</button>';
    chooseCreditor(id);
    $('debtScheduleDialog').showModal();
  }
  $('installmentCreditorChoices').addEventListener('click',event=>{
    const button=event.target.closest('[data-pick-creditor]');
    if(button)chooseCreditor(button.dataset.pickCreditor);
  });
  $('installmentRows').addEventListener('input',updateTotal);
  $('installmentRows').addEventListener('click',event=>{
    const button=event.target.closest('[data-remove-row]');
    if(!button)return;
    const rows=currentRows();rows.splice(Number(button.dataset.removeRow),1);renderRows(rows);
  });
  $('addInstallmentRow').onclick=()=>{
    const rows=currentRows();rows.push({due_date:nextDate(rows.at(-1)?.due_date),amount:''});renderRows(rows);
  };
  $('debtScheduleForm').onsubmit=async event=>{
    event.preventDefault();
    const button=$('installmentScheduleSave');
    if(button.disabled)return;
    button.disabled=true;
    $('installmentScheduleError').textContent='';
    try{
      const debt=debtById(editingId);
      const result=await server('saveDebtSchedule',{
        debt_id:debt?.debt_id||'',debt_name:$('installmentCreditorName').value,
        expected_version:editingVersion,installments:currentRows(),
      });
      renderMutation(result);$('debtScheduleDialog').close();showPage('Debt');
      notify('success','บันทึกตารางผ่อนแล้ว');
    }catch(error){$('installmentScheduleError').textContent=error.message;}
    finally{button.disabled=false;}
  };
  function updatePayment() {
    const month=$('installmentPayMonth').value;
    const installment=paymentPlans.find(row=>row.due_month===month);
    $('installmentPayRemaining').textContent='ยังต้องจ่าย '+money(installment.remaining_amount);
    $('installmentPaymentAmount').value=installment.remaining_amount.toFixed(2);
    $('installmentPaymentAmount').max=String(installment.remaining_amount);
  }
  function openPayment(id,month) {
    if(!requireFreshData())return;
    const debt=debtById(id),pending=(debt?.installments||[]).filter(row=>!row.completed);
    if(!debt?.schedule_configured||!pending.length){openSchedule(id);return;}
    payingId=id;
    paymentPlans=pending.map(row=>({...row}));
    $('installmentPayCreditor').innerHTML=logo(debt.debt_name)+'<strong>'+esc(debt.debt_name)+'</strong>';
    $('installmentPayMonth').innerHTML=pending.map(row=>'<option value="'+row.due_month+'">'+esc(monthName(row.due_month))+' · '+dateTH(row.due_date)+'</option>').join('');
    if(pending.some(row=>row.due_month===month))$('installmentPayMonth').value=month;
    $('installmentPaymentDate').value=BOOT.today;
    $('installmentPaymentAccount').innerHTML=accountOptions(false);
    const preferred=BOOT.accounts.find(row=>row.account_name==='กรุงไทย');
    if(preferred)$('installmentPaymentAccount').value=preferred.account_id;
    $('installmentPayError').textContent='';
    updatePayment();$('installmentPayDialog').showModal();
  }
  $('installmentPayMonth').onchange=updatePayment;
  $('installmentPayForm').onsubmit=async event=>{
    event.preventDefault();
    const button=$('installmentPaySave');
    if(button.disabled)return;
    button.disabled=true;$('installmentPayError').textContent='';
    try{
      const debt=debtById(payingId),month=$('installmentPayMonth').value;
      const selected=paymentPlans.find(row=>row.due_month===month);
      const result=await server('payDebtInstallment',{debt_id:debt.debt_id,due_month:month,plan_id:selected.plan_id,
        amount:$('installmentPaymentAmount').value,transaction_date:$('installmentPaymentDate').value,
        account_id:$('installmentPaymentAccount').value});
      renderMutation(result);$('installmentPayDialog').close();showPage('Debt');
      notify('success','บันทึกการชำระแล้ว');
    }catch(error){$('installmentPayError').textContent=error.message;}
    finally{button.disabled=false;}
  };

  function card(debt) {
    const pending=debt.schedule_configured?(debt.installments||[]).filter(row=>!row.completed):[];
    const complete=debt.schedule_configured?debt.installment_remaining===0:debt.balance===0&&debt.balance_components_recorded;
    const history=debt.payment_history||[];
    return `<article class="debt-item installment-card">
      <div class="installment-card-head">${logo(debt.debt_name)}<strong>${esc(debt.debt_name)}</strong><button class="debt-rename" data-debt="${esc(debt.debt_id)}" data-action="rename" aria-label="แก้ชื่อ ${esc(debt.debt_name)}">แก้ชื่อ</button></div>
      <div class="installment-card-total"><span>${complete?'ชำระครบแล้ว':debt.schedule_configured?'ยอดผ่อนที่ยังต้องจ่าย':'ยอดตามข้อมูลเดิม'}</span><b>${money(debt.schedule_configured?debt.installment_remaining:debt.balance)}</b></div>
      ${!debt.schedule_configured?'<p class="installment-setup">ตั้งตารางผ่อนตามยอดล่าสุดในแอป</p>':''}
      ${pending.length?'<div class="installment-bills">'+pending.map(row=>'<div><span>'+dateTH(row.due_date)+'</span><b>'+money(row.remaining_amount)+'</b><button class="secondary" data-pay-installment="'+esc(debt.debt_id)+'" data-month="'+row.due_month+'">ชำระ</button></div>').join('')+'</div>':''}
      <div class="inline-actions"><button class="primary" data-edit-installments="${esc(debt.debt_id)}">${complete?'เพิ่มงวดใหม่':'ตารางผ่อน / ยืมเพิ่ม'}</button></div>
      ${history.length?'<details class="installment-history"><summary>ประวัติการชำระ ('+history.length+')</summary>'+history.map(row=>'<div><span>'+dateTH(row.date)+' · งวด '+esc(monthName(row.due_month))+(row.status==='VOID'?' · ยกเลิกแล้ว':'')+'</span><b>'+money(row.amount)+'</b></div>').join('')+'</details>':''}
    </article>`;
  }
  renderDebts=function(items){
    $('debtTotal').textContent=money(items.reduce((sum,item)=>sum+Number(item.balance),0));
    $('debtDueTotal').textContent=money(items.reduce((sum,item)=>sum+Number(item.due_amount||0),0));
    $('debtDueMonth').textContent=monthName(BOOT.today.slice(0,7));
    $('debtPlanWarning').classList.add('hidden');
    const active=items.filter(debt=>!(debt.schedule_configured&&debt.installment_remaining===0)
      &&(debt.balance>0||!debt.balance_components_recorded));
    const completed=items.filter(debt=>debt.schedule_configured&&debt.installment_remaining===0
      ||!debt.schedule_configured&&debt.balance===0&&debt.balance_components_recorded);
    $('debtList').innerHTML=(active.length?active.map(card).join(''):'<div class="empty">ชำระครบทุกตารางแล้ว</div>')
      +(completed.length?'<button type="button" class="secondary completed-creditors" id="toggleCompletedCreditors" aria-expanded="'+showCompleted+'">ชำระครบแล้ว ('+completed.length+')</button>'
        +(showCompleted?completed.map(card).join(''):''):'');
    const toggle=$('toggleCompletedCreditors');
    if(toggle)toggle.onclick=()=>{showCompleted=!showCompleted;renderDebts(BOOT.debts);};
  };
  $('debtList').addEventListener('click',event=>{
    const schedule=event.target.closest('[data-edit-installments]'),payment=event.target.closest('[data-pay-installment]');
    if(schedule)openSchedule(schedule.dataset.editInstallments);
    if(payment)openPayment(payment.dataset.payInstallment,payment.dataset.month);
  });
  openDebtDialog=function(mode,id){
    if(mode==='rename')return oldOpenDebtDialog(mode,id);
    if(mode==='pay')return openPayment(id);
    return openSchedule(id||'');
  };
  const summary=$('debtTotal').parentElement.querySelector('span');
  summary.textContent='ยอดที่ยังต้องจ่ายทั้งหมด';
  $('debtDueTotal').parentElement.querySelector('span').textContent='ยังต้องจ่ายถึงเดือนนี้';
  $('pageDebt').querySelector('.page-heading p').textContent='ค่างวดรายเดือนและประวัติการชำระ';
  if(BOOT?.debts)renderDebts(BOOT.debts);
})();
