import SwiftUI
import UniformTypeIdentifiers

func replacementIssueLabel(_ i:ManagedIssue)->(short:String,full:String){let ref=i.external?.provider=="github" && i.external?.number != nil ? "#"+String(i.external!.number!):(i.displayId ?? i.id);let title=i.title;return (ref+" — "+(title.count>38 ? String(title.prefix(38)).trimmingCharacters(in:.whitespaces)+"…":title),ref+" — "+title)}
struct IssueOperation:Identifiable {let id:String;let issue:ManagedIssue;let mode:String}
func issueStatus(_ s:String)->String{ProjectLanes.label(["adoption_pending":"verifying","draft":"needs_review","changes_requested":"queued","approved":"queued","verification_pending":"verifying","open":"queued","closed":"closed","retired":"canceled","superseded":"canceled"][s] ?? "verifying")}
struct DraftText:View{let bodyText:String;var body:some View{VStack(alignment:.leading,spacing:8){NativeMarkdown(raw:bodyText);CopyMarkdown(value:bodyText)}}}
struct IssueLibraryDetail:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project
    var focusedIssueId:String?=nil
    @State var request=false
    @State var adopt=false
    @State var settings=false
    @State var batch=false
    @State var splitBatch=false
    @State var planOpen=false
    @State var editingPlan:PlannedBatch?=nil
    @State var operation:IssueOperation?
    var all:[ManagedIssue]{(m.state.issues ?? []).filter{$0.projectId==p.id}}
    var drafts:[ManagedIssue]{all.filter{["draft","changes_requested"].contains($0.status)}}
    var rows:[ManagedIssue]{all.filter{$0.queued && $0.status=="open"}.sorted{($0.position ?? 0)<($1.position ?? 0)}}
    var planned:[PlannedBatch]{p.batchAvailability?.plannedBatches ?? []}
    var selected:ManagedIssue?{all.first{$0.id==p.queueControl?.activeIssueId}}
    var rest:[ManagedIssue]{all.filter{!$0.queued && $0.id != p.queueControl?.activeIssueId && !["draft","changes_requested"].contains($0.status)}}
    var canStart:Bool{p.queueControl?.activeIssueId==nil && p.status != "shelved" && p.shelfRequested != true && (p.worker==nil || ["succeeded","failed","cancelled"].contains(p.worker!.phase))}
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:16){
            if let focusedIssueId{
                if let issue=all.first(where:{$0.id==focusedIssueId}){
                    Text(p.name).small();card(issue,index:rows.firstIndex(where:{$0.id==issue.id}))
                }else{Text("Issue no longer available.").small()}
            }else{
            HStack{VStack(alignment:.leading,spacing:4){Text("Issue Library").font(.system(size:27,weight:.semibold));Text(p.name).small()};Spacer();ButtonP(title:"Request Issue",icon:"plus",prominent:true,disabled:!m.writable){request=true}}
            if p.identity?.provider=="github"{ButtonP(title:"Import Issue",disabled:!m.writable || p.status=="shelved" || p.shelfRequested==true){adopt=true}}
            HStack{Badge(value:"Auto-Implementation: "+((p.queueControl?.autoImplementation ?? false) ? "On":"Off"));Badge(value:"Auto-Order: "+((p.queueControl?.autoOrder ?? false) ? "On":"Off"));Badge(value:"Auto-Batch: "+((p.queueControl?.autoBatch ?? true) ? "On":"Off"));Spacer()}
            if !drafts.isEmpty{Text("Issue Draft Approval").font(.system(size:19,weight:.semibold));ForEach(drafts){i in card(i)}}
            if let i=selected{Text(p.queueControl?.activeBatch==nil ? "Selected Issue":"Selected Batch").font(.system(size:19,weight:.semibold));card(i)}
            if let b=p.queueControl?.activeBatch{Card{VStack(alignment:.leading,spacing:6){Text("Related Issues · One Worker").font(.system(size:15,weight:.semibold));Text(b.reason).small();if let evidence=b.autoBatchEvidence{DisclosureGroup("Auto-Batch Evidence"){Text("Source "+String(evidence.source.commit.prefix(12))+" · "+evidence.observedAt).caption();Text(evidence.releasePath).small();ForEach(evidence.integratedTests,id:\.self){Text($0).caption()};ForEach(evidence.excluded,id:\.issueId){row in Text(row.reason).caption()}}};ForEach(b.issueIds,id:\.self){id in Text(all.first{$0.id==id}?.title ?? id).small()};ButtonP(title:"Split Batch",disabled:!m.writable || p.batchAvailability?.splitAvailable != true){splitBatch=true;batch=true}}}}
            if p.identity?.provider=="github"{ButtonP(title:"Batch Issues",disabled:!m.writable || !canGroupBatch(p,all:all)){splitBatch=false;batch=true}}
            if let r=p.queueControl?.recommendation,r.queueRevision==p.queueControl?.revision{Card{VStack(alignment:.leading,spacing:6){Text("Order Recommendation").font(.system(size:15,weight:.semibold));Text(r.reason).small();ForEach(r.issueIds,id:\.self){id in Text(all.first{$0.id==id}?.title ?? id).caption()};ButtonP(title:"Apply Recommendation",disabled:!m.writable){Task{_ = await m.write("queue.order",["projectId":p.id,"queueRevision":r.queueRevision,"issueIds":r.issueIds])}}}}}
            Text("Managed Queue").font(.system(size:19,weight:.semibold))
            if rows.isEmpty{Text("No verified queued issues. Approved provider issues enter after verified materialization.").small()}
            ForEach(Array(rows.enumerated()),id:\.element.id){n,i in
                if let plan=planned.first(where:{$0.id==i.plannedBatchId}){
                    if rows.first(where:{$0.plannedBatchId==plan.id})?.id==i.id{planCard(plan)}
                }else{
                    card(i,index:n).draggable(i.id).dropDestination(for:String.self){items,_ in
                        guard m.writable,let first=items.first,let from=rows.firstIndex(where:{$0.id==first}),from != n else{return false}
                        move(from,n);return true
                    }
                }
            }
            ForEach(planned.filter{plan in !rows.contains{$0.plannedBatchId==plan.id}}){plan in planCard(plan)}
            if !rest.isEmpty{Text("Issue Records").font(.system(size:19,weight:.semibold));ForEach(rest){i in card(i)}}
            }
        }.padding(24)
    }.sheet(isPresented:$request){IssueRequestSheet(m:m,projectId:p.id)}
     .sheet(isPresented:$adopt){AdoptIssueSheet(m:m,p:p)}
     .sheet(isPresented:$settings){QueueSettingsSheet(m:m,p:p)}
     .sheet(isPresented:$batch){BatchManageSheet(m:m,p:p,all:all,split:splitBatch)}
     .sheet(isPresented:$planOpen){PlannedBatchSheet(m:m,p:p,existing:editingPlan)}
     .sheet(item:$operation){op in if op.mode=="source"{IssueSourceSheet(m:m,i:op.issue)}else if op.mode=="prioritize"{PrioritizeAdoptedSheet(m:m,p:p,i:op.issue)}else if op.mode=="retire"{RetireIssueSheet(m:m,p:p,i:op.issue,all:all)}else if op.mode=="manual-recovery"{ManualRecoverySheet(m:m,p:p,i:op.issue)}else if op.mode=="delete-draft"{DeleteDraftSheet(m:m,p:p,i:op.issue)}else if op.mode=="cancel-unmaterialized"{CancelUnmaterializedSheet(m:m,p:p,i:op.issue)}else{ManagedIssueSheet(m:m,p:p,op:op)}}}
    func unit(_ i:ManagedIssue)->[String]{if let plan=i.plannedBatchId{return rows.filter{$0.plannedBatchId==plan}.map(\.id)};return [i.id]}
    func move(_ from:Int,_ to:Int){guard m.writable,from != to,from>=0,from<rows.count,to>=0,to<rows.count else{return};let source=unit(rows[from]),target=unit(rows[to]);guard !source.contains(rows[to].id) else{return};var ids=rows.map(\.id).filter{!source.contains($0)};guard let start=ids.firstIndex(of:target[0]) else{return};ids.insert(contentsOf:source,at:start+(to>from ? target.count:0));Task{_ = await m.write("queue.order",["projectId":p.id,"queueRevision":p.queueControl?.revision ?? 0,"issueIds":ids])}}
    func planCard(_ plan:PlannedBatch)->some View{let first=rows.firstIndex{$0.plannedBatchId==plan.id} ?? -1;let end=first+plan.issueIds.count-1;return Card{VStack(alignment:.leading,spacing:8){
      HStack{Text("Planned Batch · "+String(plan.issueIds.count)+" Issues").font(.headline);Spacer();Badge(value:plan.blockedReason==nil ? "Queued":"Blocked",tint:plan.blockedReason==nil ? P.amber:P.red)}
      if let reason=plan.blockedReason{Text(reason).small().foregroundStyle(P.amber)}
      Text(plan.reason).caption()
      if let evidence=plan.autoBatchEvidence {DisclosureGroup("Auto-Batch Evidence"){Text("Source "+String(evidence.source.commit.prefix(12))+" · "+evidence.observedAt).caption();Text(evidence.releasePath).small();ForEach(evidence.integratedTests,id:\.self){Text($0).caption()};ForEach(evidence.excluded,id:\.issueId){item in Text((all.first{$0.id==item.issueId}?.title ?? item.issueId)+": "+item.reason).caption()}}}
      ForEach(plan.issueIds,id:\.self){id in if let i=all.first(where:{$0.id==id}){Text(replacementIssueLabel(i).full).small()}else{Text(id).small()}}
      HStack{ButtonP(title:"Edit Planned Batch",disabled:!m.writable || (plan.eligibleIssueIds?.count ?? 0)<2){editingPlan=plan;planOpen=true};ButtonP(title:"Split Planned Batch",disabled:!m.writable){Task{_ = await m.write("queue.plan_split",["projectId":p.id,"queueRevision":p.queueControl?.revision ?? 0,"planId":plan.id])}}}
      HStack{ButtonP(title:"Move Up",disabled:!m.writable || first<=0){move(first,first-1)};ButtonP(title:"Move Down",disabled:!m.writable || first<0 || end>=rows.count-1){move(first,end+1)};if canStart && first==0 && plan.blockedReason==nil{ButtonP(title:"Start Planned Batch",disabled:!m.writable){Task{_ = await m.write("queue.start",["projectId":p.id,"queueRevision":p.queueControl?.revision ?? 0,"issueId":plan.issueIds[0]])}}}}
    }.frame(maxWidth:.infinity,alignment:.leading)}}
    func op(_ i:ManagedIssue,_ mode:String){operation=IssueOperation(id:i.id+"-"+mode,issue:i,mode:mode)}
    func card(_ i:ManagedIssue,index:Int?=nil)->some View{Card{VStack(alignment:.leading,spacing:10){
        HStack(alignment:.top){Text((index.map{String($0+1)+". "} ?? "")+i.title).font(.system(size:15,weight:.semibold)).fixedSize(horizontal:false,vertical:true);Spacer();Badge(value:m.issueLabel(i),tint:i.presentationStatus?.key=="blocked" ? P.red:i.presentationStatus?.key=="working" || i.status=="closed" ? P.green:P.accentText)}
        if let w=m.state.commandDeck?.progress?.first(where:{$0.id==i.id}){let working=w.working && m.projectActive(p);HStack{Text(w.working && !working ? m.projectReason(p):w.reason).small()};if let ci=w.ciLabel{Text(ci).caption()};if !w.summary.isEmpty && w.summary != w.reason{Text(w.summary).caption()};if let u=w.releaseEvidenceUrl{ButtonP(title:"Release Evidence"){m.openReviewURL(u)}};if let r=w.reviewId{ButtonP(title:"Open Review"){m.selectReview(r)}.restoreDetailFocus(m,r)}}
        Text("Draft Revision "+String(i.draftRevision)).caption()
        if let r=m.state.intakes?.first(where:{$0.id==i.requestId}){Text(r.source.channel.capitalized+" · "+r.source.sourceId).caption()}
        if let r=i.retirement{Text("Retirement: "+r.reason).small();if let replacement=r.replacement{if let url=replacement.url{ButtonP(title:"Replacement: "+replacement.title){m.openURL(url)}}else{Text("Replacement: "+replacement.title).small()}};Text(i.status=="retired" ? "Not Planned · history retained":"Awaiting actual worker stop and provider verification; no new dispatch.").caption()}
        if i.adoption != nil{Text("Existing Issue · Receipt Only").caption()}
        if let f=i.feedback{Text(f).small().foregroundStyle(P.amber)}
        if let pm=i.pm{HStack{ButtonP(title:"PM Testing · "+structuredLabel(pm.status)){m.selectReview(pm.id)}.restoreDetailFocus(m,pm.id);if !pm.latestGrade.isEmpty{Text("Latest PM Grade: "+pm.latestGrade).caption()}}}
        PrivateAttachmentList(m:m,ids:(i.feedbackArtifacts ?? [])+(i.draftArtifacts ?? []))
        if i.cancelUnmaterializedEligible==true{ButtonP(title:"Cancel Obsolete Request",disabled:!m.writable){op(i,"cancel-unmaterialized")}}
        if i.cancelUnmaterializedLookupRequired==true{Text("Cancellation requires a fresh exact provider lookup. No creation retry.").caption()}
        if let cancellation=i.supersession{Text("Canceled without materialization · "+cancellation.reason+" · Original approval and attempt retained.").small();if let late=cancellation.lateReceipt{Text("Unexpected provider issue found after cancellation. Owner reconciliation required; no issue was linked or closed.").small().foregroundStyle(P.amber);ButtonP(title:"Unexpected Provider Issue"){m.openURL(late.url)}}}
        if i.draftDeleteEligible==true{ButtonP(title:"Delete Draft",disabled:!m.writable){op(i,"delete-draft")}}
        if i.status=="draft"{ButtonP(title:"Review Issue Draft",prominent:true){m.selectReview(i.id)}.restoreDetailFocus(m,i.id)}
        else if i.status=="changes_requested"{HStack{
            if i.adoption==nil{ButtonP(title:"Revise Draft",prominent:true,disabled:!m.writable){op(i,"revise")}}
            ButtonP(title:"View Draft History"){m.selectHistory(i.id)}.restoreDetailFocus(m,i.id)
        }}
        if i.status=="duplicate_pending" || i.status=="duplicate_match" || ["match","ambiguous","unavailable"].contains((i.duplicatePreflight?.create ?? i.duplicatePreflight?.draft)?.outcome ?? "") {
            let proof=i.duplicatePreflight?.create ?? i.duplicatePreflight?.draft
            Text(proof?.reason ?? "Repository duplicate check required before draft review.").small()
            ForEach((proof?.candidates ?? []).filter{["duplicate","uncertain"].contains($0.relation)},id:\.number){candidate in ButtonP(title:"#"+String(candidate.number)+" · "+candidate.title){m.openURL(candidate.url)}}
            if let linked=proof?.linkedIssueId{ButtonP(title:"Open Existing Issue"){m.selectIssue(linked,projectId:p.id)}}
            else if i.status=="duplicate_match"{Text("Use Import Issue for existing untracked work; no new issue will be created.").small()}
        }
        if i.status=="approved"{Text("Draft approved; await scoped adapter creation reservation.").small()}
        if i.status=="verification_pending"{Text("One reserved attempt. Verify provider receipt; never retry creation blindly.").small()}
        if i.queuePending==true{Text("Queue Full · awaiting available queue slot").small()}
        if let x=i.external{HStack{
            if let u=x.url{ButtonP(title:x.number.map{"GitHub Issue #"+String($0)} ?? "Provider Issue"){m.openURL(u)}}
            if let u=x.prUrl{ButtonP(title:"Pull Request"){m.openURL(u)}}
            if let u=x.checksUrl{ButtonP(title:"Checks"){m.openURL(u)}}
        }}
        if let n=index{if i.adoption != nil && p.queueControl?.activeIssueId != nil && p.queueControl?.activeBatch==nil && (p.worker==nil || ["succeeded","failed","cancelled"].contains(p.worker!.phase)){ButtonP(title:"Prioritize Imported Issue",disabled:!m.writable){op(i,"prioritize")}};HStack{
            ButtonP(title:"Start",prominent:true,disabled:!m.writable || !canStart){op(i,"queue.start")}
            ButtonP(title:"Unqueue",disabled:!m.writable){op(i,"queue.remove")}
            ButtonP(title:"Move Up",disabled:!m.writable || n==0){move(n,n-1)}
            ButtonP(title:"Move Down",disabled:!m.writable || n==rows.count-1){move(n,n+1)}
        }}else if i.status=="open" && p.queueControl?.activeIssueId != i.id && i.batchRootId==nil{ButtonP(title:"Queue Issue",disabled:!m.writable){op(i,"queue.add")}}
        else if i.retirement==nil && i.status=="open" && ["local","site"].contains(i.external?.provider ?? "") && p.worker?.taskId==i.id && p.worker?.phase=="succeeded" && (i.pmRequired != true || i.pm?.status=="approved"){ButtonP(title:"Verify Local Closure",disabled:!m.writable){op(i,"issue.local_close")}}
        if i.status=="open" && p.queueControl?.activeIssueId==i.id && i.manualRecovery?.status=="awaiting_reconciliation"{ButtonP(title:"Reconcile Prior PM",prominent:true,disabled:!m.writable){op(i,"manual-recovery")}}
        if i.status=="open" && p.queueControl?.activeIssueId==i.id && p.queueControl?.activeBatch==nil && i.retirement==nil && i.external != nil && i.approval != nil{let retained=p.worker.map{!["succeeded","failed","cancelled"].contains($0.phase)} ?? false;ButtonP(title:"Retire Selected Issue",disabled:!m.writable || (retained && (p.worker?.checkpoint==nil || p.worker?.phase=="cancel_requested"))){op(i,"retire")};if retained && p.worker?.checkpoint==nil{Text("Pause worker for a checkpoint before retirement.").caption()}}
        if !["draft","changes_requested"].contains(i.status){ButtonP(title:"Source And Exact Draft"){op(i,"source")}}
    }.frame(maxWidth:.infinity,alignment:.leading)}}
}
struct IssueDraftReviewDetail:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let i:ManagedIssue
    @State private var operation:IssueOperation?
    @State private var technicalOpen=false
    var summary:OwnerSummary?{i.ownerSummary?.draftRevision==i.draftRevision ? i.ownerSummary:nil}
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:14){
        Text("Issue Draft Approval · Revision "+String(i.draftRevision)).small();Text(i.title).font(.system(size:24,weight:.semibold));Badge(value:m.issueLabel(i))
        if i.adoption != nil{Text("Existing issue import; no duplicate or transferred PM approval.").small()};OwnerSummaryCard(summary:summary,fallback:i.body);ButtonP(title:"Technical Details"){technicalOpen=true}
        if let r=m.state.intakes?.first(where:{$0.id==i.requestId}){PrivateAttachmentList(m:m,ids:r.input.artifactIds)}
        PrivateAttachmentList(m:m,ids:(i.feedbackArtifacts ?? [])+(i.draftArtifacts ?? []));if let feedback=i.feedback{Text(feedback).small()}
        if ["draft","changes_requested"].contains(i.status){HStack{if i.status=="draft"{ButtonP(title:i.adoption==nil ? "Approve Draft":"Approve Import",prominent:true,disabled:!m.writable){op("approve")}};ButtonP(title:"Request Changes",disabled:!m.writable){op("feedback")};if i.adoption==nil{ButtonP(title:"Revise Draft",disabled:!m.writable){op("revise")};ButtonP(title:"Split Draft",disabled:!m.writable){op("split")}};if i.draftDeleteEligible==true{ButtonP(title:"Delete Draft",disabled:!m.writable){op("delete-draft")}}}}
    }.padding(24)}.sheet(item:$operation){op in if op.mode=="delete-draft"{DeleteDraftSheet(m:m,p:p,i:op.issue)}else{ManagedIssueSheet(m:m,p:p,op:op)}}
    .sheet(isPresented:$technicalOpen){SheetShell(title:"Technical Details",help:i.title+" · Draft Revision "+String(i.draftRevision)){
       DraftText(bodyText:i.body);if let a=i.adoption{AdoptionSummary(m:m,a:a)}
       if let r=m.state.intakes?.first(where:{$0.id==i.requestId}){Text("Original Request").font(.headline);Text(r.input.text).small();Text(r.source.sourceId).caption().textSelection(.enabled)}
       if let x=i.external{HStack{if let v=x.url{ButtonP(title:"Source Issue"){m.openReviewURL(v)}};if let v=x.prUrl{ButtonP(title:"Pull Request"){m.openReviewURL(v)}};if let v=x.checksUrl{ButtonP(title:"Checks"){m.openReviewURL(v)}}}}
       ButtonP(title:"Close Technical Details",prominent:true){technicalOpen=false}
    }}}
    func op(_ mode:String){operation=IssueOperation(id:i.id+"-"+mode,issue:i,mode:mode)}
}
struct RetireIssueSheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let i:ManagedIssue;let all:[ManagedIssue]
    @Environment(\.dismiss) var dismiss
    @State private var reason=""
    @State private var replacement=""
    @State private var confirm=false
    let initialGuard:String?
    init(m:WorkbenchStore,p:Project,i:ManagedIssue,all:[ManagedIssue]){self.m=m;self.p=p;self.i=i;self.all=all;initialGuard=m.guardFor("issue.retire",["projectId":p.id,"issueId":i.id])}
    var w:WorkerRecord?{p.worker?.taskId==i.id ? p.worker:nil}
    var candidates:[ManagedIssue]{all.filter{$0.id != i.id && $0.projectId==p.id && $0.status=="open" && $0.queued && $0.approval != nil}}
    var workerDescription:String {
        guard let worker=w else{return "No worker has started this root."}
        let generation=String(worker.generation)
        let checkpoint=worker.checkpoint?.id ?? "None"
        return "Worker: \(worker.phase) · Generation \(generation) · Checkpoint \(checkpoint)"
    }
    var canApprove:Bool{m.writable && !reason.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && confirm}
    func submitRetirement()async {
        var binding:Any=NSNull()
        if let worker=w {
            let values:[String:Any]=["taskId":worker.taskId,"runId":worker.runId,"generation":worker.generation,"phase":worker.phase,"checkpointId":(worker.checkpoint?.id as Any?) ?? NSNull()]
            binding=values
        }
        let replacementValue:Any=replacement.isEmpty ? NSNull() as Any : replacement as Any
        let payload:[String:Any]=["projectId":p.id,"issueId":i.id,"draftRevision":i.draftRevision,"queueRevision":p.queueControl?.revision ?? 0,"externalId":i.external?.externalId ?? "","worker":binding,"reason":reason,"replacementIssueId":replacementValue,"confirmRetirement":confirm]
        if await m.write("issue.retire",payload,precondition:initialGuard){dismiss()}
    }
    var body:some View{SheetShell(title:"Retire Selected Issue",help:"Not Planned, not PM success. This exact root remains selected until worker stop and actual closure are verified. No merge, release, or delete authority."){
        Text(i.title).font(.headline);Text("Draft Revision "+String(i.draftRevision)).caption()
        Text(workerDescription).small()
        TextField("Reason",text:$reason)
        Picker("Replacement Issue (Optional)",selection:$replacement){Text("No Replacement").tag("");ForEach(candidates){v in let label=replacementIssueLabel(v);Text(label.short).accessibilityLabel(label.full).help(label.full).tag(v.id)}}
        Toggle("Confirm this exact issue should be retired",isOn:$confirm)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Approve Retirement",prominent:true,disabled:!canApprove){Task{await submitRetirement()}}}
    }}
}
struct PrioritizeAdoptedSheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let i:ManagedIssue
    @Environment(\.dismiss) var dismiss
    @State private var url=""
    @State private var confirm=false
    var body:some View{SheetShell(title:"Prioritize Imported Issue",help:"Requeue an untouched automatically selected issue; never preempt actual work."){
        Text(i.title).small();TextField("Owner Priority Evidence URL",text:$url);Toggle("Confirm selected issue has not started",isOn:$confirm)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Prioritize",prominent:true,disabled:!m.writable || url.isEmpty || !confirm){Task{if await m.write("queue.prioritize_adopted",["projectId":p.id,"issueId":i.id,"queueRevision":p.queueControl?.revision ?? 0,"evidenceUrl":url,"confirmUntouched":confirm]){dismiss()}}}}
    }}
}
func canGroupBatch(_ p:Project,all:[ManagedIssue])->Bool{
    guard let a=p.batchAvailability,a.groupAvailable==true else{return false}
    let ids=Set(a.groupEligibleIssueIds ?? [])
    return all.filter{$0.projectId==p.id && ids.contains($0.id)}.count>=2
}
struct BatchManageSheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let all:[ManagedIssue]
    var split:Bool=false
    @Environment(\.dismiss) var dismiss
    @State private var chosen=Set<String>()
    @State private var reason=""
    @State private var notice=""
    var current:Project{m.state.projects.first{$0.id==p.id} ?? p}
    var currentAll:[ManagedIssue]{(m.state.issues ?? []).filter{$0.projectId==p.id}}
    var root:String?{current.queueControl?.activeIssueId}
    var rows:[ManagedIssue]{let ids=split ? (current.queueControl?.activeBatch?.issueIds ?? []).filter{$0 != root}:(current.batchAvailability?.groupEligibleIssueIds ?? []);return ids.compactMap{id in currentAll.first{$0.id==id}}}
    var available:Bool{split ? current.batchAvailability?.splitAvailable==true:canGroupBatch(current,all:currentAll)}
    var body:some View{SheetShell(title:split ? "Split Related Batch":"Batch Issues",help:split ? "Requeue selected companions, preserving the primary issue.":"Choose genuinely related issues in queue order. Nothing is preselected. Workbench will either select them now or queue the batch for later without interrupting active work."){
        if !available{Text("Batch Availability Changed. Close And Try Again.").small()}
        if !notice.isEmpty{Text(notice).caption()}
        if available{
            HStack{ButtonP(title:"Select All",disabled:!split && rows.count>20){chosen=Set(rows.map(\.id))};ButtonP(title:"Deselect All"){chosen=[]};Text("\(chosen.count) Selected").caption()}
            if !split{Text("First Selected Issue: "+(rows.first{chosen.contains($0.id)}?.title ?? "None")).small()}
            ForEach(rows){i in Toggle(replacementIssueLabel(i).full,isOn:Binding(get:{chosen.contains(i.id)},set:{if $0{chosen.insert(i.id)}else{chosen.remove(i.id)}}))}
            if !split{TextField("Compatibility And Dependency Reason",text:$reason)}
        }
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:split ? "Requeue Selected":"Batch Selected Issues",prominent:true,disabled:!m.writable || !available || chosen.isEmpty || (!split && (chosen.count<2 || chosen.count>20 || reason.isEmpty))){Task{let ids=rows.filter{chosen.contains($0.id)}.map(\.id);var payload:[String:Any]=["projectId":p.id,"queueRevision":current.queueControl?.revision ?? 0,"issueIds":ids];if !split{payload["reason"]=reason};if await m.write(split ? "queue.batch_split":"queue.batch_group",payload){dismiss()}else{chosen=[];reason="";notice="Batch Availability Changed. Choose Again From The Current Eligible Issues."}}}}
    }.onChange(of:current.batchAvailability){_,_ in chosen=[];reason="";notice="Batch Availability Changed. Choose Again From The Current Eligible Issues."}}
}
struct PlannedBatchSheet:View{
 @ObservedObject var m:WorkbenchStore;let p:Project;let existing:PlannedBatch?
 @Environment(\.dismiss) var dismiss
 @State private var chosen=Set<String>();@State private var reason="";@State private var notice=""
 var current:Project{m.state.projects.first{$0.id==p.id} ?? p}
 var rows:[ManagedIssue]{let ids=existing.flatMap{old in current.batchAvailability?.plannedBatches?.first{$0.id==old.id}?.eligibleIssueIds} ?? current.batchAvailability?.plannedEligibleIssueIds ?? [];return ids.compactMap{id in m.state.issues?.first{$0.id==id && $0.projectId==p.id}}}
 var body:some View{SheetShell(title:"Edit Planned Batch",help:"Choose exact eligible queued issues. The active worker remains unchanged; this group starts together when eligible."){
  HStack{ButtonP(title:"Select All",disabled:rows.count>20){chosen=Set(rows.map(\.id))};ButtonP(title:"Deselect All"){chosen=[]};Text("\(chosen.count) Selected").caption()}
  if !notice.isEmpty{Text(notice).caption()}
  ForEach(rows){i in Toggle(replacementIssueLabel(i).full,isOn:Binding(get:{chosen.contains(i.id)},set:{if $0{chosen.insert(i.id)}else{chosen.remove(i.id)}}))}
  TextField("Compatibility And Dependency Reason",text:$reason)
  HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Save Planned Batch",prominent:true,disabled:!m.writable || chosen.count<2 || chosen.count>20 || reason.isEmpty){Task{var payload:[String:Any]=["projectId":p.id,"queueRevision":current.queueControl?.revision ?? 0,"issueIds":rows.filter{chosen.contains($0.id)}.map(\.id),"reason":reason];if let old=existing{payload["planId"]=old.id};if await m.write("queue.plan_save",payload){dismiss()}else{chosen=[];notice="Batch Availability Changed. Choose again."}}}}
 }.onAppear{reason=existing?.reason ?? ""}.onChange(of:current.batchAvailability){_,_ in chosen=[];notice="Batch Availability Changed. Choose again."}}
}
struct IssueSourceSheet:View{
    @ObservedObject var m:WorkbenchStore;let i:ManagedIssue
    @Environment(\.dismiss) var dismiss
    var body:some View{SheetShell(title:"Source And Exact Draft",help:i.title){

            Text("Issue Identity: "+i.id).caption().textSelection(.enabled)
            if let r=m.state.intakes?.first(where:{$0.id==i.requestId}){Text(verbatim:r.input.text).small().fixedSize(horizontal:false,vertical:true);if !r.input.artifactIds.isEmpty{PrivateAttachmentList(m:m,ids:r.input.artifactIds)}}
            DraftText(bodyText:i.body)
            if let a=i.approval{Text("Approved "+Stamp.display(a.approvedAt)).caption()}
            if let u=i.external?.receipt.evidenceUrl{ButtonP(title:"Verified Receipt"){m.openURL(u)}}
            ButtonP(title:"Close",prominent:true){dismiss()}.keyboardShortcut(.cancelAction)
    }}
}
struct AdoptionSummary:View{
    @ObservedObject var m:WorkbenchStore;let a:AdoptionEvidence
    var body:some View{VStack(alignment:.leading,spacing:6){Text("Existing Issue · Receipt Only").font(.system(size:14,weight:.semibold));Text(a.handoffNote).small();ButtonP(title:"Handoff Evidence"){m.openURL(a.handoffUrl)};if let e=a.external{Text("GitHub Issue #"+String(e.number ?? a.number)+" · "+e.externalId).caption();if let u=e.url{ButtonP(title:"Existing GitHub Issue"){m.openURL(u)}};if let u=e.prUrl{ButtonP(title:"Designated Pull Request"){m.openURL(u)}};if let h=e.prHead{Text(h).caption().textSelection(.enabled)};if let u=e.checksUrl{ButtonP(title:"Exact Checks"){m.openURL(u)}}};if let w=a.priorWork{Text("Prior work (not a new worker lease): "+w.summary).small();ButtonP(title:"Prior Work Evidence"){m.openURL(w.evidenceUrl)}};if let r=a.priorReview{Text("Prior pending review (not approval): "+r.title+" · "+r.summary).small();ButtonP(title:"Prior Review Evidence"){m.openURL(r.evidenceUrl)}};ForEach(a.priorChecks ?? [],id:\.label){c in ButtonP(title:c.label+" · "+c.status){m.openURL(c.evidenceUrl)}}}}
}
struct AdoptIssueSheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;@Environment(\.dismiss) var dismiss
    @State var number="";@State var url="";@State var note="";@State var stopped=false
    var body:some View{SheetShell(title:"Import GitHub Issue",help:"Receipt-only: a scoped agent verifies the exact issue and PR; nothing is created in GitHub."){
        TextField("Existing GitHub Issue Number",text:$number);TextField("Handoff Evidence URL",text:$url);LabelCaps(value:"Handoff Note");TextEditor(text:$note).frame(height:100);Toggle("I confirm prior dispatch is stopped and no overlapping owner exists",isOn:$stopped);Text(m.message).caption();HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Request Import",prominent:true,disabled:!m.writable || !stopped || (Int(number) ?? 0)<1 || url.isEmpty || note.isEmpty){Task{if await m.write("issue.adopt_request",["projectId":p.id,"number":Int(number) ?? 0,"handoffUrl":url,"handoffNote":note,"confirmStopped":stopped]){dismiss()}}}}
    }}
}
struct IssueRequestSheet:View{
    @ObservedObject var m:WorkbenchStore
    let agreement:IntakeRecord?
    @Environment(\.dismiss) var dismiss
    @State var projectId:String
    @State var raw:String
    @State var sourceId:String
    @StateObject var attachments=NativeAttachmentDraft()
    init(m:WorkbenchStore,projectId:String,agreement:IntakeRecord?=nil){self.m=m;self.agreement=agreement;_projectId=State(initialValue:projectId);_raw=State(initialValue:agreement?.input.text ?? "");_sourceId=State(initialValue:agreement?.source.sourceId ?? UUID().uuidString)}
    var disabled:Bool{!m.writable || projectId.isEmpty || raw.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty}
    func submit(_ type:String)async{
        let channel=agreement?.source.channel ?? "workbench"
        let ids:[String]
        if let agreement=agreement{ids=agreement.input.artifactIds}
        else{guard let files=await m.upload(attachments,scope:UploadScope(projectId:projectId,kind:"request",sourceId:channel+":"+sourceId)) else{return};ids=files.map(\.id)}
        if await m.write(type,["projectId":projectId,"channel":channel,"sourceId":sourceId,"text":raw,"artifactIds":ids]){dismiss()}
    }
    var body:some View{SheetShell(title:agreement==nil ? "Request Issue":"Refine And Draft",help:agreement==nil ? "Prepare Draft records your request, initiates duplicate checks, and requests Issue Draft Approval. No provider issue is created. Attachments stay private.":"Refine the retained agreement into an exact issue draft for PM approval."){
        Picker("Project",selection:$projectId){Text("Select A Project").tag("");ForEach(m.state.projects.filter{$0.identity != nil}){p in Text(p.name).tag(p.id)}}.disabled(agreement != nil)
        LabelCaps(value:"Request");TextEditor(text:$raw).frame(height:150).disabled(agreement != nil).accessibilityLabel("Issue Request")
        if agreement==nil{ScrollView{NativeAttachmentPicker(m:m,draft:attachments)}.frame(maxHeight:200)}
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Prepare Draft",prominent:true,disabled:disabled){Task{await submit("intake.request")}}}
    }}
}
struct QueueSettingsSheet:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project
    @Environment(\.dismiss) var dismiss
    @State var autoImplementation:Bool
    @State var autoOrder:Bool
    init(m:WorkbenchStore,p:Project){self.m=m;self.p=p;_autoImplementation=State(initialValue:p.queueControl?.autoImplementation ?? false);_autoOrder=State(initialValue:p.queueControl?.autoOrder ?? false)}
    var body:some View{SheetShell(title:"Queue Settings",help:"Independent controls. Selection is not worker execution."){
        Toggle("Auto-Implementation",isOn:$autoImplementation)
        Text("Automatically select eligible queued root.").small()
        Toggle("Auto-Order",isOn:$autoOrder)
        Text("Permit scoped agent ordering recommendations.").small()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Save Settings",prominent:true,disabled:!m.writable){Task{if await m.write("queue.settings",["projectId":p.id,"queueRevision":p.queueControl?.revision ?? 0,"autoImplementation":autoImplementation,"autoOrder":autoOrder]){dismiss()}}}}
    }}
}
struct ManagedIssueSheet:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project;let op:IssueOperation
    let initialGuard:String?
    @Environment(\.dismiss) var dismiss
    @State var title:String
    @State var content:String
    @State var confirmHandoff=false
    @State var ownerSummaryText=""
    @State var ownerTests=""
    @State var ownerLimits=""
    @StateObject var attachments=NativeAttachmentDraft()
    var i:ManagedIssue{op.issue}
    init(m:WorkbenchStore,p:Project,op:IssueOperation){self.m=m;self.p=p;self.op=op;initialGuard=m.guardFor(["approve","feedback","revise","split"].contains(op.mode) ? "issue.approve":op.mode,["projectId":p.id,"issueId":op.issue.id]);_title=State(initialValue:op.issue.title);_content=State(initialValue:op.mode=="revise" ? op.issue.body:"");_ownerSummaryText=State(initialValue:op.issue.ownerSummary?.summary ?? "");_ownerTests=State(initialValue:op.issue.ownerSummary?.whatToTest.joined(separator:"\n") ?? "");_ownerLimits=State(initialValue:op.issue.ownerSummary?.limitations.joined(separator:"\n") ?? "")}
    var label:String{switch op.mode{case "approve":return i.adoption==nil ? "Approve Draft":"Approve Import";case "feedback":return "Request Changes";case "revise":return "Save Revision";case "split":return "Prepare Drafts";case "queue.add":return "Queue Issue";case "queue.remove":return "Unqueue";case "queue.start":return "Start";default:return "Verify Local Closure"}}
    var body:some View{SheetShell(title:op.mode=="approve" ? "Approve Issue Draft?":label,help:p.name+" · "+i.title+" · Revision "+String(i.draftRevision)){
        if op.mode=="approve"{if i.adoption != nil{Text("Receipt-only. No provider creation or transferred PM approval.").small();Toggle("I confirm old dispatch is stopped and approve this exact handoff",isOn:$confirmHandoff)}else{Text("Approve this exact revision and scope. Configured adapter may create the provider issue once.").small()}}
        else if op.mode=="revise"{TextField("Title",text:$title);LabelCaps(value:"Exact Technical Body");TextEditor(text:$content).frame(height:160);LabelCaps(value:"Summary (Optional)");TextEditor(text:$ownerSummaryText).frame(height:80);LabelCaps(value:"What To Test (Optional)");TextEditor(text:$ownerTests).frame(height:90);LabelCaps(value:"Important Limitations (Optional)");TextEditor(text:$ownerLimits).frame(height:60)}
        else if ["feedback","split"].contains(op.mode){Text(op.mode=="split" ? "One distinct scope per line (2–8)":"Describe what should change.").small();TextEditor(text:$content).frame(height:120)}
        else{Text(op.mode=="queue.start" ? "Select this root; actual worker start remains separately verified.":"Retain issue history and apply the scoped queue action.").small()}
        if ["feedback","revise"].contains(op.mode){ScrollView{NativeAttachmentPicker(m:m,draft:attachments)}.frame(maxHeight:200)}
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:label,prominent:true,disabled:!m.writable || (op.mode=="approve" && i.adoption != nil && !confirmHandoff)){Task{if await save(){dismiss();if op.mode=="revise"{m.reopenCurrentDraft(i.id,previousRevision:i.draftRevision)}}}}}
    }}
    func save()async->Bool{
        var data:[String:Any]=["projectId":p.id,"issueId":i.id]
        var type:String
        if ["approve","feedback","split","revise"].contains(op.mode){data["draftRevision"]=i.draftRevision
            switch op.mode{case "approve":type="issue.approve";data["title"]=i.title;data["body"]=i.body;if i.adoption != nil{data["confirmHandoff"]=confirmHandoff}
            case "revise":type="issue.revise";data["title"]=title;data["body"]=content;if !ownerSummaryText.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty{data["ownerSummary"]=["summary":ownerSummaryText,"whatToTest":ownerTests.components(separatedBy:"\n").filter{!$0.trimmingCharacters(in:.whitespaces).isEmpty},"limitations":ownerLimits.components(separatedBy:"\n").filter{!$0.trimmingCharacters(in:.whitespaces).isEmpty}]}
            case "feedback":type="issue.feedback";data["feedback"]=content
            default:type="intake.split";data["scopes"]=content.components(separatedBy:"\n").map{$0.trimmingCharacters(in:.whitespacesAndNewlines)}.filter{!$0.isEmpty}.map{["title":String($0.prefix(160)),"body":$0]}}
        }else{type=op.mode;data["queueRevision"]=p.queueControl?.revision ?? 0}
        if ["feedback","revise"].contains(op.mode){guard let files=await m.upload(attachments,scope:UploadScope(projectId:p.id,kind:op.mode=="feedback" ? "issue_feedback":"issue_draft",sourceId:i.id+":"+String(i.draftRevision))) else{return false};data["artifactIds"]=files.map(\.id)}
        return await m.write(type,data,precondition:initialGuard)
    }
}

