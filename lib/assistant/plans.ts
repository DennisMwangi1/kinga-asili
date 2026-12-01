import type {Role} from '@/lib/domain';
import type {ProposalChange,ExecutionItem,ExecutionResult} from './types';
/** Trimmed MVP: customers, orders, deliveries, payments and check-ins only. Production, stock and purchases stay on their screens. */
export const botActions=['save_order','save_customer','deliver_order','check_in','record_payment','transition_order'] as const;
const roles:Record<string,readonly Role[]>={save_order:['admin','sales','cashier'],save_customer:['admin','sales','cashier'],deliver_order:['admin','sales','cashier'],check_in:['admin','sales','cashier'],record_payment:['admin','cashier'],transition_order:['admin','sales','cashier']};
export const allowedBotActions=(role:Role)=>botActions.filter(action=>roles[action].includes(role));
export const MAX_CHANGES=50;
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i,DATE=/^\d{4}-\d{2}-\d{2}$/;
const optionalDate=(value:unknown)=>value===undefined||value===null||value===''||(typeof value==='string'&&DATE.test(value));
export function proposalChanges(proposal:ProposalChange):ProposalChange[]{
 return proposal.action==='batch' ? proposal.data.changes as ProposalChange[] : [proposal];
}
export function validateChanges(proposal:ProposalChange,role:Role):ProposalChange[]{
 if(!proposal||typeof proposal.action!=='string'||!proposal.data||typeof proposal.data!=='object'||Array.isArray(proposal.data))throw Error('Invalid proposed change.');
 const changes=proposalChanges(proposal);
 if(!Array.isArray(changes)||changes.length<1||changes.length>MAX_CHANGES)throw Error(`A request must contain 1 to ${MAX_CHANGES} changes.`);
 const orderIds=new Set<string>();
 return changes.map(change=>{
  if(!change||!allowedBotActions(role).includes(change.action as typeof botActions[number]))throw Error('This action is outside your role.');
  if(!change.data||typeof change.data!=='object'||Array.isArray(change.data))throw Error('Invalid change details.');
  const data:Record<string,unknown>={...change.data};
  if(['deliver_order','check_in','transition_order'].includes(change.action)){
   if(typeof data.id!=='string'||!UUID.test(data.id))throw Error('Select a valid order.');
   const key=change.action+':'+data.id;if(orderIds.has(key))throw Error('The same order appears more than once.');orderIds.add(key);
  }
  if(change.action==='deliver_order'&&(!optionalDate(data.delivered_on)||!optionalDate(data.check_in_date)))throw Error('Use YYYY-MM-DD dates for delivery and check-in.');
  if(change.action==='check_in'){
   if(!['restock','not_yet','reschedule'].includes(String(data.outcome)))throw Error('Choose how the check-in went: restock, not yet or reschedule.');
   if(data.outcome==='reschedule'&&!(typeof data.next_date==='string'&&DATE.test(data.next_date)))throw Error('Choose the next check-in date.');
   if(data.outcome!=='reschedule')delete data.next_date;
   data.note=typeof data.note==='string'?data.note.slice(0,1000):'';
  }
  if(change.action==='transition_order'&&data.status!=='cancelled')throw Error('Kinga AI can only cancel orders. Use Mark delivered or a check-in for other steps.');
  return {action:change.action,data,summary:typeof change.summary==='string'&&change.summary.trim()?change.summary.trim().slice(0,1000):change.action.replaceAll('_',' ')};
 });
}
function summarize(items:ExecutionItem[]):ExecutionResult {
 const saved=items.filter(item=>item.status==='saved').length,alreadyApplied=items.filter(item=>item.status==='already_applied').length,failed=items.filter(item=>item.status==='failed').length,total=items.length;
 const message=failed ? `${saved+alreadyApplied} of ${total} changes completed; ${failed} failed. Retry the failed changes below.` : total===1 ? (alreadyApplied?'This change was already applied.':'1 of 1 changes saved.') : `${saved+alreadyApplied} of ${total} changes completed.${alreadyApplied?` ${alreadyApplied} already applied.`:''}`;
 return {status:failed?(saved+alreadyApplied?'partial':'failed'):'complete',total,saved,alreadyApplied,failed,items,message};
}
export type ChangeRunner=(change:ProposalChange,index:number)=>Promise<{status:'saved'|'already_applied';recordId?:string}>;
/** Serialize duplicate submissions; a retry runs only previously failed entries. */
export function createPlanExecutor(){
 const receipts=new Map<string,{expires:number;pending?:Promise<ExecutionResult>;result?:ExecutionResult}>();
 return async function execute(key:string,expires:number,changes:ProposalChange[],run:ChangeRunner):Promise<ExecutionResult>{
  for(const [id,receipt] of receipts)if(receipt.expires<Date.now())receipts.delete(id);
  const existing=receipts.get(key);
  if(existing?.pending)return existing.pending;
  if(existing?.result?.status==='complete')return existing.result;
  const receipt=existing||{expires};receipts.set(key,receipt);
  const pending=(async()=>{
   const items:ExecutionItem[]=[];
   for(let index=0;index<changes.length;index++){
    const change=changes[index],prior=receipt.result?.items[index];
    if(prior&&prior.status!=='failed'){items.push(prior);continue;}
    try {items.push({index,action:change.action,summary:change.summary,...await run(change,index)});}
    catch(error){items.push({index,action:change.action,summary:change.summary,status:'failed',error:error instanceof Error?error.message:'This change could not be saved.'});}
   }
   const result=summarize(items);receipt.result=result;return result;
  })();
  receipt.pending=pending;
  try{return await pending;}finally{receipt.pending=undefined;}
 };
}
