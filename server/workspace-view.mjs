import {APIError} from '../core/state.mjs';
import {presentState} from '../core/status.mjs';
import {actionGuards} from '../core/action-preconditions.mjs';
import {reviewIdentifiers} from './review-ids.mjs';
import {workshopProviderProjection} from '../core/workshop-live.mjs';
const views=new Set(['today','projects','issues','reviews','workshops','activity','manager','detail']);
export async function workspaceView(store,url,{env={},workshopDisabled=false,capabilities={}}={}){
 const params=[...url.searchParams],view=url.searchParams.get('view'),since=url.searchParams.get('since'),observedAt=url.searchParams.get('observedAt');
 if(!views.has(view)||params.some(([k])=>!['view','since','observedAt'].includes(k))||new Set(params.map(([k])=>k)).size!==params.length||since!==null&&(!/^\d{1,15}$/.test(since)||!observedAt)||observedAt!==null&&(!observedAt.endsWith('Z')||!Number.isFinite(Date.parse(observedAt))||since===null))throw new APIError('Invalid workspace view',400);
 const now=new Date().toISOString(),projection=await store.readOwnerView(view,{since:since===null?null:Number(since),observedAt,now});
 if(projection.unchanged)return {schemaVersion:3,view,revision:projection.revision,unchanged:true};
 const raw=projection.state,viewState=presentState(raw,now);if(!projection.history&&view!=='workshops')viewState.workshopMessages=[];if(projection.omittedCounts){const c=viewState.commandDeck.statusCounts,visible={closed:0,retired:0,superseded:0};for(const i of raw.issues||[])if(!i.batchRootId&&!i.plannedBatchId&&Object.hasOwn(visible,i.status))visible[i.status]++;c.closed+=Math.max(0,(projection.omittedCounts.closed||0)-visible.closed);c.canceled+=Math.max(0,(projection.omittedCounts.retired||0)-visible.retired)+Math.max(0,(projection.omittedCounts.superseded||0)-visible.superseded);}
 // A partial projection is never the source of mutation authority. Exact guards
 // are computed from retained relevant records; the reducer revalidates them.
 const guarded={...viewState,actionGuards:await actionGuards(raw),approvalReceiptVersion:3,workspaceViewVersion:3,view,...capabilities};
 return reviewIdentifiers(store.db,workshopProviderProjection(guarded,env,workshopDisabled),undefined,{history:projection.history});
}