struct ManualRecoverySheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let i:ManagedIssue
    @Environment(\.dismiss) var dismiss
    @State var confirmed=false
    let initialGuard:String?
    init(m:WorkbenchStore,p:Project,i:ManagedIssue){self.m=m;self.p=p;self.i=i;initialGuard=m.guardFor("issue.reconcile_completed",["projectId":p.id,"issueId":i.id])}
    var body:some View{SheetShell(title:"Reconcile Prior PM",help:"Record the existing exact prior owner decision. No repeat merge or deployment."){
      if let r=i.manualRecovery?.proof{
        Text(i.title).font(.headline);Text(r.facts.priorApproval.quote).small();Text(r.facts.priorApproval.approvedAt+" · "+r.facts.priorApproval.sourceId).caption()
        Text("Candidate "+r.binding.candidate+" · Merge "+r.facts.mergeSha+" · Deployment "+r.facts.deploymentId).caption()
        ButtonP(title:"Qualification"){m.openURL(r.facts.qualificationUrl)};ButtonP(title:"Actual Release"){m.openURL(r.facts.releaseUrl)}
        Toggle("I confirm this exact prior manual PM approval and completed delivery.",isOn:$confirmed)
        ButtonP(title:"Record Reconciliation",prominent:true,disabled:!confirmed || !m.writable){Task{if await m.write("issue.reconcile_completed",["projectId":p.id,"issueId":i.id,"queueRevision":p.queueControl?.revision ?? 0,"draftRevision":i.draftRevision,"candidate":r.binding.candidate,"sourceId":r.facts.priorApproval.sourceId,"confirm":true],precondition:initialGuard){dismiss()}}}
      }
    }}
}

