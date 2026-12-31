import SwiftUI
import Foundation
import AppKit

enum Section:String,CaseIterable,Identifiable {case today="Command Deck",projects="Projects",issues="Issue Library",reviews="Review Studio",workshops="Workshops",activity="Activity",capture="Capture"
    var id:String{rawValue}
    // Capture remains a legacy route alias, never a navigation destination.
    static var allCases:[Section]{[.today,.projects,.issues,.reviews,.workshops,.activity]}
    var navAsset:String{switch self{case .today:return "nav-command-deck";case .projects:return "nav-projects";case .issues:return "nav-issues";case .reviews:return "nav-review";case .workshops:return "nav-workshops";case .activity:return "nav-activity";case .capture:return ""}}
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
    @Published var projectLayerOpen=false
    @Published var reviewLayerOpen=false
    @Published var lastSynced:Date?
    @Published var settingsOpen=false
    @Published var captureOpen=false
    @Published var showConflict=false
    @Published var activityProjectColor=true {didSet{if persist{UserDefaults.standard.set(activityProjectColor,forKey:"Workbench.activityProjectColor")}}}
    @Published var activityStatusColor=true {didSet{if persist{UserDefaults.standard.set(activityStatusColor,forKey:"Workbench.activityStatusColor")}}}
    @Published var activityRaw=false {didSet{if persist{UserDefaults.standard.set(activityRaw,forKey:"Workbench.activityRaw")};if section == .activity{repairSelection()}}}
    @Published var activityQuery="" {didSet{if section == .activity{repairSelection()}}}
    @Published var historyProject=""
    @Published var historyKind=""
    var reviewHistoryEntries:[ReviewHistoryEntry]{(state.reviewHistory ?? []).filter{h in (historyProject.isEmpty || h.projectId==historyProject) && (historyKind.isEmpty || h.kind==historyKind) && (activityQuery.isEmpty || [h.title,h.displayId ?? "",h.recordId,h.kindLabel,h.outcome,projectName(h.projectId)].joined(separator:" ").localizedCaseInsensitiveContains(activityQuery))}}
    func historicalReference(_ id:String)->ReviewHistoryEntry?{let rows=state.reviewHistory ?? [];return rows.first{$0.id==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame} ?? rows.first{$0.recordId==id && $0.snapshot=="current"}}
    func selectHistory(_ id:String){guard let row=historicalReference(id) else{return};projectLayerOpen=false;reviewLayerOpen=true;section = .activity;selected=row.id}
    var activityMilestones:[ActivityMilestone]{ActivityProjection.groups(state,raw:activityRaw).filter{g in activityQuery.isEmpty || g.events.contains{e in [e.event.summary,e.event.evidenceUrl,e.title,e.project,e.status].joined(separator:" ").localizedCaseInsensitiveContains(activityQuery)}}}

