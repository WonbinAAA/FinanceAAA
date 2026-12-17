(function () {
  const oldOpenDebtDialog=openDebtDialog;
  let editingId='',editingVersion=[],payingId='',paymentPlans=[],paymentDebt=null;
  const collapsed=new Set();
  try{const ids=JSON.parse(localStorage.getItem('finance-debt-collapsed')||'[]');if(Array.isArray(ids))ids.filter(id=>typeof id==='string').forEach(id=>collapsed.add(id));}catch{}
  const isComplete=debt=>Number(debt.balance)===0&&!(debt.minimum_configured&&debt.balance_is_estimated);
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
      <div class="field"><label for="debtRepaymentMode">รูปแบบการชำระ</label><select id="debtRepaymentMode"><option value="INSTALLMENTS">ผ่อนเป็นงวด</option><option value="MINIMUM">จ่ายขั้นต่ำ / ตามใบแจ้งยอด</option></select></div>
      <fieldset id="fixedDebtFields" class="repayment-fields">
      <div class="schedule-column-head"><span>วันครบกำหนด</span><span>ยอดที่ยังต้องจ่าย</span></div>
      <div id="installmentRows"></div>
      <button type="button" class="secondary" id="addInstallmentRow">+ เพิ่มงวด</button>
      <div class="schedule-total"><span>ยอดผ่อนที่ยังต้องจ่าย</span><b id="installmentScheduleTotal">฿0.00</b></div>
      </fieldset>
      <fieldset id="minimumDebtFields" class="repayment-fields" hidden disabled>
        <div class="field"><label class="calculator-field-label" for="minimumBalance"><span>ยอดหนี้คงเหลือล่าสุดตามแอป</span><button type="button" class="calculator-trigger" data-calculator="minimumBalance" aria-label="คำนวณยอดหนี้">${calculatorIcon}</button></label><input id="minimumBalance" type="number" min="0" step="0.01" inputmode="decimal" required><small id="minimumBalanceHint"></small></div>
        <div class="field"><label for="minimumBalanceDate">วันที่ยอดคงเหลือ</label><input id="minimumBalanceDate" type="date" required></div>
        <div class="field"><label for="minimumDueDate">วันครบกำหนด</label><input id="minimumDueDate" type="date"></div>
        <div class="field"><label for="minimumDueAmount">ขั้นต่ำที่ยังต้องจ่ายเดือนนี้ (บาท)</label><input id="minimumDueAmount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="ยังไม่ทราบ เว้นไว้ก่อนได้"></div>
      </fieldset>
      <div id="creditorEditorHistory"></div>
      <p class="installment-error" id="installmentScheduleError" role="alert"></p>
      <div class="actions"><button type="button" class="secondary" data-close-schedule>ยกเลิก</button><button class="primary" id="installmentScheduleSave">บันทึกตาราง</button></div>
    </form></dialog>
    <dialog id="installmentPayDialog" class="installment-dialog" aria-labelledby="installmentPayTitle"><form class="dialog-body" id="installmentPayForm">
      <div class="dialog-head"><h2 id="installmentPayTitle">ชำระงวด</h2><button type="button" class="close" aria-label="ปิดชำระงวด" data-close-payment>×</button></div>
      <div class="installment-pay-creditor" id="installmentPayCreditor"></div>
      <div class="field" id="fixedPaymentMonthField"><label for="installmentPayMonth">งวดที่ชำระ</label><select id="installmentPayMonth"></select></div>
      <div class="field" id="minimumPaymentMonthField" hidden><label for="minimumPaymentMonth">เดือนที่ชำระ</label><input id="minimumPaymentMonth" type="month"></div>
      <p id="installmentPayRemaining" class="installment-pay-remaining"></p>
      <div class="field"><label class="calculator-field-label" for="installmentPaymentAmount"><span>ยอดที่จ่าย (บาท)</span><button type="button" class="calculator-trigger" data-calculator="installmentPaymentAmount" aria-label="คำนวณยอดชำระ">${calculatorIcon}</button></label><input id="installmentPaymentAmount" type="number" step="0.01" min="0.01" required inputmode="decimal"></div>
      <div class="field"><label for="installmentPaymentDate">วันที่จ่าย</label><input id="installmentPaymentDate" type="date" required></div>
      <div class="field"><label for="installmentPaymentAccount">บัญชีที่ใช้จ่าย</label><select id="installmentPaymentAccount" required></select></div>
      <div class="field" id="minimumPaymentBalanceField" hidden><label for="minimumPaymentBalance">ยอดหนี้คงเหลือล่าสุดตามแอป (ถ้ามี)</label><input id="minimumPaymentBalance" type="number" min="0" step="0.01" inputmode="decimal" placeholder="เว้นไว้เพื่อใช้ยอดประมาณการ"><small id="minimumPaymentEstimate" class="minimum-estimate-preview"></small></div>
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
  function applyMode() {
    const minimum=$('debtRepaymentMode').value==='MINIMUM';
    $('fixedDebtFields').hidden=minimum;$('fixedDebtFields').disabled=minimum;
    $('minimumDebtFields').hidden=!minimum;$('minimumDebtFields').disabled=!minimum;
    $('installmentScheduleTitle').textContent=minimum?'ยอดหนี้ / ขั้นต่ำ':'ตารางผ่อนรายเดือน';
    $('installmentScheduleSave').textContent=minimum?'บันทึกยอดหนี้':'บันทึกตาราง';
  }
  $('debtRepaymentMode').onchange=applyMode;
  function historyHtml(debt) {
    const history=debt?.payment_history||[],balances=debt?.balance_history||[];
    if(!history.length&&!balances.length)return '';
    return '<details class="installment-history"><summary>ประวัติการชำระและอัปเดตยอด</summary>'
      +history.map(row=>'<div><span>'+dateTH(row.date)+' · ชำระ'+(row.status==='VOID'?' · ยกเลิกแล้ว':'')+'</span><b>'+money(row.amount)+'</b></div>').join('')
      +balances.map(row=>'<div><span>'+dateTH(row.date)+' · ยอดตามแอป</span><b>'+money(row.balance)+'</b></div>').join('')+'</details>';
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
    $('debtRepaymentMode').value=debt?.payment_tracking||(/line\s*bk|ยูเมะ|umay|อีซี่บาย/i.test(debt?.debt_name||'')?'MINIMUM':'INSTALLMENTS');
    if(!['MINIMUM','INSTALLMENTS'].includes($('debtRepaymentMode').value))$('debtRepaymentMode').value='INSTALLMENTS';
    $('minimumBalance').value=debt?Number(debt.balance).toFixed(2):'';
    $('minimumBalanceDate').value=BOOT.today;
    $('minimumBalanceHint').textContent=debt?.balance_is_estimated?'ยอดเดิมเป็นยอดประมาณการ กรุณาปรับตามแอป':'';
    $('minimumDueDate').value=debt?.minimum_due_date||BOOT.today;
    $('minimumDueAmount').value=debt?.minimum_due_known?Number(debt.due_amount).toFixed(2):'';
    $('creditorEditorHistory').innerHTML=historyHtml(debt);
    const pending=(debt?.installments||[]).filter(row=>!row.completed);
    renderRows(pending.length?pending.map(row=>({due_date:row.due_date,amount:row.remaining_amount.toFixed(2)}))
      :[{due_date:nextDate(),amount:''}]);
    applyMode();
  }
  function openSchedule(id='') {
    if(!requireFreshData())return;
    $('installmentCreditorChoices').innerHTML=(BOOT.debts||[]).map(debt=>
      '<button type="button" data-pick-creditor="'+esc(debt.debt_id)+'">'+logo(debt.debt_name)+'<span>'+esc(debt.debt_name)+(isComplete(debt)?' · ชำระครบแล้ว':'')+'</span></button>').join('')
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
      const minimum=$('debtRepaymentMode').value==='MINIMUM';
      const result=await server(minimum?'saveDebtMinimum':'saveDebtSchedule',{
        debt_id:debt?.debt_id||'',debt_name:$('installmentCreditorName').value,
        expected_version:editingVersion,installments:currentRows(),
        ...(minimum?{balance:$('minimumBalance').value,balance_date:$('minimumBalanceDate').value,
          minimum_amount:$('minimumDueAmount').value,due_date:$('minimumDueDate').value}:{}),
      });
      renderMutation(result);$('debtScheduleDialog').close();showPage('Debt');
      notify('success',minimum?'บันทึกยอดหนี้แล้ว':'บันทึกตารางผ่อนแล้ว');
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
    const minimum=debt?.minimum_configured===true;
    if(!minimum&&(!debt?.schedule_configured||!pending.length)){openSchedule(id);return;}
    payingId=id;
    paymentDebt=structuredClone(debt);
    paymentPlans=pending.map(row=>({...row}));
    $('installmentPayCreditor').innerHTML=logo(debt.debt_name)+'<strong>'+esc(debt.debt_name)+'</strong>';
    $('installmentPayMonth').innerHTML=pending.map(row=>'<option value="'+row.due_month+'">'+esc(monthName(row.due_month))+' · '+dateTH(row.due_date)+'</option>').join('');
    if(pending.some(row=>row.due_month===month))$('installmentPayMonth').value=month;
    $('installmentPayTitle').textContent=minimum?'ชำระหนี้':'ชำระงวด';
    $('fixedPaymentMonthField').hidden=minimum;
    $('minimumPaymentMonthField').hidden=!minimum;
    $('minimumPaymentMonth').disabled=!minimum;$('minimumPaymentMonth').required=minimum;
    $('minimumPaymentMonth').value=BOOT.today.slice(0,7);
    $('minimumPaymentBalanceField').hidden=!minimum;$('minimumPaymentBalance').disabled=!minimum;
    $('minimumPaymentBalance').value='';
    $('installmentPaymentDate').value=BOOT.today;
    $('installmentPaymentAccount').innerHTML=accountOptions(false);
    const preferred=BOOT.accounts.find(row=>row.account_name==='กรุงไทย');
    if(preferred)$('installmentPaymentAccount').value=preferred.account_id;
    $('installmentPayError').textContent='';
    if(minimum){
      $('installmentPayRemaining').textContent='ยอดหนี้'+(debt.balance_is_estimated?'ประมาณการ':'ล่าสุด')+' '+money(debt.balance);
      $('installmentPaymentAmount').removeAttribute('max');
      $('installmentPaymentAmount').value=debt.minimum_due_known&&debt.due_amount>0?Number(debt.due_amount).toFixed(2):'';
      updateEstimate();
    }else updatePayment();
    $('installmentPayDialog').showModal();
  }
  function updateEstimate() {
    if(!paymentDebt?.minimum_configured)return;
    const provided=$('minimumPaymentBalance').value,amount=$('installmentPaymentAmount').value;
    const remaining=Math.max(0,Math.round(paymentDebt.balance*100)-Math.round(Number(amount||0)*100))/100;
    $('minimumPaymentEstimate').textContent=provided!==''?'จะใช้ยอดคงเหลือตามแอป '+money(Number(provided))
      :'ยอดประมาณการหลังจ่าย '+money(remaining)+' · ยังไม่รวมดอกเบี้ยหรือค่าธรรมเนียมใหม่';
  }
  $('installmentPaymentAmount').addEventListener('input',updateEstimate);
  $('minimumPaymentBalance').addEventListener('input',updateEstimate);
  $('installmentPayMonth').onchange=updatePayment;
  $('installmentPayForm').onsubmit=async event=>{
    event.preventDefault();
    const button=$('installmentPaySave');
    if(button.disabled)return;
    button.disabled=true;$('installmentPayError').textContent='';
    try{
      const debt=paymentDebt,minimum=debt.minimum_configured===true,month=minimum?$('minimumPaymentMonth').value:$('installmentPayMonth').value;
      const selected=paymentPlans.find(row=>row.due_month===month);
      const result=await server(minimum?'payDebtMinimum':'payDebtInstallment',{debt_id:debt.debt_id,due_month:month,plan_id:selected?.plan_id,
        amount:$('installmentPaymentAmount').value,transaction_date:$('installmentPaymentDate').value,
        account_id:$('installmentPaymentAccount').value,
        ...(minimum?{expected_version:debt.schedule_version,remaining_balance:$('minimumPaymentBalance').value}:{})});
      renderMutation(result);$('installmentPayDialog').close();showPage('Debt');
      notify('success','บันทึกการชำระแล้ว');
    }catch(error){$('installmentPayError').textContent=error.message;}
    finally{button.disabled=false;}
  };

  function card(debt) {
    const pending=debt.schedule_configured?(debt.installments||[]).filter(row=>!row.completed):[];
    const minimum=debt.minimum_configured===true,hidden=collapsed.has(debt.debt_id),hasDetails=pending.length||minimum;
    const eye='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'+(hidden?'<path d="m3 3 18 18"/>':'')+'</svg>';
    const toggle=hasDetails?'<button type="button" class="installment-toggle" data-toggle-installments="'+esc(debt.debt_id)+'" aria-controls="debt-bills-'+esc(debt.debt_id)+'" aria-expanded="'+!hidden+'" aria-label="'+(hidden?'แสดง':'พับ')+'รายละเอียดหนี้ '+esc(debt.debt_name)+'">'+eye+'</button>':'';
    const detail=minimum?'<div class="minimum-monthly"><span>ขั้นต่ำที่ยังต้องจ่ายเดือนนี้</span><b>'+(debt.minimum_due_known?money(debt.due_amount):'ยังไม่ระบุ')+'</b>'
      +(debt.minimum_due_date?'<small>ครบกำหนด '+dateTH(debt.minimum_due_date)+'</small>':'')+'</div>'
      :'<div class="installment-bills">'+pending.map(row=>'<div><span>'+dateTH(row.due_date)+'</span><b>'+money(row.remaining_amount)+'</b><button class="secondary" data-pay-installment="'+esc(debt.debt_id)+'" data-month="'+row.due_month+'">ชำระ</button></div>').join('')+'</div>';
    return `<article class="debt-item installment-card">
      <div class="installment-card-head">${logo(debt.debt_name)}<strong>${esc(debt.debt_name)}</strong>${toggle}<button class="debt-rename" data-debt="${esc(debt.debt_id)}" data-action="rename" aria-label="แก้ชื่อ ${esc(debt.debt_name)}">แก้ชื่อ</button></div>
      <div class="installment-card-total"><span>${minimum?'ยอดหนี้คงเหลือ':debt.schedule_configured?'ยอดผ่อนที่ยังต้องจ่าย':'ยอดตามข้อมูลเดิม'}</span><b>${money(debt.balance)}</b>
      ${minimum?'<small class="debt-balance-basis '+(debt.balance_is_estimated?'is-estimated':'')+'">'+(debt.balance_is_estimated?'ยอดประมาณการ · รอปรับตามแอป':'ยอดตามแอป · '+dateTH(debt.balance_updated_at))+'</small>':''}</div>
      ${!debt.schedule_configured&&!minimum?'<p class="installment-setup">เลือกรูปแบบชำระและอัปเดตยอดตามแอป</p>':''}
      ${hasDetails?'<div id="debt-bills-'+esc(debt.debt_id)+'"'+(hidden?' hidden':'')+'>'+detail+'</div>':''}
      <div class="inline-actions ${minimum?'minimum-actions':''}">${minimum?'<button class="primary" data-pay-installment="'+esc(debt.debt_id)+'">ชำระหนี้</button>':''}<button class="${minimum?'secondary':'primary'}" data-edit-installments="${esc(debt.debt_id)}">${minimum?'อัปเดตยอดหนี้ / ขั้นต่ำ':'ตารางผ่อน / ยืมเพิ่ม'}</button></div>
      ${historyHtml(debt)}
    </article>`;
  }
  renderDebts=function(items){
    $('debtTotal').textContent=money(items.reduce((sum,item)=>sum+Number(item.balance),0));
    const currentMonth=BOOT.today.slice(0,7);
    const nextMonth=new Date(Date.UTC(Number(currentMonth.slice(0,4)),Number(currentMonth.slice(5,7)),1)).toISOString().slice(0,7);
    const currentDue=items.reduce((sum,item)=>sum+Math.round(Number(item.due_amount||0)*100),0);
    const nextDue=items.reduce((sum,item)=>sum+Math.round(Number(item.next_due_amount||0)*100),0);
    for(const [id,cents] of [['debtDueTotal',currentDue],['debtNextDueTotal',nextDue]]){
      $(id).textContent=money(cents/100);$(id).classList.toggle('has-due',cents>0);
    }
    $('debtDueMonth').textContent=monthName(currentMonth);
    $('debtNextDueMonth').textContent=monthName(nextMonth);
    const missing=items.filter(item=>item.next_due_known===false).length;
    $('debtNextDueCaption').hidden=missing===0;
    $('debtNextDueCaption').textContent=missing?'ยังไม่รวมยอดเดือนหน้าที่ยังไม่ระบุ '+missing+' ราย':'';
    const overdueCents=items.filter(debt=>debt.schedule_configured)
      .flatMap(debt=>debt.installments||[]).filter(installment=>installment.due_month<currentMonth)
      .reduce((sum,installment)=>sum+Math.round(Number(installment.remaining_amount||0)*100),0);
    $('debtOverdueCaption').hidden=overdueCents===0;
    $('debtOverdueCaption').textContent=overdueCents>0?'รวมยอดค้างเดือนก่อน '+(overdueCents/100).toLocaleString('th-TH',{minimumFractionDigits:2,maximumFractionDigits:2})+' บาท':'';
    $('debtPlanWarning').classList.add('hidden');
    const active=items.filter(debt=>!isComplete(debt));
    $('debtList').innerHTML=active.length?active.map(card).join(''):'<div class="empty">ไม่มีหนี้คงเหลือ<br>ประวัติยังอยู่ในรายชื่อเจ้าหนี้</div>';
    const estimated=items.some(debt=>debt.minimum_configured&&debt.balance_is_estimated);
    $('debtTotal').parentElement.querySelector('small').textContent=estimated?'รวมยอดประมาณการ':'ยอดที่ยังต้องชำระ';
    const caption=$('debt')?.parentElement.querySelector('small');if(caption)caption.textContent=estimated?'รวมยอดประมาณการ':'ยอดที่ยังต้องจ่าย';
  };
  $('debtList').addEventListener('click',event=>{
    const toggle=event.target.closest('[data-toggle-installments]');
    if(toggle){
      const id=toggle.dataset.toggleInstallments;
      if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);
      try{localStorage.setItem('finance-debt-collapsed',JSON.stringify([...collapsed]));}catch{}
      renderDebts(BOOT.debts);$('debtList').querySelector('[data-toggle-installments="'+CSS.escape(id)+'"]')?.focus();return;
    }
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
  $('debtDueTotal').parentElement.querySelector('span').textContent='ยอดที่ต้องจ่ายเดือนนี้';
  $('pageDebt').querySelector('.page-heading p').textContent='ค่างวดรายเดือนและประวัติการชำระ';
  if(BOOT?.debts)renderDebts(BOOT.debts);
})();
