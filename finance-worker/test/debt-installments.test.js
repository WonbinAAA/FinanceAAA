import test from 'node:test';
import assert from 'node:assert/strict';
import {executeFinance,debtReview} from '../src/finance.js';
import {createLegacyEngine} from '../src/legacy-engine.js';
import {emptySnapshot} from '../src/schema.js';
import {prepareImport,reconciliation} from '../src/migration.js';
import {fixture,options,testDb} from './helpers.js';
import {commitSnapshot,loadSnapshot} from '../src/storage.js';

const bills=[['2027-01-01','1979.37'],['2027-02-01','1979.37'],['2027-03-01','1979.37'],['2027-04-01','1964.45']]
  .map(([due_date,amount])=>({due_date,amount}));
function ledger(initial=fixture()) {
  let snapshot=initial;
  const opts=options();
  return {get snapshot(){return snapshot;},
    call(method,input){const output=executeFinance(snapshot,method,input===undefined?[]:[input],opts);snapshot=output.snapshot;return output.result;},
    debts(){return createLegacyEngine(snapshot,opts).api.getDebts();},
    cash(){return createLegacyEngine(snapshot,opts).api.getDashboard().real_cash;}};
}
function setup(installments=bills) {
  const book=ledger();
  const id=book.call('saveDebtSchedule',{debt_name:'เจ้าหนี้ตารางจำลอง',installments}).id;
  return {book,id};
}
const payment=(book,id,extra={})=>{
  const plan=book.debts().find(row=>row.debt_id===id).installments.find(row=>!row.completed);
  return {debt_id:id,plan_id:plan.plan_id,due_month:plan.due_month,amount:plan.remaining_amount,
    transaction_date:'2026-11-03',account_id:'ACC1',...extra};
};
const replace=(book,id,installments,extra={})=>book.call('saveDebtSchedule',{
  debt_id:id,expected_version:book.debts().find(row=>row.debt_id===id).schedule_version,installments,...extra});

test('app schedule totals exact cents without changing cash or inventing components',()=>{
  const {book}=setup();
  const debt=book.debts()[0];
  assert.equal(debt.balance,7902.56);assert.equal(debt.due_amount,0);
  assert.equal(debt.installments.length,4);assert.equal(debt.schedule_configured,true);
  assert.equal(book.cash(),10000.01);assert.equal(book.snapshot.tables['รายการเงิน'].rows.length,0);
  assert.equal(book.snapshot.tables['รายการหนี้'].rows.length,0);
  assert.equal(debtReview(book.snapshot).status,'REPAYMENT_AMOUNTS_RECORDED');
});

test('early payment uses chosen due month, partial payment cuts cash once and VOID restores both',()=>{
  const {book,id}=setup();
  const paid=book.call('payDebtInstallment',payment(book,id,{amount:'1000.01'}));
  let debt=book.debts()[0];
  assert.equal(book.cash(),9000);assert.equal(debt.balance,6902.55);
  assert.equal(debt.installments[0].remaining_amount,979.36);
  assert.equal(debt.installments[1].remaining_amount,1979.37);
  const item=book.snapshot.tables['รายการหนี้'].rows[0];
  assert.equal(item.due_month,'2027-01');assert.equal(item.transaction_type,'INSTALLMENT_PAYMENT');
  assert.equal(item.principal_amount,'');assert.equal(debt.payment_history[0].transaction_id,paid.id);
  book.call('voidTransaction',paid.id);
  debt=book.debts()[0];
  assert.equal(book.cash(),10000.01);assert.equal(debt.balance,7902.56);
  assert.equal(debt.payment_history[0].status,'VOID');
});

test('latest app schedule uses remaining amounts, retains versions and restores a later-VOID payment',()=>{
  const {book,id}=setup();
  const paid=book.call('payDebtInstallment',payment(book,id,{amount:500}));
  const oldIds=book.snapshot.tables['แผนชำระหนี้'].rows.map(row=>row.plan_id);
  replace(book,id,[{due_date:'2027-01-03',amount:'1800.25'},{due_date:'2027-02-01',amount:'500'}]);
  assert.equal(book.debts()[0].balance,2300.25);assert.equal(book.cash(),9500.01);
  assert.ok(oldIds.every(id=>book.snapshot.tables['แผนชำระหนี้'].rows.some(row=>row.plan_id===id&&row.status==='VOID')));
  book.call('voidTransaction',paid.id);
  assert.equal(book.debts()[0].balance,2800.25);assert.equal(book.cash(),10000.01);
});

test('fully paid creditor retains history and can take new borrowing on same creditor ID',()=>{
  const {book,id}=setup([{due_date:'2026-11-03',amount:'10.01'}]);
  book.call('payDebtInstallment',payment(book,id));
  assert.equal(book.debts()[0].balance,0);assert.equal(book.debts()[0].installments[0].completed,true);
  replace(book,id,[{due_date:'2026-12-03',amount:'100'}]);
  const debt=book.debts()[0];
  assert.equal(debt.debt_id,id);assert.equal(debt.balance,100);assert.equal(debt.installments.length,2);
  assert.equal(debt.payment_history.length,1);assert.equal(book.cash(),9990);
  assert.equal(book.snapshot.tables['หนี้สิน'].rows.length,1);
});