    private var sessionDrafts:[String:[String:String]]=[:]
    private var pendingMutationIDs:[String:String]=[:]
    func savedDraft(_ key:String)->[String:String]{sessionDrafts[baseURL+"|"+key] ?? [:]}
    func stageDraft(_ key:String,_ value:[String:String]){sessionDrafts[baseURL+"|"+key]=value}
    func clearDraft(_ key:String){sessionDrafts.removeValue(forKey:baseURL+"|"+key)}
    let fixture:Bool
    private let persist:Bool
    private var generation=0
    private var quietInFlight=false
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
    var attention:[CommandAttention] {
        if let deck=state.commandDeck{return deck.attention}
        var result:[CommandAttention]=[]
        for r in pendingPM{result.append(CommandAttention(id:"pm:"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind:"pm_testing",actionLabel:"Open Showcase",createdAt:""))}
        for r in pendingQuestions{result.append(CommandAttention(id:"q:"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind:"question",actionLabel:"Answer Question",createdAt:""))}
        for r in state.reviews.filter({$0.status=="pending"}){result.append(CommandAttention(id:"r:"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind:r.mode=="workshop" ? "workshop":"visual",actionLabel:"Compare Options",createdAt:""))}
        return result
    }
    func openAttention(_ a:CommandAttention){if a.kind=="workshop"{selectWorkshop(a.targetId)}else{selectReview(a.targetId)}}
    func nextAction(_ id:String)->CommandProjectAction?{state.commandDeck?.projectActions.first{$0.projectId==id}}
    var pendingPM:[PMReview]{(state.pmReviews ?? []).filter{$0.status=="pending"}}
    var pendingQuestions:[StructuredQuestion]{(state.questions ?? []).filter{$0.status=="pending"}}
    var reviewAttention:[CommandAttention]{attention.filter{$0.kind != "workshop" && $0.actionLabel != "Review Stale Candidate"}}
    var pendingCount:Int{reviewAttention.count}
    var firstReviewId:String?{reviewAttention.first?.targetId}
    var pending:[Review]{state.reviews.filter{$0.status=="pending" && $0.mode != "workshop"}}
    var running:[Workstream]{state.workstreams.filter{$0.status=="running" && !$0.stale}}
    var stale:[Workstream]{state.workstreams.filter{$0.stale}}
    var blockers:[Workstream]{state.workstreams.filter{["blocked","waiting"].contains($0.status)}}
    func projectName(_ id:String?)->String{state.projects.first{$0.id==id}?.name ?? "Unassigned"}
    func openCapture(){captureOpen=true}
    func changeSection(_ s:Section){if s == .capture{openCapture();return};projectLayerOpen=false;reviewLayerOpen=false;section=s;selected=nil
        switch s{case .reviews:selected=firstReviewId;case .workshops:selected=state.workshopSessions?.first?.id ?? state.reviews.first(where:{$0.mode=="workshop"})?.id;case .projects:selected=state.projects.first?.id;case .issues:selected=state.projects.first{$0.identity != nil}?.id;case .activity:selected=activityMilestones.first?.id;case .capture,.today:break}
    }
    func selectReview(_ id:String){if let a=reviewAttention.first(where:{$0.targetId==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame}){projectLayerOpen=false;reviewLayerOpen=true;section = .reviews;selected=a.targetId;return};if let r=state.reviews.first(where:{($0.id==id || $0.displayId?.caseInsensitiveCompare(id) == .orderedSame) && $0.mode=="workshop" && ["draft","pending"].contains($0.status)}){selectWorkshop(r.id);return};if historicalReference(id) != nil{selectHistory(id)}}
    func selectWorkshop(_ id:String){if historicalReference(id) != nil && !(state.workshopSessions ?? []).contains(where:{$0.id==id}){selectHistory(id);return};projectLayerOpen=false;reviewLayerOpen=true;section = .workshops;selected=id}
    func selectProject(_ id:String){reviewLayerOpen=false;section = .projects;selected=id;projectLayerOpen=true}
    func selectIssues(_ id:String){projectLayerOpen=false;reviewLayerOpen=false;section = .issues;selected=id}
    func reopenCurrentDraft(_ id:String,previousRevision:Int){
        guard state.issues?.contains(where:{$0.id==id && $0.status=="draft" && $0.draftRevision==previousRevision+1})==true else{return}
        selectReview(id)
    }
    func client()throws->APIClient{let ep=try APIEndpoint(baseURL);try ep.requireNativeSupport();return APIClient(base:ep,token:token,session:session)}
    func configure(_ base:String,_ bearer:String)async {
        guard !busy else{return}
        do{let ep=try APIEndpoint(base);if ep.isManagedChatGPTSite{
            generation+=1;state = .empty;lastSynced=nil;token="";baseURL=ep.url.absoluteString;selected=nil;projectLayerOpen=false;reviewLayerOpen=false;sessionDrafts.removeAll();pendingMutationIDs.removeAll();link = .failed;message=APIError.siteBrowserOnly.localizedDescription;return
        };guard bearer.utf8.count<=AccessJWT.maxLength,!bearer.contains("\n"),!bearer.contains("\r") else{throw APIError.invalidURL}}
        catch{message=error.localizedDescription;link = .failed;return}
        if base != baseURL || bearer != token{sessionDrafts.removeAll();pendingMutationIDs.removeAll()}
        generation+=1;state = .empty;lastSynced=nil;baseURL=base;token=bearer;link = .disconnected;selected=nil;projectLayerOpen=false;reviewLayerOpen=false
        if persist{UserDefaults.standard.set(base,forKey:"Workbench.baseURL")}
        await refresh()
    }
    func refresh()async{
        guard !fixture,!busy else{return};busy=true;link = .connecting;message="Connecting…"
        generation+=1;let g=generation
        defer{if generation==g{busy=false}}
        do{let updated=try await client().fetch();guard generation==g else{return};state=updated;lastSynced=Date();link = .connected;message="Connected · revision \(updated.revision)";repairSelection()}
        catch{guard generation==g else{return};link = .failed;message="Disconnected · "+error.localizedDescription}
    }
    func quietRefresh()async{
        guard !fixture,!busy,!quietInFlight,!settingsOpen,(link == .connected || (link == .failed && lastSynced != nil)) else{return}
        quietInFlight=true;let g=generation;defer{quietInFlight=false}
        do{let updated=try await client().fetch();guard generation==g,!busy,updated.revision>=state.revision else{return}
            if updated != state{state=updated;repairSelection()};lastSynced=Date();if link != .connected{link = .connected;message="Connected · revision \(updated.revision)"}
        }catch{if generation==g && !busy{link = .failed;message="Disconnected · "+error.localizedDescription}}
    }
    func guardKey(_ type:String,_ p:[String:Any])->String?{
        let id=p["id"] as? String ?? "",project=p["projectId"] as? String ?? "",issue=p["issueId"] as? String ?? ""
        if type=="project.create"{return "create"};if type=="project.update"{return "project-edit:"+id}
        if ["project.shelf","project.unshelf","worker.control"].contains(type){return "project-life:"+(id.isEmpty ? project:id)}
        if type=="ci.configure"{return "ci:"+project}
        if type.hasPrefix("queue."){return "queue:"+project}
        if ["issue.retire","issue.reconcile_completed"].contains(type){return "retirement:"+issue}
        if type.hasPrefix("issue.") && type != "issue.adopt_request" || type=="intake.split" || type=="pm.publish"{return "issue:"+issue}
        if type=="pm.decide"{return "pm:"+id};if type=="question.respond"{return "question:"+id};if ["workstream.update","workstream.remove_orphan"].contains(type){return "workstream:"+id}
        if type=="review.workshop_save"{let k="review:workshop:"+(p["draftId"] as? String ?? "");return state.actionGuards?[k] != nil ? k:"project-source:"+project}
        if type.hasPrefix("review.") && type != "review.create"{return "review:"+id}
        if type.hasPrefix("workshop.") && type != "workshop.create"{return "workshop:"+(p["sessionId"] as? String ?? "")}
        if type.hasPrefix("guide."){return "guide:"+project};if type.hasPrefix("adapter."){return "adapter:"+project}
        if ["capture.edit","capture.archive","capture.restore","capture.delete"].contains(type){return "capture:"+id}
        if ["capture.create","event.record"].contains(type) && project.isEmpty{return "unassigned"}
        return project.isEmpty ? nil:"project-source:"+project
    }
    func guardFor(_ type:String,_ p:[String:Any])->String?{guard let k=guardKey(type,p) else{return nil};return state.actionGuards?[k]}
    func write(_ type:String,_ payload:[String:Any],precondition:String?=nil)async->Bool {
        guard writable else{message="Connect before making changes.";return false}
        busy=true;let g=generation
        defer{if generation==g{busy=false}}
        let token=precondition ?? guardFor(type,payload)
        let key=(try? JSONSerialization.data(withJSONObject:["type":type,"payload":payload,"precondition":token ?? ""],options:.sortedKeys)).flatMap{String(data:$0,encoding:.utf8)} ?? UUID().uuidString
        let actionId=token.map{_ in pendingMutationIDs[key] ?? UUID().uuidString};if let actionId{pendingMutationIDs[key]=actionId}
        do{let updated=try await client().action(revision:state.revision,type:type,payload:payload,guardToken:token,actionId:actionId);guard generation==g else{return false}
            pendingMutationIDs.removeValue(forKey:key)
            state=updated;lastSynced=Date();message="Saved · revision \(updated.revision)";repairSelection();return true
        }catch APIError.conflict(_,let detail){
            if generation==g{
                busy=false;await refresh();showConflict=true;message=(detail ?? "Conflict")+" · refreshed server state. Review before retrying."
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
    func repairSelection(){
        switch section{
            case .projects:if !state.projects.contains(where:{$0.id==selected}){selected=state.projects.first?.id}
            case .issues:if !state.projects.contains(where:{$0.id==selected && $0.identity != nil}){selected=state.projects.first{$0.identity != nil}?.id}
            case .reviews:if !reviewAttention.contains(where:{$0.targetId==selected}){if reviewLayerOpen,let id=selected,historicalReference(id) != nil{selectHistory(id)}else{selected=firstReviewId;reviewLayerOpen=false}}
            case .workshops:if reviewLayerOpen,let id=selected,historicalReference(id) != nil{selectHistory(id);break};if !(state.workshopSessions ?? []).contains(where:{$0.id==selected}) && !state.reviews.contains(where:{$0.id==selected && $0.mode=="workshop"}){selected=nil;reviewLayerOpen=false}
            case .activity:if reviewLayerOpen,let id=selected,historicalReference(id) != nil{break};if !activityMilestones.contains(where:{$0.id==selected}){selected=activityMilestones.first(where:{$0.events.contains(where:{$0.event.id==selected})})?.id ?? activityMilestones.first?.id}
            case .capture,.today:break
        }
    }
    func openReviewURL(_ raw:String){
        guard let u=URL(string:raw),let host=u.host?.lowercased(),u.user==nil,u.password==nil,u.scheme=="https" || (u.scheme=="http" && ["localhost","127.0.0.1","::1","[::1]"].contains(host)) else{return};NSWorkspace.shared.open(u)
    }
    func openURL(_ raw:String){
        guard let url=URL(string:raw),url.host != nil,url.user==nil,url.password==nil,(url.scheme?.lowercased()=="https" || ((try? APIEndpoint(baseURL).sameOrigin(url)) == true)) else{return}
        NSWorkspace.shared.open(url)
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
