// A receipt identity is only a hash of the committed action, not its payload.
// Keep this canonical serialization identical in browser and server.
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export async function approvalActionDigest(action){const data={type:action.type,payload:action.payload,guardToken:action.guardToken};return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(stable(data))))),v=>v.toString(16).padStart(2,'0')).join('')}
export const approvalReceiptIdentity=(id,digest)=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)&&typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest);
export const approvalReceiptURL=(id,digest)=>'/api/v3/action-receipts/'+encodeURIComponent(id)+'?digest='+encodeURIComponent(digest);
export const compactApprovalType=type=>['issue.approve','pm.decide'].includes(type);
export function matchesApprovalReceipt(receipt,id,digest){return receipt?.schemaVersion===3&&receipt.actionId===id.toLowerCase()&&receipt.digest===digest&&receipt.outcome==='committed'&&Number.isSafeInteger(receipt.revision)&&(receipt.committedRevision===null||Number.isSafeInteger(receipt.committedRevision)&&receipt.committedRevision<=receipt.revision)}
