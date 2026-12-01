import test from 'node:test';
import assert from 'node:assert/strict';
import {executeFinance} from '../src/finance.js';
import {createLegacyEngine} from '../src/legacy-engine.js';
import {emptySnapshot} from '../src/schema.js';
import {prepareImport,reconciliation} from '../src/migration.js';
import {fixture,options} from './helpers.js';

function book(source=fixture()) {
  let snapshot=source;const opts=options();
  return {get snapshot(){return snapshot;},
    call(method,...args){const result=executeFinance(snapshot,method,args,opts);snapshot=result.snapshot;return result.result;},
    debt(){return createLegacyEngine(snapshot,opts).api.getDebts()[0];},
    cash(){return createLegacyEngine(snapshot,opts).api.getDashboard().real_cash;}};
}
function setup(extra={}) {
  const ledger=book();
  ledger.call('saveDebtMinimum',{debt_name:'เจ้าหนี้ขั้นต่ำจำลอง',balance:'10000',balance_date:'2026-10-31',
    minimum_amount:'1000',due_date:'2026-11-15',...extra});
  return ledger;
}
const pay=(ledger,extra={})=>ledger.call('payDebtMinimum',{debt_id:ledger.debt().debt_id,
  expected_version:ledger.debt().schedule_version,amount:'1000',transaction_date:'2026-11-03',due_month:'2026-11',account_id:'ACC1',...extra});
const report=(ledger,balance,extra={})=>ledger.call('saveDebtMinimum',{debt_id:ledger.debt().debt_id,
  expected_version:ledger.debt().schedule_version,balance,balance_date:'2026-11-03',...extra});

test('minimum setup records total and monthly minimum separately without cash or assumed components',()=>{
  const ledger=setup(),debt=ledger.debt();
  assert.equal(debt.balance,10000);assert.equal(debt.due_amount,1000);assert.equal(debt.minimum_due_known,true);
  assert.equal(debt.balance_is_estimated,false);assert.equal(debt.reported_balance,10000);assert.equal(debt.balance_updated_at,'2026-10-31');
  assert.equal(ledger.cash(),10000.01);assert.equal(ledger.snapshot.tables['รายการเงิน'].rows.length,0);
  assert.equal(debt.balance_breakdown,null);assert.equal(debt.schedule_configured,false);
});

test('payment subtracts actual cash once and leaves an explicitly estimated balance until app update',()=>{
  const ledger=setup();pay(ledger);
  assert.equal(ledger.cash(),9000.01);assert.equal(ledger.debt().balance,9000);
  assert.equal(ledger.debt().balance_is_estimated,true);assert.equal(ledger.debt().due_amount,0);
  report(ledger,'9400');
  assert.equal(ledger.debt().balance,9400);assert.equal(ledger.debt().balance_is_estimated,false);
  assert.equal(ledger.cash(),9000.01);assert.equal(ledger.debt().payment_history.length,1);
  assert.equal(ledger.snapshot.tables['รายการเงิน'].rows.length,1);
  const payment=ledger.snapshot.tables['รายการหนี้'].rows.find(row=>row.transaction_type==='MINIMUM_PAYMENT');
  assert.equal(payment.principal_amount,'');assert.equal(payment.interest_amount,'');
  assert.equal(ledger.debt().balance_history.length,2);
});

test('paying part or more than minimum is supported; missing monthly minimum does not block actual payment',()=>{
  const ledger=setup();pay(ledger,{amount:'200.01'});
  assert.equal(ledger.debt().due_amount,799.99);assert.equal(ledger.debt().balance,9799.99);
  pay(ledger,{amount:'1500'});assert.equal(ledger.debt().due_amount,0);assert.equal(ledger.debt().balance,8299.99);
  const unknown=setup({minimum_amount:''});assert.equal(unknown.debt().minimum_due_known,false);
  pay(unknown,{amount:20});assert.equal(unknown.debt().balance,9980);
});

test('next month carries last estimate and does not copy a previous minimum as a new obligation',()=>{
  const ledger=setup();pay(ledger);
  const next=createLegacyEngine(ledger.snapshot,{clock:()=>new Date('2026-12-03T10:00:00+07:00')}).api;
  const debt=next.getDebts()[0];assert.equal(debt.balance,9000);assert.equal(debt.balance_is_estimated,true);
  assert.equal(debt.minimum_due_known,false);assert.equal(debt.needs_due,true);assert.equal(debt.due_amount,0);
  report(ledger,'9500',{minimum_amount:500,due_date:'2026-12-15'});
  const updated=createLegacyEngine(ledger.snapshot,{clock:()=>new Date('2026-12-03T10:00:00+07:00')}).api.getDebts()[0];
  assert.equal(updated.due_amount,500);assert.equal(updated.balance,9500);
});