struct DeleteDraftSheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let i:ManagedIssue
    @Environment(\.dismiss) var dismiss
    @State var confirmed=false
    let initialGuard:String?
    init(m:WorkbenchStore,p:Project,i:ManagedIssue){self.m=m;self.p=p;self.i=i;initialGuard=m.guardFor("issue.delete_draft",["projectId":p.id,"issueId":i.id])}
    var body:some View{SheetShell(title:"Delete Draft",help:"Permanently discard only this exact unapproved draft. Shared source, attachments and other issues remain. No GitHub action."){
      Text(i.title).font(.headline);Text((i.displayId ?? i.id)+" · Draft Revision "+String(i.draftRevision)).caption()
      Toggle("I confirm permanent deletion of this exact draft.",isOn:$confirmed)
      Text(m.message).caption()
      HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Delete Draft",prominent:true,disabled:!confirmed || !m.writable){Task{if await m.write("issue.delete_draft",["projectId":p.id,"issueId":i.id,"draftRevision":i.draftRevision,"confirmDelete":true],precondition:initialGuard){dismiss()}}}}
    }}
}


struct CancelUnmaterializedSheet:View{
    @ObservedObject var m:WorkbenchStore;let p:Project;let i:ManagedIssue
    @Environment(\.dismiss) var dismiss
    @State var confirmed=false
    @State var reason=""
    let initialGuard:String?
    init(m:WorkbenchStore,p:Project,i:ManagedIssue){self.m=m;self.p=p;self.i=i;initialGuard=m.guardFor("issue.cancel_unmaterialized",["projectId":p.id,"issueId":i.id])}
    var body:some View{SheetShell(title:"Cancel Obsolete Request",help:"An exact complete provider lookup observed no matching issue. This does not prove a previous creation failed. Original approval, attempt and audit history remain; no provider write is repeated."){
      Text(i.title).font(.headline)
      if let lookup=i.supersessionLookup{
        Text("Lookup "+lookup.observedAt+" · "+(lookup.attemptOutcome ?? "No Creation Attempt")).caption()
        ButtonP(title:"Verified Lookup"){m.openURL(lookup.evidenceUrl)}
        TextField("Cancellation Reason",text:$reason)
        Toggle("I confirm cancellation of this exact obsolete request without deleting its history.",isOn:$confirmed)
        HStack{ButtonP(title:"Back"){dismiss()};Spacer();ButtonP(title:"Cancel Request",prominent:true,disabled:!confirmed || reason.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || !m.writable){Task{let attempt:Any=lookup.attemptId.map{$0 as Any} ?? NSNull();if await m.write("issue.cancel_unmaterialized",["projectId":p.id,"issueId":i.id,"draftRevision":i.draftRevision,"attemptId":attempt,"lookupId":lookup.id,"reason":reason,"confirmCancel":true],precondition:initialGuard){dismiss()}}}}
      }
      Text(m.message).caption()
    }}
}
