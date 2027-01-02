import SwiftUI
import Foundation
import AppKit

enum Section:String,CaseIterable,Identifiable {case today="Command Deck",projects="Projects",issues="Issue Library",reviews="Review Studio",activity="Activity"
    var id:String{rawValue}
    static var allCases:[Section]{[.today,.projects,.issues,.reviews,.activity]}
    var navAsset:String{switch self{case .today:return "nav-command-deck";case .projects:return "nav-projects";case .issues:return "nav-issues";case .reviews:return "nav-review";case .activity:return "nav-activity"}}
}
enum WorkbenchDetail:Equatable,Identifiable {
    case project(String), issueLibrary(String), issue(String), review(String), historicalWorkshop(String), history(String), milestone(String), attention, status(String)
    var recordID:String{switch self{case .project(let id),.issueLibrary(let id),.issue(let id),.review(let id),.historicalWorkshop(let id),.history(let id),.milestone(let id),.status(let id):return id;case .attention:return "attention"}}
    var id:String{switch self{case .project:return "project:"+recordID;case .issueLibrary:return "library:"+recordID;case .issue:return "issue:"+recordID;case .review:return "review:"+recordID;case .historicalWorkshop:return "historical-workshop:"+recordID;case .history:return "history:"+recordID;case .milestone:return "milestone:"+recordID;case .attention:return "attention";case .status:return "status:"+recordID}}
    var title:String{switch self{case .project:return "Project Details And Controls";case .issueLibrary:return "Issue Library";case .issue:return "Issue Details";case .review:return "Review Details";case .historicalWorkshop:return "Historical Conversation";case .history:return "Historical Review";case .milestone:return "Activity Details";case .attention:return "Needs Review";case .status:return "Issue Status"}}
}
enum LinkState {case disconnected,connecting,connected,failed}
@MainActor final class WorkbenchStore:ObservableObject {
    @Published var state:WorkbenchState = .empty
    @Published var link:LinkState = .disconnected
    @Published var message="Not connected"
    @Published var busy=false
    @Published var baseURL="http://127.0.0.1:8765"
    @Published var token=""
    @Published var section:Section = .today
    @Published var selected:String?
    @Published private(set) var detailStack:[WorkbenchDetail]=[]
    @Published private(set) var focusReturnVersion=0
    private(set) var focusReturnDetail:WorkbenchDetail?
    private(set) var focusReturnOrigin:String?
    var currentDetail:WorkbenchDetail?{detailStack.last}
    var detailOrigin:String{currentDetail?.id ?? "tab:"+section.rawValue}
    var detailPresented:Bool{!detailStack.isEmpty}
    @Published var lastSynced:Date?
    @Published var settingsOpen=false
    @Published var requestIssueOpen=false
    @Published var showConflict=false
    @Published var activityProjectColor=true {didSet{if persist{UserDefaults.standard.set(activityProjectColor,forKey:"Workbench.activityProjectColor")}}}
    @Published var activityStatusColor=true {didSet{if persist{UserDefaults.standard.set(activityStatusColor,forKey:"Workbench.activityStatusColor")}}}
    @Published var activityRaw=false {didSet{if persist{UserDefaults.standard.set(activityRaw,forKey:"Workbench.activityRaw")};if section == .activity{repairSelection()}}}
    @Published var activityQuery="" {didSet{if section == .activity{repairSelection()}}}
    @Published var historyProject=""
    @Published var historyKind=""
    var reviewHistoryEntries:[ReviewHistoryEntry]{(state.reviewHistory ?? []).filter{h in (historyProject.isEmpty || h.projectId==historyProject) && (historyKind.isEmpty || h.kind==historyKind) && (activityQuery.isEmpty || [h.title,h.displayId ?? "",h.recordId,h.kindLabel,h.outcome,projectName(h.projectId)].joined(separator:" ").localizedCaseInsensitiveContains(activityQuery))}}
    func historicalReference(_ id:String)->ReviewHistoryEntry?{let rows=state.reviewHistory ?? [];return rows.first{$0.id==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame} ?? rows.first{$0.recordId==id && $0.snapshot=="current"}}
    func selectHistory(_ id:String){guard let row=historicalReference(id) else{return};openDetail(.history(row.id))}
    var activityMilestones:[ActivityMilestone]{ActivityProjection.groups(state,raw:activityRaw).filter{g in activityQuery.isEmpty || g.events.contains{e in [e.event.summary,e.event.evidenceUrl,e.title,e.project,e.status].joined(separator:" ").localizedCaseInsensitiveContains(activityQuery)}}}

