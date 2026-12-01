import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
import type {Snapshot,Role} from '@/lib/domain';
import {eatDate} from '@/lib/domain';
import {checkInState,dueCheckIns,orderShots,checkInDays} from '@/lib/check-ins';
import type {Proposal,ProposalChange} from './types';
import {allowedBotActions,validateChanges} from './plans';
export {allowedBotActions} from './plans';
export function signProposal(user:string,role:Role,input:ProposalChange):Proposal{
 const changes=validateChanges(input,role);
 const secret=process.env.ASSISTANT_PROPOSAL_SECRET;if(!secret)throw Error('Assistant proposal signing is not configured.');
 const id=randomUUID();
 const prepared=changes.map(change=>({...change,data:change.action==='save_order'?{...change.data,idempotency_key:randomUUID()}:change.data}));
 const action=input.action==='batch'?'batch':prepared[0].action;
 const data=action==='batch'?{changes:prepared}:prepared[0].data;
 const payload=Buffer.from(JSON.stringify({user,id,action,data,summary:input.summary,expires:Date.now()+10*60*1000})).toString('base64url');
 const signature=createHmac('sha256',secret).update(payload).digest('base64url');
 return {action,data,summary:input.summary,token:payload+'.'+signature};
}
export function verifyProposal(token:string,user:string,role:Role){
 const secret=process.env.ASSISTANT_PROPOSAL_SECRET;if(!secret)throw Error('Assistant proposal signing is not configured.');
 const [payload,signature]=token.split('.');if(!payload||!signature||token.length>40000)throw Error('Invalid proposal.');
 const expected=createHmac('sha256',secret).update(payload).digest();const actual=Buffer.from(signature,'base64url');if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw Error('Proposal was changed. Prepare it again.');
 const p=JSON.parse(Buffer.from(payload,'base64url').toString()) as {user:string;id:string;action:string;data:Record<string,unknown>;summary?:string;expires:number};
 if(p.user!==user||p.expires<Date.now())throw Error('Proposal expired or is outside your role. Prepare it again.');
 validateChanges({...p,summary:p.summary||'Update record'},role);
 return {...p,summary:p.summary||'Update record'};
}
/** Trimmed MVP context: who the customer is, what they ordered, where they are and when to check in. */
export function assistantContext(s:Snapshot){
 const today=eatDate();const weekStart=new Date(today+'T09:00:00+03:00');weekStart.setDate(weekStart.getDate()-6);const from=eatDate(weekStart);
 const delivered=s.orders.filter(o=>o.status==='delivered');
 const orders=s.orders.slice(0,100).map(o=>{const shots=orderShots(o.lines,s.products);return {id:o.id,reference:o.reference,customer_name:o.customer_name,phone:o.phone,location:o.location,notes:o.notes,status:o.status==='requested'?'to deliver':o.status,ordered_on:eatDate(new Date(o.created_at)),lines:o.lines,shots,total:o.total,paid:o.paid,outstanding:Math.max(0,o.total-o.paid),delivery_fee:o.delivery_fee,delivered_on:o.delivered_on||null,check_in_date:o.check_in_date||null,check_in:checkInState(o,today),check_in_outcome:o.check_in_outcome||null,check_in_note:o.check_in_note||'',suggested_check_in_days:checkInDays(shots)};});
 const brief=(o:typeof s.orders[number])=>({id:o.id,reference:o.reference,customer_name:o.customer_name,phone:o.phone,check_in_date:o.check_in_date,state:checkInState(o,today)});
 return {today,timeZone:'Africa/Nairobi',currency:'KES',role:s.role,
  thisWeek:{from,to:today,deliveredSales:delivered.filter(o=>(o.delivered_on||'')>=from).reduce((n,o)=>n+o.total,0),collected:s.payments.filter(p=>eatDate(new Date(String(p.created_at)))>=from).reduce((n,p)=>n+Number(p.amount),0),outstanding:s.orders.filter(o=>o.status!=='cancelled').reduce((n,o)=>n+Math.max(0,o.total-o.paid),0),ordersToDeliver:s.orders.filter(o=>!['delivered','cancelled'].includes(o.status)).length},
  products:s.products.filter(p=>p.active!==false).map(p=>({id:p.id,name:p.name,blend:p.blend,volume_ml:p.volume_ml,shots:Math.floor(p.volume_ml/60),price:p.price})),
  checkInsDue:dueCheckIns(s.orders,today).map(brief),checkInsNext7Days:dueCheckIns(s.orders,today,7).filter(o=>checkInState(o,today)==='upcoming').map(brief),
  orders,customers:s.customers.slice(0,200).map(c=>({id:c.id,name:c.name,phone:c.phone,location:c.location,notes:c.notes})),
  allowedActions:allowedBotActions(s.role),contextLimit:'Up to 100 recent orders and 200 customers. Never assume this is complete history.'};
}