test('legacy balances and IDs remain unchanged until owner saves schedule; unverified debt then pays without splits',()=>{
  const original=fixture();
  original.tables['หนี้สิน'].rows.push({_row:3,debt_id:'OLD',debt_name:'เก่าจำลอง',opening_balance:1000,status:'ACTIVE',due_day:31});
  original.tables['รายการหนี้'].rows.push({_row:3,debt_transaction_id:'OLD-PAY',debt_id:'OLD',transaction_type:'PAYMENT',
    transaction_date:'2026-10-01',amount:100,status:'ACTIVE',created_at:'2026-10-01T10:00:00'});
  const oldDebt=structuredClone(original.tables['หนี้สิน'].rows),oldPayments=structuredClone(original.tables['รายการหนี้'].rows);
  const book=ledger(original);
  assert.equal(book.debts()[0].balance,900);assert.equal(book.debts()[0].schedule_configured,false);
  replace(book,'OLD',[{due_date:'2026-11-30',amount:'300'},{due_date:'2026-12-31',amount:'650'}]);
  assert.equal(book.cash(),10000.01);assert.equal(book.debts()[0].balance,950);
  book.call('payDebtInstallment',payment(book,'OLD',{amount:100}));
  assert.equal(book.debts()[0].balance,850);assert.equal(book.cash(),9900.01);
  assert.equal(original.tables['หนี้สิน'].rows[0].debt_id,oldDebt[0].debt_id);
  assert.deepEqual(original.tables['รายการหนี้'].rows,oldPayments);
  assert.equal(book.snapshot.tables['รายการหนี้'].rows[0].debt_transaction_id,'OLD-PAY');
});

test('bad amounts/dates/duplicate months/invalid accounts and overpayment fail without changing snapshot',()=>{
  const {book,id}=setup();
  const before=structuredClone(book.snapshot);
  for(const extra of [{amount:'1979.38'},{amount:'0'},{amount:'-1'},{amount:'1.001'},{account_id:'MISSING'},
    {transaction_date:''},{transaction_date:'2026-02-30'},{plan_id:'stale'}]){
    assert.throws(()=>book.call('payDebtInstallment',payment(book,id,extra)));
    assert.deepEqual(book.snapshot,before);
  }
  for(const installments of [[{due_date:'',amount:1}],[{due_date:'2026-02-30',amount:1}],
    [{due_date:'2027-01-01',amount:1},{due_date:'2027-01-30',amount:2}],
    [{due_date:'2027-01-01',amount:-1}],[{due_date:'2027-01-01',amount:''}]]){
    assert.throws(()=>replace(book,id,installments));assert.deepEqual(book.snapshot,before);
  }
  assert.throws(()=>book.call('payDebt',{debt_id:id}),/ยังไม่เปิดใช้|ตารางค่างวด/);
});

test('editor version detects payments, payment VOID and replaced schedule; stale payment plan rejected',()=>{
  const {book,id}=setup(),debt=book.debts()[0],oldPayment=payment(book,id),oldVersion=debt.schedule_version;
  const paid=book.call('payDebtInstallment',{...oldPayment,amount:100});
  assert.throws(()=>replace(book,id,bills,{expected_version:oldVersion}),/เปลี่ยนแล้ว/);
  const afterPay=book.debts()[0].schedule_version;
  book.call('voidTransaction',paid.id);
  assert.throws(()=>replace(book,id,bills,{expected_version:afterPay}),/เปลี่ยนแล้ว/);
  replace(book,id,bills);
  assert.throws(()=>book.call('payDebtInstallment',oldPayment),/งวดนี้เปลี่ยนแล้ว/);
});

test('schedule fields, cash and history round trip through export/import',async()=>{
  const {book,id}=setup();book.call('payDebtInstallment',payment(book,id,{amount:'123.45'}));
  const plan=await prepareImport(emptySnapshot(),{format:'finance-sheets-v1',time_zone:'Asia/Bangkok',
    tables:book.snapshot.tables,expected:reconciliation(book.snapshot)});
  assert.equal(plan.ok,true);
  const imported=createLegacyEngine(plan.snapshot,options()).api;
  assert.equal(imported.getDebts()[0].balance,7779.11);assert.equal(imported.getDashboard().real_cash,9876.56);
  assert.equal(imported.getDebts()[0].installments[0].due_date,'2027-01-01');
});

test('VOID cannot silently restore a payment whose month was explicitly removed from latest schedule',()=>{
  const {book,id}=setup();const paid=book.call('payDebtInstallment',payment(book,id,{amount:100}));
  replace(book,id,bills.slice(1));const before=structuredClone(book.snapshot);
  assert.throws(()=>book.call('voidTransaction',paid.id),error=>error.code==='DEBT_SCHEDULE_CONFLICT');
  assert.deepEqual(book.snapshot,before);
});

test('D1 transaction rejects concurrent payment and rolls back cash, debt and audit together',async()=>{
  const {book,id}=setup(),db=testDb();
  await commitSnapshot(db,await loadSnapshot(db),book.snapshot,'seed-installment','seed',{});
  const base=await loadSnapshot(db);
  const a=executeFinance(base,'payDebtInstallment',[payment(book,id,{amount:100})]);
  const b=executeFinance(base,'payDebtInstallment',[payment(book,id,{amount:200})]);
  await commitSnapshot(db,base,a.snapshot,'installment-one','one',a.result);
  await assert.rejects(commitSnapshot(db,base,b.snapshot,'installment-two','two',b.result),error=>error.code==='REVISION_CONFLICT');
  const saved=createLegacyEngine(await loadSnapshot(db)).api;
  assert.equal(saved.getDashboard().real_cash,9900.01);assert.equal(saved.getDebts()[0].balance,7802.56);
  assert.equal(saved.getDebts()[0].payment_history.length,1);
});