    private var sessionDrafts:[String:[String:String]]=[:]
    private var pendingMutationIDs:[String:String]=[:]
    private var pendingApprovals:[String:PendingApprovalIdentity]=[:]
    private var pendingApprovalAttempts:[String:Int]=[:]
    func savedDraft(_ key:String)->[String:String]{sessionDrafts[baseURL+"|"+key] ?? [:]}
    func stageDraft(_ key:String,_ value:[String:String]){sessionDrafts[baseURL+"|"+key]=value}
    func clearDraft(_ key:String){sessionDrafts.removeValue(forKey:baseURL+"|"+key)}
    let fixture:Bool
    private let persist:Bool
    private var generation=0
    private var quietInFlight=false
    private var scopedWorkspaceSupported:Bool?=nil
    private var session:URLSession?
    init(fixture:Bool=false,persist:Bool=false,session:URLSession?=nil){
        self.fixture=fixture;self.persist=persist;self.session=session
        if persist,let valid=UserDefaults.standard.string(forKey:"Workbench.baseURL"){baseURL=valid}
        if persist {let d=UserDefaults.standard;if d.object(forKey:"Workbench.activityProjectColor") != nil{activityProjectColor=d.bool(forKey:"Workbench.activityProjectColor")};if d.object(forKey:"Workbench.activityStatusColor") != nil{activityStatusColor=d.bool(forKey:"Workbench.activityStatusColor")};activityRaw=d.bool(forKey:"Workbench.activityRaw")}
        if fixture{state=Fixtures.state;link = .disconnected;message="Generic design fixture · not connected";section = .reviews;selected="r1"}
    }
    var writable:Bool{!fixture && link == .connected && !busy}
    var activelyWorkingProjects:[Project]{state.projects.filter{projectLane($0)=="working"}}
    var verificationPendingProjects:[Project]{state.projects.filter{projectLane($0)=="verifying"}}
    func projectActive(_ p:Project)->Bool{p.activeWorker(connected:link == .connected)}
    func projectLane(_ p:Project)->String{let raw=p.presentationStatus?.key ?? ProjectLanes.legacy[p.lane(connected:link == .connected)] ?? "verifying";return raw=="working" && !projectActive(p) ? "verifying":raw}
    func statusLabel(_ key:String)->String{state.statusCatalog?[key]?.label ?? ProjectLanes.label(key)}
    func projectLabel(_ p:Project)->String{statusLabel(projectLane(p))}
    func projectReason(_ p:Project)->String{if projectLane(p)=="verifying" && p.presentationStatus?.key=="working"{return link == .connected ? "Worker lease expired; retained ownership needs reconciliation":"Cannot verify current worker lease while disconnected"};return p.presentationStatus?.reason ?? p.laneReason}
    func issueLabel(_ i:ManagedIssue)->String{let k=i.presentationStatus?.key ?? ["draft":"needs_review","closed":"closed","retired":"canceled","superseded":"canceled","open":"queued","approved":"queued","changes_requested":"queued"][i.status] ?? "verifying";if k=="working",let p=state.projects.first(where:{$0.id==i.projectId}),!projectActive(p){return statusLabel("verifying")};return statusLabel(k)}
    func progressLabel(_ w:CommandProgress)->String{let k=w.presentationStatus?.key ?? "verifying";if k=="working",let p=state.projects.first(where:{$0.id==w.projectId}),!projectActive(p){return statusLabel("verifying")};return statusLabel(k)}
    // One authoritative server membership list, locally downgraded only when a
    // previously working lease has expired or the connection cannot verify it.
    var statusUnits:[CommandStatusUnit]{
        if let rows=state.commandDeck?.statusItems{return rows}
        var rows=(state.issues ?? []).filter{$0.batchRootId==nil && $0.plannedBatchId==nil}.map{i in
            let k=["draft":"needs_review","closed":"closed","retired":"canceled","superseded":"canceled","open":"queued","approved":"queued","changes_requested":"queued"][i.status] ?? "verifying";return CommandStatusUnit(id:i.id,kind:"issue",projectId:i.projectId,title:i.title,issueIds:[i.id],presentationStatus:i.presentationStatus ?? PresentationStatus(key:k,label:statusLabel(k),tone:"stale"))
        }
        for p in state.projects{for plan in p.batchAvailability?.plannedBatches ?? []{let k=plan.blockedReason==nil ? "queued":"blocked";rows.append(CommandStatusUnit(id:plan.id,kind:"planned_batch",projectId:p.id,title:"Planned Batch · \(plan.issueIds.count) Issues",issueIds:plan.issueIds,presentationStatus:PresentationStatus(key:k,label:statusLabel(k),tone:k=="blocked" ? "blocked":"waiting",reason:plan.blockedReason)))}}
        return rows
    }
    func unitKey(_ item:CommandStatusUnit)->String{let k=item.presentationStatus.key;if k=="working",let p=state.projects.first(where:{$0.id==item.projectId}),!projectActive(p){return "verifying"};return k}
    func unitReason(_ item:CommandStatusUnit)->String{if item.presentationStatus.key=="working" && unitKey(item)=="verifying"{return link == .connected ? "Worker lease expired; retained ownership needs reconciliation":"Cannot verify current worker lease while disconnected"};return item.presentationStatus.reason ?? ""}
    func statusUnits(_ key:String)->[CommandStatusUnit]{statusUnits.filter{unitKey($0)==key}}
    func statusCount(_ key:String)->Int{statusUnits(key).count}
    func activeProgress(_ row:CommandProgress)->Bool{let k=row.presentationStatus?.key;if k=="working",let p=state.projects.first(where:{$0.id==row.projectId}),!projectActive(p){return false};return row.activeEvidence ?? (row.working || (row.releaseLabel != nil && ["deploying","verifying"].contains(k ?? "")))}
    var workInProgress:[CommandProgress]{(state.commandDeck?.progress ?? []).filter{activeProgress($0)}}
    func selectedProgress(_ id:String)->CommandProgress?{state.commandDeck?.progress?.first(where:{$0.id==id})}
    var waitingStatusUnits:[CommandStatusUnit]{let active=Set(workInProgress.map{$0.id});return statusUnits.filter{u in let k=unitKey(u);return !active.contains(u.id) && (["queued","blocked","on_hold","verifying"].contains(k) || (k=="needs_review" && selectedProgress(u.id) != nil))}}
    var attention:[CommandAttention] {
        if let deck=state.commandDeck{return deck.attention.filter{a in a.kind != "workshop" || state.reviews.contains{$0.id==a.targetId && $0.mode=="workshop" && $0.status=="pending"}}}
        var result:[CommandAttention]=[]
        for r in pendingPM{result.append(CommandAttention(id:"pm:"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind:"pm_testing",actionLabel:"Open Showcase",createdAt:""))}
        for r in pendingQuestions{result.append(CommandAttention(id:"q:"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind:"question",actionLabel:"Answer Question",createdAt:""))}
        for r in state.reviews.filter({$0.status=="pending"}){result.append(CommandAttention(id:"r:"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind:"visual",actionLabel:"Compare Options",createdAt:""))}
        return result
    }
    func openAttention(_ a:CommandAttention){selectReview(a.targetId)}
    func nextAction(_ id:String)->CommandProjectAction?{state.commandDeck?.projectActions.first{$0.projectId==id}}
    var pendingPM:[PMReview]{(state.pmReviews ?? []).filter{$0.status=="pending"}}
    var pendingQuestions:[StructuredQuestion]{(state.questions ?? []).filter{$0.status=="pending"}}
    var reviewAttention:[CommandAttention]{attention.filter{$0.actionLabel != "Review Stale Candidate"}}
    var pendingCount:Int{reviewAttention.count}
    var firstReviewId:String?{reviewAttention.first?.targetId}
    var pending:[Review]{state.reviews.filter{$0.status=="pending"}}
    var running:[Workstream]{state.workstreams.filter{$0.status=="running" && !$0.stale}}
    var stale:[Workstream]{state.workstreams.filter{$0.stale}}
    var blockers:[Workstream]{state.workstreams.filter{["blocked","waiting"].contains($0.status)}}
    func projectName(_ id:String?)->String{state.projects.first{$0.id==id}?.name ?? "Unassigned"}
    func openRequestIssue(){requestIssueOpen=true}
    var requestIssueProjectID:String{
        if let current=currentDetail{
            switch current{
            case .project(let id),.issueLibrary(let id):if state.projects.contains(where:{$0.id==id && $0.identity != nil}){return id}
            case .issue(let id):if let i=state.issues?.first(where:{$0.id==id}),state.projects.contains(where:{$0.id==i.projectId && $0.identity != nil}){return i.projectId}
            default:break
            }
        }
        if section == .issues || section == .projects,let id=selected,state.projects.contains(where:{$0.id==id && $0.identity != nil}){return id}
        return ""
    }
    private var requestedView:String {
        if let detail=currentDetail {switch detail{case .history,.milestone:return "detail";case .project,.issueLibrary,.issue:return "issues";case .historicalWorkshop:return "detail";case .review,.attention:return "reviews";case .status:return "today"}}
        switch section{case .today:return "today";case .projects:return "projects";case .issues:return "issues";case .reviews:return "reviews";case .activity:return "activity"}
    }
    func closeAllDetails(){detailStack=[]}
    func openDetail(_ next:WorkbenchDetail){
        if currentDetail==next{return}
        if let earlier=detailStack.firstIndex(of:next){detailStack=Array(detailStack.prefix(earlier+1));return}
        detailStack.append(next);Task{await self.quietRefresh()}
    }
    func closeDetail(){
        guard let previous=detailStack.popLast() else{return}
        focusReturnDetail=previous;focusReturnOrigin=detailOrigin;focusReturnVersion+=1;Task{await self.quietRefresh()}
    }
    func changeSection(_ s:Section){closeAllDetails();section=s;selected=nil
        switch s{case .reviews:selected=firstReviewId;case .projects:selected=state.projects.first?.id;case .issues:selected=state.projects.first{$0.identity != nil}?.id;case .activity:selected=activityMilestones.first?.id;case .today:break};Task{await self.quietRefresh()}
    }
    func selectReview(_ id:String){
        if let a=reviewAttention.first(where:{$0.targetId==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame}){openDetail(.review(a.targetId));return}
        if let r=state.reviews.first(where:{($0.id==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame) && $0.mode=="workshop" && ["draft","pending"].contains($0.status)}){openDetail(.review(r.id));return}
        if historicalReference(id) != nil{selectHistory(id);return}
        if !fixture{Task{await self.resolveHistoricalReview(id)}}
    }
    // A previous iteration / old review URL can come from the active inbox
    // where settled decisions are deliberately omitted. Fetch owner history
    // only on this explicit navigation and never redirect the originating tab.
    private func resolveHistoricalReview(_ id:String)async{
        guard !fixture,!busy,link == .connected else{return}
        let g=generation,origin=section,priorDetails=detailStack
        do{
            let detail=try await client().fetchView("detail")
            guard generation==g,!busy,section==origin,detailStack==priorDetails,detail.revision>=state.revision else{return}
            let rows=detail.reviewHistory ?? []
            guard let row=rows.first(where:{$0.id==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame}) ?? rows.first(where:{$0.recordId==id && $0.snapshot=="current"}) else{return}
            state=detail;lastSynced=Date();openDetail(.history(row.id))
        }catch{if generation==g && section==origin && detailStack==priorDetails{message="Historical review unavailable · "+error.localizedDescription}}
    }
    // Old conversation links never reopen the retired composer.
    func selectLegacyWorkshop(_ id:String){
        if let r=state.reviews.first(where:{$0.id==id && $0.mode=="workshop" && ["draft","pending"].contains($0.status)}){selectReview(r.id);return}
        if historicalReference(id) != nil{selectHistory(id);return}
        if id.hasPrefix("workshop:"),!fixture{Task{await self.resolveHistoricalReview(id)};return}
        openDetail(.historicalWorkshop(id))
    }
    func selectProject(_ id:String){guard state.projects.contains(where:{$0.id==id}) else{return};openDetail(.project(id))}
    func selectIssues(_ id:String){guard state.projects.contains(where:{$0.id==id && $0.identity != nil}) else{return};openDetail(.issueLibrary(id))}
    func selectIssue(_ id:String,projectId:String){
        if (state.issues ?? []).contains(where:{$0.id==id && $0.projectId==projectId}){openDetail(.issue(id))}
        else{selectIssues(projectId)}
    }
    func selectMilestone(_ id:String){guard milestone(id) != nil else{return};openDetail(.milestone(id))}
    func milestone(_ id:String)->ActivityMilestone?{let groups=ActivityProjection.groups(state,raw:activityRaw);return groups.first{$0.id==id || $0.events.contains(where:{$0.event.id==id})}}
    func reopenCurrentDraft(_ id:String,previousRevision:Int){
        guard state.issues?.contains(where:{$0.id==id && $0.status=="draft" && $0.draftRevision==previousRevision+1})==true else{return}
        selectReview(id)
    }
    func client()throws->APIClient{let ep=try APIEndpoint(baseURL);try ep.requireNativeSupport();return APIClient(base:ep,token:token,session:session)}
    func configure(_ base:String,_ bearer:String)async {
        guard !busy else{return}
        do{let ep=try APIEndpoint(base);if ep.isManagedChatGPTSite{
            generation+=1;state = .empty;lastSynced=nil;token="";baseURL=ep.url.absoluteString;selected=nil;closeAllDetails();sessionDrafts.removeAll();pendingMutationIDs.removeAll();pendingApprovals.removeAll();pendingApprovalAttempts.removeAll();link = .failed;message=APIError.siteBrowserOnly.localizedDescription;return
        };guard bearer.utf8.count<=AccessJWT.maxLength,!bearer.contains("\n"),!bearer.contains("\r") else{throw APIError.invalidURL}}
        catch{message=error.localizedDescription;link = .failed;return}
        if base != baseURL || bearer != token{sessionDrafts.removeAll();pendingMutationIDs.removeAll();pendingApprovals.removeAll();pendingApprovalAttempts.removeAll()}
        generation+=1;scopedWorkspaceSupported=nil;state = .empty;lastSynced=nil;baseURL=base;token=bearer;link = .disconnected;selected=nil;closeAllDetails()
        if persist{UserDefaults.standard.set(base,forKey:"Workbench.baseURL")}
        await refresh()
    }
    func refresh()async{
        guard !fixture,!busy else{return};busy=true;link = .connecting;message="Connecting…"
        generation+=1;let g=generation
        defer{if generation==g{busy=false}}
        do{let view=requestedView;let updated=try await client().fetchView(view);guard generation==g else{return};scopedWorkspaceSupported=updated.workspaceViewVersion==3;state=updated;lastSynced=Date();link = .connected;message="Connected · revision \(updated.revision)";repairSelection();await reconcileApprovals(try client())}
        catch{guard generation==g else{return};link = .failed;message="Disconnected · "+error.localizedDescription}
    }
    func quietRefresh()async{
        guard !fixture,!busy,!quietInFlight,!settingsOpen,(link == .connected || (link == .failed && lastSynced != nil)) else{return}
        quietInFlight=true;let g=generation;defer{quietInFlight=false}
        do{let view=requestedView;let c=try client();let updated:WorkbenchState;if scopedWorkspaceSupported==false{updated=try await c.fetch()}else{updated=try await c.fetchView(view,known:state)};guard generation==g,!busy,view==requestedView,updated.revision>=state.revision else{return};scopedWorkspaceSupported=updated.workspaceViewVersion==3
            if updated != state{state=updated;repairSelection()};lastSynced=Date();if !pendingApprovals.isEmpty{await reconcileApprovals(try client())};if link != .connected{link = .connected;message="Connected · revision \(updated.revision)"}
        }catch{if generation==g && !busy{link = .failed;message="Disconnected · "+error.localizedDescription}}
    }
    func guardKey(_ type:String,_ p:[String:Any])->String?{
        let id=p["id"] as? String ?? "",project=p["projectId"] as? String ?? "",issue=p["issueId"] as? String ?? ""
        if type=="project.create"{return "create"};if type=="project.update"{return "project-edit:"+id}
        if ["project.shelf","project.unshelf","worker.control"].contains(type){return "project-life:"+(id.isEmpty ? project:id)}
        if type=="ci.configure"{return "ci:"+project}
        if type.hasPrefix("queue."){return "queue:"+project}
        if type=="issue.cancel_unmaterialized"{return "supersession:"+issue}
        if ["issue.retire","issue.reconcile_completed"].contains(type){return "retirement:"+issue}
        if type.hasPrefix("issue.") && type != "issue.adopt_request" || type=="intake.split" || type=="pm.publish"{return "issue:"+issue}
        if type=="pm.decide"{return "pm:"+id};if type=="question.respond"{return "question:"+id};if ["workstream.update","workstream.remove_orphan"].contains(type){return "workstream:"+id}
        if type=="review.workshop_save"{let k="review:workshop:"+(p["draftId"] as? String ?? "");return state.actionGuards?[k] != nil ? k:"project-source:"+project}
        if type.hasPrefix("review.") && type != "review.create"{return "review:"+id}
        if type.hasPrefix("guide."){return "guide:"+project};if type.hasPrefix("adapter."){return "adapter:"+project}
        if type=="event.record" && project.isEmpty{return "unassigned"}
        return project.isEmpty ? nil:"project-source:"+project
    }
    func guardFor(_ type:String,_ p:[String:Any])->String?{guard let k=guardKey(type,p) else{return nil};return state.actionGuards?[k]}
    private func reconcileApprovals(_ c:APIClient)async {
        let g=generation;for (id,pending) in pendingApprovals {let attempts=pendingApprovalAttempts[id] ?? 0;if attempts>=3{continue};pendingApprovalAttempts[id]=attempts+1;do{let receipt=try await c.approvalReceipt(pending);guard generation==g else{return};if receipt.confirms(pending.id,pending.digest){pendingApprovals.removeValue(forKey:id);pendingApprovalAttempts.removeValue(forKey:id);message="Approval saved · revision \(receipt.revision)"}}catch APIError.conflict(_, _){if generation==g{pendingApprovals.removeValue(forKey:id);message="Approval receipt conflicted. Review the current exact scope."}}catch{}}
    }
    // Conflict recovery is exceptional: a settled review is intentionally absent
    // from the polling view. Read the owner-authorized historical projection once
    // and invalidate prior in-flight polling results before repairing the detail.
    private func refreshConflict(_ detail:String?)async {
        generation+=1;let g=generation
        defer{if generation==g{busy=false}}
        do{let updated=try await client().fetchView("detail");guard generation==g else{return};state=updated;lastSynced=Date();link = .connected;repairSelection(refreshDetail:false);showConflict=true;message=(detail ?? "Conflict")+" · refreshed server state. Review before retrying."}
        catch{if generation==g{showConflict=true;message=(detail ?? "Conflict")+" · current server state unavailable. Reconnect before retrying.";link = .failed}}
    }
    // The verified receipt confirms the write immediately. Refresh the small
    // originating view before returning to the caller, without ever converting
    // a committed receipt into failure when the subsequent read is unavailable.
    private func finishConfirmedApproval(_ c:APIClient)async {
        message="Approval saved"
        generation+=1;let g=generation
        defer{if generation==g{busy=false}}
        do{let updated=try await c.fetchView(requestedView);guard generation==g else{return};state=updated;lastSynced=Date();link = .connected;repairSelection(refreshDetail:false)}
        catch{if generation==g{message="Approval saved · view refresh pending";Task{await Task.yield();await self.quietRefresh()}}}
    }
    private func writeCompactApproval(_ type:String,_ payload:[String:Any],guardToken:String,generation g:Int)async->Bool {
        let id=UUID().uuidString.lowercased();do{let c=try client(),digest=try approvalReceiptDigest(type:type,payload:payload,guardToken:guardToken),pending=PendingApprovalIdentity(id:id,digest:digest);if let prior=pendingApprovals.values.first(where:{$0.digest==digest}){if let receipt=try? await c.approvalReceipt(prior),receipt.confirms(prior.id,prior.digest){pendingApprovals.removeValue(forKey:prior.id);await finishConfirmedApproval(c);return true};message="Approval outcome unknown. Review current scope before another confirmation.";return false};guard pendingApprovals.count<8 else{message="Pending approvals are being reconciled.";return false};pendingApprovals[id]=pending;var confirmed=false;do{let receipt=try await c.compactApproval(revision:state.revision,type:type,payload:payload,guardToken:guardToken,actionId:id);confirmed=receipt.confirms(id,digest)}catch APIError.conflict(_,let detail){pendingApprovals.removeValue(forKey:id);await refreshConflict(detail ?? "Approval conflict");return false}catch APIError.http(let status,let detail) where (400...499).contains(status){pendingApprovals.removeValue(forKey:id);message="Approval rejected · "+detail;return false}catch{if let receipt=try? await c.approvalReceipt(pending){confirmed=receipt.confirms(id,digest)}};guard generation==g else{return false};if confirmed{pendingApprovals.removeValue(forKey:id);await finishConfirmedApproval(c);return true};message="Approval outcome unknown. Checking the exact confirmation automatically.";return false}catch{message="Approval could not be confirmed.";return false}
    }
    func write(_ type:String,_ payload:[String:Any],precondition:String?=nil)async->Bool {
        guard writable else{message="Connect before making changes.";return false}
        busy=true;let g=generation
        defer{if generation==g{busy=false}}
        let token=precondition ?? guardFor(type,payload)
        if state.workspaceViewVersion==3,["review.decide","review.workshop_decide","issue.approve","pm.decide"].contains(type),token==nil{await refreshConflict("Exact review is no longer available for this action");return false}
        if state.approvalReceiptVersion==3,["issue.approve","pm.decide"].contains(type),let token{return await writeCompactApproval(type,payload,guardToken:token,generation:g)}
        let key=(try? JSONSerialization.data(withJSONObject:["type":type,"payload":payload,"precondition":token ?? ""],options:.sortedKeys)).flatMap{String(data:$0,encoding:.utf8)} ?? UUID().uuidString
        let actionId=token.map{_ in pendingMutationIDs[key] ?? UUID().uuidString};if let actionId{pendingMutationIDs[key]=actionId}
        do{let updated=try await client().action(revision:state.revision,type:type,payload:payload,guardToken:token,actionId:actionId);guard generation==g else{return false}
            pendingMutationIDs.removeValue(forKey:key)
            state=updated;lastSynced=Date();message="Saved · revision \(updated.revision)";repairSelection();return true
        }catch APIError.conflict(_,let detail){
            if generation==g{
                await refreshConflict(detail)
            }
            return false
        }catch APIError.http(let code,let detail) where (400...499).contains(code){if generation==g{message="Not saved · "+detail};return false}
        catch{if generation==g{link = .failed;message="Not saved · "+error.localizedDescription};return false}
    }
    func upload(_ draft:NativeAttachmentDraft,scope:UploadScope)async->[UploadFileReceipt]?{
        guard writable else{message="Connect before uploading";return nil}
        busy=true;let g=generation;defer{if generation==g{busy=false}}
        do{let c=try client(),result=try await draft.seal(c,scope);guard generation==g else{return nil};if !result.isEmpty{state=try await c.fetch();lastSynced=Date();repairSelection()};return result}
        catch{if generation==g{message=error.localizedDescription};return nil}
    }
    func validDetail(_ d:WorkbenchDetail)->Bool{
        switch d{
        case .project(let id):return state.projects.contains{$0.id==id}
        case .issueLibrary(let id):return state.projects.contains{$0.id==id && $0.identity != nil}
        case .issue(let id):return (state.issues ?? []).contains{$0.id==id}
        case .review(let id):return reviewAttention.contains{$0.targetId==id} || state.reviews.contains{$0.id==id && $0.mode=="workshop" && ["draft","pending"].contains($0.status)}
        case .historicalWorkshop:return true
        case .history(let id):return (state.reviewHistory ?? []).contains{$0.id==id}
        case .milestone(let id):return milestone(id) != nil
        case .attention,.status:return true
        }
    }
    func repairSelection(refreshDetail:Bool=true){
        // A successful review action removes that now-resolved actionable
        // layer, not the originating tab. Historical details are explicit
        // read-only layers and are never auto-opened as a completion redirect.
        if let index=detailStack.firstIndex(where:{!validDetail($0)}){
            let removed=detailStack[index];detailStack=Array(detailStack.prefix(index))
            focusReturnDetail=removed;focusReturnOrigin=detailOrigin;focusReturnVersion+=1;if refreshDetail{Task{await self.quietRefresh()}}
        }
        switch section{
        case .projects:if !state.projects.contains(where:{$0.id==selected}){selected=state.projects.first?.id}
        case .issues:if !state.projects.contains(where:{$0.id==selected && $0.identity != nil}){selected=state.projects.first{$0.identity != nil}?.id}
        case .reviews:if !reviewAttention.contains(where:{$0.targetId==selected}){selected=firstReviewId}
        case .activity:if !activityMilestones.contains(where:{$0.id==selected}){selected=activityMilestones.first(where:{$0.events.contains(where:{$0.event.id==selected})})?.id ?? activityMilestones.first?.id}
        case .today:break
        }
    }
    // Recognize both legacy and origin-bearing Workbench links only for the
    // exact configured service, never for other projects or Canary origins.
    func openInternalDetailURL(_ url:URL)->Bool{
        guard url.user==nil,url.password==nil,let base=try? APIEndpoint(baseURL),base.sameOrigin(url),
              url.path.trimmingCharacters(in:CharacterSet(charactersIn:"/"))==base.url.path.trimmingCharacters(in:CharacterSet(charactersIn:"/")),
              url.query==nil,let fragment=URLComponents(url:url,resolvingAgainstBaseURL:false)?.percentEncodedFragment else{return false}
        let parts=fragment.split(separator:"/",omittingEmptySubsequences:false).map(String.init)
        if parts==["capture"] || parts==["workshops"]{openDetail(.historicalWorkshop("retired:"+parts[0]));return true}
        let detailParts=parts.count==4 && parts[1]=="detail" ? Array(parts.suffix(2)):parts
        guard detailParts.count==2,let id=detailParts[1].removingPercentEncoding,!id.isEmpty else{return false}
        switch detailParts[0]{
        case "projects":selectProject(id)
        case "issues":if let i=state.issues?.first(where:{$0.id==id}){selectIssue(i.id,projectId:i.projectId)}else{selectIssues(id)}
        case "reviews":selectReview(id)
        case "workshops":selectLegacyWorkshop(id)
        case "capture":openDetail(.historicalWorkshop("retired:capture:"+id))
        case "activity":if historicalReference(id) != nil{selectHistory(id)}else{selectMilestone(id)}
        default:return false
        }
        return true
    }
    func openReviewURL(_ raw:String){
        guard let u=URL(string:raw),let host=u.host?.lowercased(),u.user==nil,u.password==nil,u.scheme=="https" || (u.scheme=="http" && ["localhost","127.0.0.1","::1","[::1]"].contains(host)) else{return};if !openInternalDetailURL(u){NSWorkspace.shared.open(u)}
    }
    func openURL(_ raw:String){
        guard let url=URL(string:raw),url.host != nil,url.user==nil,url.password==nil,(url.scheme?.lowercased()=="https" || ((try? APIEndpoint(baseURL).sameOrigin(url)) == true)) else{return}
        if !openInternalDetailURL(url){NSWorkspace.shared.open(url)}
    }
}
enum Fixtures {
    static let state=WorkbenchState(schemaVersion:1,revision:7,
      projects:[Project(id:"p1",name:"Atlas",description:"Offline mapping tool",status:"active",objective:"Ship a tested preview",sourceUrl:"https://example.com/project"),Project(id:"p2",name:"Field Notes",description:"Research notebook",status:"waiting",objective:"Organize the notes",sourceUrl:"")],
      workstreams:[Workstream(id:"w1",projectId:"p1",title:"Map rendering",status:"running",nextStep:"Verify phone viewport",updatedAt:"2026-01-01T12:00:00Z",evidenceUrl:""),Workstream(id:"w2",projectId:"p2",title:"Notebook import",status:"blocked",nextStep:"Choose file format",updatedAt:"2026-01-01T12:00:00Z",evidenceUrl:""),Workstream(id:"w3",projectId:"p1",title:"Legend contrast",status:"verified",nextStep:"Retest next revision",updatedAt:"2026-01-01T12:00:00Z",evidenceUrl:"https://example.com/evidence")],
      reviews:[Review(id:"r1",projectId:"p1",title:"Choose map styling",description:"Compare two original previews. Prioritize legibility at small sizes and a clear visual hierarchy.",status:"pending",options:[ReviewOption(id:"a",label:"A — Paper",description:"Light terrain, high contrast labels.",mediaUrl:"/assets/paper.svg"),ReviewOption(id:"b",label:"B — Night",description:"Dark styling, quieter contours.",mediaUrl:"/assets/night.svg")],decision:nil),
      Review(id:"r2",projectId:"p2",title:"Select note layout",description:"No media submitted yet.",status:"pending",options:[ReviewOption(id:"a",label:"A — Single column",description:"Keep reading order simple.",mediaUrl:""),ReviewOption(id:"b",label:"B — Split",description:"Add reference panel.",mediaUrl:"")],decision:nil)],
      captures:[Capture(id:"c1",projectId:nil,text:"Try a revised onboarding flow.",createdAt:"2026-01-01T12:00:00Z"),Capture(id:"c2",projectId:"p1",text:"Explore an offline map export.",createdAt:"2026-01-01T11:00:00Z")],
      events:[Event(id:"e1",projectId:"p1",type:"workstream.update",summary:"Map rendering ready for viewport tests",createdAt:"2026-01-01T12:00:00Z",evidenceUrl:"",title:"Map rendering",entityId:"w1",status:"running",nextStep:"Verify phone viewport",reporterLabel:"Example agent"),Event(id:"e2",projectId:"p1",type:"workstream.update",summary:"Legend contrast marked verified",createdAt:"2026-01-01T11:00:00Z",evidenceUrl:"https://example.com/evidence",title:"Legend contrast",entityId:"w3",status:"verified",nextStep:"Retest next revision") ,Event(id:"e3",projectId:"p1",type:"workstream.create",summary:"Queued: Map rendering",createdAt:"2026-01-01T11:40:00Z",evidenceUrl:"",title:"Map rendering",entityId:"w1",status:"queued",nextStep:"Begin viewport test"),Event(id:"e4",projectId:"p2",type:"workstream.update",summary:"Import blocked: choose an acceptable file format",createdAt:"2026-01-01T11:30:00Z",evidenceUrl:"",title:"Notebook import",entityId:"w2",status:"blocked",nextStep:"Choose file format")])
}