test('an older app balance still subtracts payments dated after that balance rather than confirming a stale total',()=>{
  const ledger=setup();pay(ledger);report(ledger,'10000',{balance_date:'2026-10-31'});
  assert.equal(ledger.debt().balance,9000);assert.equal(ledger.debt().balance_is_estimated,true);
  report(ledger,'9400');assert.equal(ledger.debt().balance,9400);assert.equal(ledger.debt().balance_is_estimated,false);
});

test('optional app balance on payment is atomic and VOID restores the preceding report and cash',()=>{
  const ledger=setup();const paid=pay(ledger,{remaining_balance:'9400'});
  assert.equal(ledger.debt().balance,9400);assert.equal(ledger.debt().balance_is_estimated,false);
  ledger.call('voidTransaction',paid.id,'ทดสอบยกเลิก');
  assert.equal(ledger.cash(),10000.01);assert.equal(ledger.debt().balance,10000);
  assert.equal(ledger.debt().balance_is_estimated,false);
  assert.equal(ledger.debt().balance_history.length,1);
});

test('VOID of a payment already covered by a later app update restores cash and marks adjusted debt provisional',()=>{
  const ledger=setup();const paid=pay(ledger);report(ledger,'9400');
  ledger.call('voidTransaction',paid.id,'ทดสอบยกเลิก');
  assert.equal(ledger.cash(),10000.01);assert.equal(ledger.debt().balance,10400);
  assert.equal(ledger.debt().balance_is_estimated,true);
});

test('estimated zero remains distinguishable from confirmed completion and can be corrected for charges',()=>{
  const ledger=setup({balance:'1000'});pay(ledger,{amount:'1100'});
  assert.equal(ledger.debt().balance,0);assert.equal(ledger.debt().balance_is_estimated,true);
  report(ledger,'50');assert.equal(ledger.debt().balance,50);assert.equal(ledger.debt().balance_is_estimated,false);
  pay(ledger,{amount:'50',remaining_balance:'0'});assert.equal(ledger.debt().balance,0);
  assert.equal(ledger.debt().balance_is_estimated,false);
  assert.equal(ledger.debt().due_amount,0);
  const closed=setup();report(closed,'0');assert.equal(closed.debt().due_amount,0);
});

test('invalid inputs, stale app edits, stale payments and old component methods cannot alter data',()=>{
  const ledger=setup();const version=ledger.debt().schedule_version;pay(ledger);
  const before=structuredClone(ledger.snapshot);
  for(const extra of [{amount:'0'},{amount:'-1'},{amount:'1.001'},{transaction_date:'2026-02-30'},
    {due_month:'2026-13'},{account_id:'MISSING'},{remaining_balance:'-1'},{expected_version:version}]){
    assert.throws(()=>pay(ledger,extra));assert.deepEqual(ledger.snapshot,before);
  }
  for(const [amount,extra] of [['-1',{}],['',{}],['10.001',{}],['9000',{balance_date:'2026-02-30'}],
    ['9000',{minimum_amount:'-1',due_date:'2026-11-03'}],['9000',{expected_version:version}]]){
    assert.throws(()=>report(ledger,amount,extra));assert.deepEqual(ledger.snapshot,before);
  }
  assert.throws(()=>ledger.call('adjustDebtBalance',{debt_id:ledger.debt().debt_id}),error=>error.code==='INSTALLMENT_SCHEDULE_REQUIRED');
});

test('switching repayment modes keeps IDs and payment history, without changing real cash',()=>{
  const ledger=setup();pay(ledger,{amount:100});
  const id=ledger.debt().debt_id,cash=ledger.cash();
  ledger.call('saveDebtSchedule',{debt_id:id,expected_version:ledger.debt().schedule_version,
    installments:[{due_date:'2026-11-15',amount:500},{due_date:'2026-12-15',amount:500}]});
  assert.equal(ledger.debt().balance,1000);assert.equal(ledger.debt().due_amount,500);
  assert.equal(ledger.debt().payment_history.length,1);assert.equal(ledger.cash(),cash);
  report(ledger,'1200');assert.equal(ledger.debt().balance,1200);assert.equal(ledger.cash(),cash);
  assert.equal(ledger.debt().debt_id,id);assert.equal(ledger.snapshot.tables['หนี้สิน'].rows.length,1);
});

test('confirmed zero and provisional balances survive export/import without losing old versions or payment links',async()=>{
  const ledger=setup();pay(ledger,{remaining_balance:'0'});
  const exported={format:'finance-sheets-v1',time_zone:'Asia/Bangkok',tables:ledger.snapshot.tables,expected:reconciliation(ledger.snapshot)};
  const result=await prepareImport(emptySnapshot(),exported);assert.equal(result.ok,true);
  const imported=createLegacyEngine(result.snapshot,options()).api.getDebts()[0];
  assert.equal(imported.balance,0);assert.equal(imported.balance_is_estimated,false);
  assert.equal(imported.payment_history.length,1);assert.equal(imported.balance_history.length,2);
});
