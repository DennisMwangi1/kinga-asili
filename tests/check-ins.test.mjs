import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTs} from './load.mjs';
const {orderShots,checkInDays,addDays,suggestedCheckIn,checkInState,dueCheckIns,checkInMessage,whatsappLink}=await loadTs('../lib/check-ins.ts');
const {availableCreationActions,isParked}=await loadTs('../lib/workspace-navigation.ts');
const products=[{id:'s60',volume_ml:60},{id:'s120',volume_ml:120},{id:'s450',volume_ml:450}];
const line=(product_id,quantity)=>({product_id,quantity,unit_price:1});
test('a 450 ml bottle is seven shots and is checked in on day 4, matching kinga_check_in_days',()=>{
 assert.equal(orderShots([line('s450',1)],products),7);
 for(const [lines,days] of [[[line('s450',1)],4],[[line('s120',2)],2],[[line('s60',10)],6],[[line('s450',2)],8],[[line('s450',1),line('s60',4)],7],[[line('s60',1)],1],[[line('s60',7)],4]])
  assert.equal(checkInDays(orderShots(lines,products)),days,JSON.stringify(lines));
 assert.equal(checkInDays(0),1);
 assert.equal(orderShots([line('unknown',3)],products),0);
});
test('check-in dates add whole days across month and year ends',()=>{
 assert.equal(addDays('2026-11-30',4),'2026-12-04');
 assert.equal(addDays('2026-12-30',2),'2027-01-01');
 assert.equal(suggestedCheckIn([line('s450',1)],products,'2026-11-28'),'2026-12-02');
});
test('check-in state and the due list follow delivery and completion',()=>{
 const today='2026-11-30';
 const order=(check_in_date,extra={})=>({id:check_in_date,status:'delivered',check_in_date,checked_in_at:null,customer_name:'Amina Hassan',...extra});
 assert.equal(checkInState(order('2026-11-29'),today),'overdue');
 assert.equal(checkInState(order(today),today),'today');
 assert.equal(checkInState(order('2026-12-02'),today),'upcoming');
 assert.equal(checkInState(order(today,{checked_in_at:'2026-11-30T09:00:00Z'}),today),'done');
 assert.equal(checkInState(order(today,{status:'requested'}),today),'none');
 assert.equal(checkInState(order(null),today),'none');
 const orders=[order('2026-12-02'),order(today),order('2026-11-28'),order('2026-11-29',{checked_in_at:'x'}),order(null)];
 assert.deepEqual(dueCheckIns(orders,today).map(o=>o.check_in_date),['2026-11-28',today]);
 assert.deepEqual(dueCheckIns(orders,today,7).map(o=>o.check_in_date),['2026-11-28',today,'2026-12-02']);
});
test('WhatsApp check-in links use the international number and a friendly opener',()=>{
 assert.match(checkInMessage({customer_name:'  Amina Hassan'}),/^Hi Amina, it's Kinga Asili\./);
 assert.equal(whatsappLink('0712345678'),'https://wa.me/254712345678');
 assert.match(whatsappLink('254712345678','Hi there'),/^https:\/\/wa\.me\/254712345678\?text=Hi%20there$/);
});
test('stock, production, purchases and the weekly review are parked except for the stock keeper',()=>{
 for(const name of ['Production','Inventory','Purchases & Expenses','Reports']){assert.equal(isParked('admin',name),true);assert.equal(isParked('stock_keeper',name),false);}
 for(const name of ['Overview','Orders','Check-ins','Customers','Settings'])assert.equal(isParked('admin',name),false);
 assert.deepEqual(availableCreationActions('admin').map(a=>a.id),['order','customer','product','bundle']);
 assert.deepEqual(availableCreationActions('cashier').map(a=>a.id),['order','customer']);
});
