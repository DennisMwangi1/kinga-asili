import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=async path=>ts.transpileModule(await readFile(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const url=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const plansUrl=url(await compile('../lib/assistant/plans.ts'));
const {validateChanges,createPlanExecutor,allowedBotActions}=await import(plansUrl);
const domainUrl=url(await compile('../shared/domain.ts'));
const checkInsUrl=url(await compile('../lib/check-ins.ts'));
const kingaSource=(await compile('../lib/assistant/kinga.ts')).replaceAll("'./plans'",JSON.stringify(plansUrl)).replaceAll("'@/lib/domain'",JSON.stringify(domainUrl)).replaceAll("'@/lib/check-ins'",JSON.stringify(checkInsUrl));
const {signProposal,verifyProposal,assistantContext}=await import(url(kingaSource));
process.env.ASSISTANT_PROPOSAL_SECRET='isolated-assistant-plan-test-key';
const uuid=index=>'00000000-0000-4000-8000-'+String(index).padStart(12,'0');
/** Six check-ins logged in one message. */
const plan=()=>({action:'batch',summary:'Log six check-ins',data:{changes:Array.from({length:6},(_,i)=>({action:'check_in',summary:`Check-in ${i+1}`,data:{id:uuid(i+1),outcome:'not_yet',note:'Still has some left'}}))}});

test('the assistant only offers MVP actions: orders, customers, deliveries, check-ins, payments and cancellation',()=>{
 assert.deepEqual(allowedBotActions('admin'),['save_order','save_customer','deliver_order','check_in','record_payment','transition_order']);
 assert.deepEqual(allowedBotActions('sales'),['save_order','save_customer','deliver_order','check_in','transition_order']);
 assert.deepEqual(allowedBotActions('stock_keeper'),[]);
 for(const action of ['save_batch','post_batch','save_purchase','post_purchase','save_material','hold_lot'])
  assert.throws(()=>validateChanges({action,summary:'Parked',data:{}},'admin'),/outside your role/);
});
test('check-ins and deliveries are validated before signing',()=>{
 assert.throws(()=>validateChanges({action:'check_in',summary:'x',data:{id:uuid(1),outcome:'maybe'}},'admin'),/how the check-in went/);
 assert.throws(()=>validateChanges({action:'check_in',summary:'x',data:{id:uuid(1),outcome:'reschedule'}},'admin'),/next check-in date/);
 assert.throws(()=>validateChanges({action:'check_in',summary:'x',data:{id:'ORD-1',outcome:'restock'}},'admin'),/valid order/);
 const [kept]=validateChanges({action:'check_in',summary:'x',data:{id:uuid(1),outcome:'restock',next_date:'2026-12-09'}},'sales');
 assert.equal(kept.data.next_date,undefined);assert.equal(kept.data.note,'');
 assert.equal(validateChanges({action:'check_in',summary:'x',data:{id:uuid(1),outcome:'reschedule',next_date:'2026-12-09'}},'sales')[0].data.next_date,'2026-12-09');
 assert.throws(()=>validateChanges({action:'deliver_order',summary:'x',data:{id:uuid(1),delivered_on:'1 Dec'}},'admin'),/YYYY-MM-DD/);
 assert.equal(validateChanges({action:'deliver_order',summary:'x',data:{id:uuid(1)}},'cashier').length,1);
 assert.throws(()=>validateChanges({action:'transition_order',summary:'x',data:{id:uuid(1),status:'dispatched'}},'admin'),/only cancel/);
});
test('a restock check-in and its new order go through as one group',()=>{
 const group={action:'batch',summary:'Restock',data:{changes:[{action:'check_in',summary:'Wants more',data:{id:uuid(1),outcome:'restock',note:'Loves GLT'}},{action:'save_order',summary:'Reorder',data:{customer_name:'Amina Hassan',lines:[]}}]}};
 assert.equal(validateChanges(group,'sales').length,2);
});
test('the assistant context carries check-ins due and suggested days, and leaves out stock',()=>{
 const products=[{id:'s450',name:'GLT 450',blend:'GLT',volume_ml:450,price:1500,price_confirmed:true,active:true}];
 const order=(id,extra)=>({id,reference:id,customer_name:'Amina Hassan',phone:'0712345678',location:'Kilimani',notes:'',lines:[{product_id:'s450',quantity:1,unit_price:1500}],status:'delivered',total:1500,paid:0,delivery_fee:0,discount:0,delivery_date:'2020-01-01',created_at:'2020-01-01T08:00:00Z',delivered_on:'2020-01-01',check_in_date:'2020-01-05',checked_in_at:null,...extra});
 const context=assistantContext({role:'admin',products,orders:[order('A',{}),order('B',{checked_in_at:'2020-01-05T08:00:00Z'}),order('C',{status:'requested',delivered_on:null,check_in_date:null})],customers:[],payments:[],batches:[{}],lots:[{}],materials:[{}],purchases:[{}]});
 assert.deepEqual(context.checkInsDue.map(o=>o.id),['A']);
 assert.equal(context.orders[0].shots,7);assert.equal(context.orders[0].suggested_check_in_days,4);assert.equal(context.orders[0].check_in,'overdue');
 assert.equal(context.orders[2].status,'to deliver');assert.equal(context.thisWeek.ordersToDeliver,1);assert.equal(context.thisWeek.outstanding,4500);
 for(const key of ['batches','batchStock','materials','purchases'])assert.equal(key in context,false);
});
test('every member of a group is role-checked before signing',()=>{
 const payment={action:'batch',summary:'Mixed access',data:{changes:[{action:'save_customer',summary:'Customer',data:{name:'Customer'}},{action:'record_payment',summary:'Pay',data:{order_id:uuid(1),amount:100,method:'Cash',reference:''}}]}};
 assert.throws(()=>signProposal('sales-user','sales',payment),/outside your role/);
 assert.equal(validateChanges(plan(),'cashier').length,6);
 assert.throws(()=>validateChanges({action:'batch',summary:'empty',data:{changes:[]}},'admin'),/1 to 50/);
});
test('signed groups bind all records to the user and reject tampering and expiry',()=>{
 const signed=signProposal('owner','admin',plan());assert.equal(verifyProposal(signed.token,'owner','admin').data.changes.length,6);
 assert.throws(()=>verifyProposal(signed.token,'other-owner','admin'),/outside your role/);
 const [encoded,signature]=signed.token.split('.');const payload=JSON.parse(Buffer.from(encoded,'base64url'));
 payload.data.changes[0].data.outcome='restock';
 assert.throws(()=>verifyProposal(Buffer.from(JSON.stringify(payload)).toString('base64url')+'.'+signature,'owner','admin'),/changed/);
 payload.expires=Date.now()-1;const expired=Buffer.from(JSON.stringify(payload)).toString('base64url');
 assert.throws(()=>verifyProposal(expired+'.'+createHmac('sha256',process.env.ASSISTANT_PROPOSAL_SECRET).update(expired).digest('base64url'),'owner','admin'),/expired/);
});
test('one confirmation completes six operations with an exact result for each',async()=>{
 const execute=createPlanExecutor(),changes=validateChanges(plan(),'admin'),seen=[];
 const result=await execute('owner:plan',Date.now()+60000,changes,async change=>{seen.push(change.data.id);return {status:'saved',recordId:change.data.id};});
 assert.equal(seen.length,6);assert.equal(result.status,'complete');assert.equal(result.total,6);assert.equal(result.saved,6);assert.equal(result.failed,0);assert.match(result.message,/6 of 6/);
});
test('partial failures are visible, other entries run, and retry only repeats the failed entry',async()=>{
 const execute=createPlanExecutor(),changes=validateChanges(plan(),'admin'),calls=Array(6).fill(0);
 const run=async(change,index)=>{calls[index]++;if(index===2&&calls[index]===1)throw Error('Check-in could not be saved');return {status:'saved'};};
 const first=await execute('partial',Date.now()+60000,changes,run);assert.equal(first.status,'partial');assert.equal(first.saved,5);assert.equal(first.failed,1);assert.equal(first.items[2].error,'Check-in could not be saved');
 const retried=await execute('partial',Date.now()+60000,changes,run);assert.equal(retried.status,'complete');assert.deepEqual(calls,[1,1,2,1,1,1]);
});
test('duplicate concurrent submissions share execution and do not double-apply',async()=>{
 const execute=createPlanExecutor(),changes=validateChanges(plan(),'admin');let calls=0;let release;
 const pause=new Promise(resolve=>{release=resolve;});
 const run=async()=>{calls++;await pause;return {status:'saved'};};
 const first=execute('same',Date.now()+60000,changes,run),second=execute('same',Date.now()+60000,changes,run);release();
 const results=await Promise.all([first,second]);assert.equal(calls,6);assert.deepEqual(results[0],results[1]);
 await execute('same',Date.now()+60000,changes,run);assert.equal(calls,6);
});
test('already-applied changes count as completed without another write',async()=>{
 const result=await createPlanExecutor()('already',Date.now()+60000,validateChanges(plan(),'admin'),async(_,index)=>({status:index===0?'already_applied':'saved'}));
 assert.equal(result.total,6);assert.equal(result.saved,5);assert.equal(result.alreadyApplied,1);assert.equal(result.status,'complete');
});
test('duplicate check-ins for one order are rejected and orders receive stable signed idempotency keys',()=>{
 const group=plan();group.data.changes[1].data.id=group.data.changes[0].data.id;
 assert.throws(()=>validateChanges(group,'admin'),/more than once/);
 const proposal=signProposal('owner','admin',{action:'batch',summary:'Two requests',data:{changes:[{action:'save_order',summary:'First',data:{}},{action:'save_order',summary:'Second',data:{}}]}});
 const signed=verifyProposal(proposal.token,'owner','admin');assert.notEqual(signed.data.changes[0].data.idempotency_key,signed.data.changes[1].data.idempotency_key);
 assert.equal(verifyProposal(proposal.token,'owner','admin').data.changes[0].data.idempotency_key,signed.data.changes[0].data.idempotency_key);
});

// Exercise the actual HTTP handler with an isolated database adapter and model stub; never call Supabase or Bedrock.
const dbStub=url('export function requestDatabase(){return globalThis.__kingaPlanHttp.db;}');
const bedrockStub=url('export function createBedrockClient(){return {messages:{create:async input=>{if(!globalThis.__kingaModel)throw Error("Unexpected model call");return globalThis.__kingaModel(input);}}};}');
const routeSource=(await compile('../app/api/assistant/route.ts'))
 .replaceAll("'@/lib/operation-errors'",JSON.stringify(url(await compile('../lib/operation-errors.ts'))))
 .replaceAll("'@/lib/supabase'",JSON.stringify(dbStub))
 .replaceAll("'@/lib/assistant/bedrock'",JSON.stringify(bedrockStub))
 .replaceAll("'@/lib/assistant/kinga'",JSON.stringify(url(kingaSource)))
 .replaceAll("'@/lib/assistant/plans'",JSON.stringify(plansUrl));
const {POST}=await import(url(routeSource));
const product={id:'s450',name:'GLT 450',blend:'GLT',volume_ml:450,price:1500,price_confirmed:true,active:true};
const delivered=i=>({id:uuid(i),reference:'ORD-'+i,customer_name:'Customer '+i,phone:'0712345678',location:'Kilimani',notes:'',lines:[{product_id:'s450',quantity:1,unit_price:1500}],status:'delivered',total:1500,paid:1500,delivery_fee:0,discount:0,delivery_date:'2020-01-01',created_at:'2020-01-01T08:00:00Z',delivered_on:'2020-01-01',check_in_date:'2020-01-05',checked_in_at:null});
function fixture(role='admin'){
 const state={writes:[],fail:null,role,prompt:null};
 const db={auth:{getUser:async()=>({data:{user:{id:'owner'}}})},from(){return {select(){return this;},eq(){return this;},single:async()=>({data:{role:state.role}})};},
 async rpc(name,{p_data}={}){
  if(name==='kinga_snapshot')return {data:{role,products:[product],orders:Array.from({length:6},(_,i)=>delivered(i+1)),batches:[],purchases:[],materials:[],payments:[],customers:[],profiles:[],reviews:[],bundles:[],audit:[],lots:[]}};
  if(name!=='kinga_check_in')throw Error('Unexpected write '+name);
  state.writes.push(p_data.id);
  if(state.fail===p_data.id)return {error:{message:'This order is temporarily blocked'}};
  return {data:p_data.id};
 }};
 globalThis.__kingaPlanHttp={db};
 globalThis.__kingaModel=async input=>{state.prompt=input;return {content:[{type:'text',text:'Here are the six check-ins.'},{type:'tool_use',name:'prepare_changes',input:plan().data}]};};
 return state;
}
const post=body=>POST(new Request('http://kinga.test/api/assistant',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));
const withModel=async run=>{
 const prior=[process.env.ASSISTANT_MODEL,process.env.AWS_REGION];process.env.ASSISTANT_MODEL='isolated-test-model';process.env.AWS_REGION='test-region';
 try{await run();}finally{delete globalThis.__kingaModel;for(const [key,value] of [['ASSISTANT_MODEL',prior[0]],['AWS_REGION',prior[1]]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
};
test('the model is told about check-ins and sees which are due, not stock or production',()=>withModel(async()=>{
 const state=fixture();await post({message:'Who should I check in with today?',approvalMode:'manual'});
 assert.match(state.prompt.system,/450 ml = 7/);assert.match(state.prompt.system,/check_in: id/);assert.match(state.prompt.system,/parked/);
 assert.match(state.prompt.system,/"checkInsDue":\[\{"id":"00000000-0000-4000-8000-000000000001"/);
 assert.doesNotMatch(state.prompt.system,/batchStock|save_batch|hold_lot|M-PESA message/);
 assert.deepEqual(state.prompt.tools[0].input_schema.properties.action.enum,['save_order','save_customer','deliver_order','check_in','record_payment','transition_order']);
}));
test('HTTP manual approval prepares six check-ins without writing, then one confirmation applies all',()=>withModel(async()=>{
 const state=fixture();const response=await post({message:'All six said not yet',approvalMode:'manual'});assert.equal(response.status,200);
 const prepared=await response.json();assert.equal(state.writes.length,0);assert.equal(prepared.proposal.data.changes.length,6);assert.equal(prepared.execution,undefined);
 const confirmed=await post({action:'execute',token:prepared.proposal.token});const applied=await confirmed.json();assert.equal(confirmed.status,200);assert.equal(applied.execution.saved,6);assert.equal(state.writes.length,6);
 await post({action:'execute',token:prepared.proposal.token});assert.equal(state.writes.length,6);
}));
test('HTTP auto-accept applies the whole group immediately and returns complete counts',()=>withModel(async()=>{
 const state=fixture();const response=await post({message:'All six said not yet',approvalMode:'auto'});const result=await response.json();
 assert.equal(response.status,200);assert.equal(result.execution.status,'complete');assert.equal(result.execution.total,6);assert.equal(state.writes.length,6);assert.match(result.message,/6 of 6/);
}));
test('HTTP auto-accept exposes a failed entry and manual retry only repeats that entry',()=>withModel(async()=>{
 const state=fixture();state.fail=uuid(3);
 const response=await post({message:'All six said not yet',approvalMode:'auto'});const first=await response.json();assert.equal(first.execution.status,'partial');assert.equal(first.execution.saved,5);assert.equal(first.execution.failed,1);
 state.fail=null;const retry=await post({action:'execute',token:first.proposal.token});const result=await retry.json();assert.equal(result.execution.status,'complete');assert.equal(state.writes.length,7);assert.equal(state.writes.at(-1),uuid(3));
}));
test('HTTP auto-accept cannot bypass role restrictions',()=>withModel(async()=>{
 const prior=process.env.ASSISTANT_ROLES;process.env.ASSISTANT_ROLES='admin,stock_keeper';
 try{const state=fixture('stock_keeper');const response=await post({message:'All six said not yet',approvalMode:'auto'});assert.equal(response.status,400);assert.match((await response.json()).error,/outside your role/);assert.equal(state.writes.length,0);}
 finally{if(prior===undefined)delete process.env.ASSISTANT_ROLES;else process.env.ASSISTANT_ROLES=prior;}
}));
