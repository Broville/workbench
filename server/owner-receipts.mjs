import {APIError} from '../core/state.mjs';
import {approvalActionDigest,approvalReceiptIdentity,compactApprovalType} from '../web/action-reconcile.mjs';
const invalid=()=>new APIError('Exact approval receipt identity required',400);
export const ownerReceiptPath=path=>path.startsWith('/api/v3/action-receipts/');
export function validateCompactApproval(action){if(!compactApprovalType(action?.type)||!approvalReceiptIdentity(action.actionId,action.guardToken))throw invalid();}
export function approvalReceipt(state,id,digest){
 if(!approvalReceiptIdentity(id,digest))throw invalid();id=id.toLowerCase();
 const event=state.events?.find(e=>e.id==='client:'+id);
 if(event&&event.actionDigest!==digest)throw new APIError('Action identity reused with changed content',409,{revision:state.revision});
 return {schemaVersion:3,actionId:id,digest,outcome:event?'committed':'unknown',revision:state.revision,committedRevision:event&&Number.isSafeInteger(event.actionRevision)?event.actionRevision:null};
}
export async function receiptForAction(next,action){return approvalReceipt(next,action.actionId,await approvalActionDigest(action));}
export async function lookupApprovalReceipt(store,url){
 const id=url.pathname.slice('/api/v3/action-receipts/'.length),params=[...url.searchParams];
 if(params.length!==1||params[0][0]!=='digest'||!approvalReceiptIdentity(id,params[0][1]))throw invalid();
 const current=await store.readMutation([['events','client:'+id.toLowerCase()]]);return approvalReceipt(current,id,params[0][1]);
}
