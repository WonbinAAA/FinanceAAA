import test from 'node:test';
import assert from 'node:assert/strict';
import {executeFinance} from '../src/finance.js';
import {createLegacyEngine} from '../src/legacy-engine.js';
import {fixture,options} from './helpers.js';

function ledger(day='2026-12-17'){
  let snapshot=fixture();
  const opts={...options(),clock:()=>new Date(day+'T10:00:00+07:00')};
  return {get snapshot(){return snapshot;},
    call(method,input){const output=executeFinance(snapshot,method,input===undefined?[]:[input],opts);snapshot=output.snapshot;return output.result;},
    debts(){return createLegacyEngine(snapshot,opts).api.getDebts();}};
}

test('next month includes only its remaining installments, preserving current arrears and early payments/VOID',()=>{
  const book=ledger(),id=book.call('saveDebtSchedule',{debt_name:'ผ่อนจำลอง',installments:[
    {due_date:'2026-11-01',amount:400},{due_date:'2026-12-01',amount:300},
    {due_date:'2027-01-01',amount:500.01},{due_date:'2027-02-01',amount:600},
  ]}).id;
  let debt=book.debts()[0];
  assert.equal(debt.due_amount,700);assert.equal(debt.next_due_amount,500.01);
  assert.equal(debt.next_due_month,'2027-01');assert.equal(debt.next_due_known,true);
  const paid=book.call('payDebtInstallment',{debt_id:id,plan_id:debt.installments[2].plan_id,
    due_month:'2027-01',amount:200,transaction_date:'2026-12-17',account_id:'ACC1'});
  debt=book.debts()[0];assert.equal(debt.next_due_amount,300.01);assert.equal(debt.due_amount,700);
  book.call('voidTransaction',paid.id);
  assert.equal(book.debts()[0].next_due_amount,500.01);
  debt=book.debts()[0];
  book.call('saveDebtSchedule',{debt_id:id,expected_version:debt.schedule_version,
    installments:[{due_date:'2027-02-01',amount:800}]});
  assert.equal(book.debts()[0].next_due_amount,0);assert.equal(book.debts()[0].next_due_known,true);
});

test('future minimum uses its latest recorded remaining amount and payment baseline without repeating current minimum',()=>{
  const book=ledger(),id=book.call('saveDebtMinimum',{debt_name:'ขั้นต่ำจำลอง',balance:10000,
    minimum_amount:300,due_date:'2026-12-25'}).id;
  let debt=book.debts()[0];
  assert.equal(debt.next_due_amount,0);assert.equal(debt.next_due_known,false);
  const update=amount=>book.call('saveDebtMinimum',{debt_id:id,expected_version:book.debts()[0].schedule_version,
    balance:10000,minimum_amount:amount,due_date:'2027-01-25'});
  update(900);
  debt=book.debts()[0];assert.equal(debt.due_amount,300);assert.equal(debt.next_due_amount,900);
  book.call('payDebtMinimum',{debt_id:id,expected_version:debt.schedule_version,amount:200,
    due_month:'2027-01',transaction_date:'2026-12-17',account_id:'ACC1'});
  assert.equal(book.debts()[0].next_due_amount,700);assert.equal(book.debts()[0].due_amount,300);
  update(650);assert.equal(book.debts()[0].next_due_amount,650);
  debt=book.debts()[0];
  const paid=book.call('payDebtMinimum',{debt_id:id,expected_version:debt.schedule_version,amount:100,
    due_month:'2027-01',transaction_date:'2026-12-17',account_id:'ACC1'});
  assert.equal(book.debts()[0].next_due_amount,550);
  book.call('voidTransaction',paid.id);assert.equal(book.debts()[0].next_due_amount,650);
});

test('unrecorded next minimum stays unknown, while confirmed settled debt is a known zero',()=>{
  const book=ledger(),id=book.call('saveDebtMinimum',{debt_name:'ขั้นต่ำไม่ระบุ',balance:1000,
    minimum_amount:200,due_date:'2026-12-20'}).id;
  assert.equal(book.debts()[0].next_due_amount,0);assert.equal(book.debts()[0].next_due_known,false);
  book.call('saveDebtMinimum',{debt_id:id,expected_version:book.debts()[0].schedule_version,balance:0});
  assert.equal(book.debts()[0].next_due_amount,0);assert.equal(book.debts()[0].next_due_known,true);
});

test('next-month reads handle February and do not mutate ledger data or synthesize a legacy default bill',()=>{
  const book=ledger('2028-02-29');
  book.snapshot.tables['หนี้สิน'].rows.push({_row:3,debt_id:'LEGACY',debt_name:'เก่าจำลอง',
    opening_balance:5000,due_amount:750,status:'ACTIVE',due_day:31,payment_tracking:''});
  const before=structuredClone(book.snapshot),debt=book.debts()[0];
  assert.equal(debt.next_due_month,'2028-03');assert.equal(debt.next_due_amount,0);assert.equal(debt.next_due_known,false);
  book.snapshot.tables['แผนชำระหนี้'].rows.push({_row:3,plan_id:'NEXT',debt_id:'LEGACY',
    due_month:'2028-03',amount:600.01,paid_at_setting:0,status:'ACTIVE',created_at:'2028-02-29'});
  const withPlan=structuredClone(book.snapshot);
  assert.equal(book.debts()[0].next_due_amount,600.01);assert.equal(book.debts()[0].next_due_known,true);
  assert.deepEqual(book.snapshot,withPlan);
  book.snapshot.tables['แผนชำระหนี้'].rows=[];
  assert.deepEqual(book.snapshot,before);
});
