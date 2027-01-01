import SwiftUI
import Foundation

/// Additive experimental presentation over Workbench's existing owner state.
/// No action, data request, permission mutation, or duplicate scheduler.
struct ManagerOfficeExperimental:View {
    @ObservedObject var m:WorkbenchStore
    var now:Date
    @State private var view="Today"
    #if WORKBENCH_CAPTURE_QUALIFICATION
    // Only the isolated CI proof binary can choose a starting pane. The
    // ordinary application keeps its existing synthesized initializer/Today state.
    init(m:WorkbenchStore,now:Date,proofInitialView:String?=nil){
        self.m=m;self.now=now
        _view=State(initialValue:proofInitialView ?? "Today")
    }
    #endif
    private let tabs=["Today","Roadmap","Decisions","Completed"]
    private var limit:Int{view=="Today" ? 3:12}
    private var fresh:Bool {
        guard m.link == .connected,let synced=m.lastSynced else{return false}
        let age=max(0,now.timeIntervalSince(synced))
        return age>=0 && age<=120 && m.state.commandDeck?.schemaVersion==1
    }
    private var selected:[CommandProgress] {
        (m.state.commandDeck?.progress ?? []).filter{w in
            m.state.projects.contains{$0.id==w.projectId && $0.status != "shelved"} &&
            (m.state.issues ?? []).contains{$0.id==w.id && $0.projectId==w.projectId && $0.batchRootId==nil}
        }
    }
    private func isActive(_ w:CommandProgress)->Bool {
        guard fresh,w.working,let p=m.state.projects.first(where:{$0.id==w.projectId}) else{return false}
        return p.activeWorker(at:now,connected:true)&&p.worker?.taskId==w.id&&p.worker?.phase=="running"
    }
    private var active:[CommandProgress]{selected.filter(isActive)}
    private var queued:[ManagedIssue]{
        let selectedIDs=Set(selected.map(\.id))
        return (m.state.issues ?? []).filter{i in i.status=="open" && i.batchRootId==nil && i.plannedBatchId==nil && !selectedIDs.contains(i.id) && (i.queued || i.queuePending==true || i.presentationStatus?.key=="blocked")}.sorted{a,b in
            let ap=a.presentationStatus?.key=="blocked" ? 0:1, bp=b.presentationStatus?.key=="blocked" ? 0:1
            if ap != bp{return ap<bp};if (a.position ?? Int.max) != (b.position ?? Int.max){return (a.position ?? Int.max)<(b.position ?? Int.max)};if a.updatedAt != b.updatedAt{return a.updatedAt>b.updatedAt};return a.id<b.id
        }
    }
    private var closed:[ManagedIssue]{(m.state.issues ?? []).filter{$0.status=="closed" && $0.presentationStatus?.key=="closed"}.sorted{a,b in a.updatedAt==b.updatedAt ? a.id<b.id:a.updatedAt>b.updatedAt}}
    private var decisions:[CommandAttention]{m.state.commandDeck?.attention ?? []}
    @ViewBuilder var body:some View{
        ScrollView{VStack(alignment:.leading,spacing:20){
            Text("Manager’s Office").font(.system(size:29,weight:.semibold))
            Text("Experimental owner overview · what happened, what is next, and what needs you.").small()
            Picker("Manager’s Office view",selection:$view){ForEach(tabs,id:\.self){Text($0).tag($0)}}.pickerStyle(.segmented)
            if !fresh{
                Card{VStack(alignment:.leading,spacing:8){Text("Current status unavailable").font(.headline);Text("Connect or refresh to read a current owner snapshot. No current work is inferred.").small();ButtonP(title:"Refresh",disabled:m.busy || m.fixture){Task{await m.refresh()}}}.frame(maxWidth:.infinity,alignment:.leading)}
            }else{
                LazyVGrid(columns:[GridItem(.adaptive(minimum:130),spacing:10)],spacing:10){stat(active.count,"Verified active");stat(queued.count,"Queued / blocked");stat(decisions.count,"Needs you");stat(closed.count,"Closed")}
                if view=="Today" || view=="Roadmap"{recommendation}
                if view=="Today"{heading("Currently working",active.count);if active.isEmpty{Text("No fresh matching worker lease.").small()};ForEach(Array(active.prefix(limit))){progress($0)}}
                if view=="Today" || view=="Decisions"{heading("Waiting on you",decisions.count);if decisions.isEmpty{Text("No current owner requests.").small()};ForEach(Array(decisions.prefix(limit))){decision($0)}}
                if view=="Today" || view=="Roadmap"{
                    heading("Up next",queued.count);if queued.isEmpty{Text("No managed queue item reported.").small()};ForEach(Array(queued.prefix(limit))){issue($0)}
                    let waiting=selected.filter{!isActive($0)};heading("Selected but not actively working",waiting.count);ForEach(Array(waiting.prefix(limit))){progress($0)}
                    if view=="Roadmap"{Text("Managed issues only; external milestones and dependencies are not inferred.").small()}
                }
                if view=="Today" || view=="Completed"{heading("What was done",closed.count);if closed.isEmpty{Text("No verified closed issues in the current snapshot.").small()};ForEach(Array(closed.prefix(limit))){issue($0)}}
            }
        }.padding(24).frame(maxWidth:900,alignment:.leading)}.frame(maxWidth:.infinity,maxHeight:.infinity)
    }
    private func stat(_ n:Int,_ text:String)->some View{Card{VStack(alignment:.leading,spacing:4){Text(String(n)).font(.system(size:25,weight:.semibold));Text(text).small()}.frame(maxWidth:.infinity,alignment:.leading)}}
    private func heading(_ name:String,_ count:Int)->some View{VStack(alignment:.leading,spacing:3){Text(name+" · "+String(count)).font(.system(size:18,weight:.semibold));if count>limit{Text(String(count-limit)+" more in Advanced workspace").small()}}}
    private var recommendation:some View{
        Card{VStack(alignment:.leading,spacing:6){LabelCaps(value:"Recommended next step")
            if let first=decisions.first{Text("Review the first owner decision").font(.headline);Text(first.title).small()}
            else if let first=selected.first(where:{$0.presentationStatus?.key=="blocked"}){Text("Inspect the blocked selection").font(.headline);Text(first.title).small()}
            else if let first=active.first{Text("Let verified work continue").font(.headline);Text(first.title).small()}
            else if let first=queued.first{Text("Review the next queued issue").font(.headline);Text(first.title).small()}
            else{Text("No immediate action").font(.headline)}
            Text("Recommendation only. Existing approvals and worker workflows remain authoritative.").small()
        }.frame(maxWidth:.infinity,alignment:.leading)}
    }
    private func issue(_ i:ManagedIssue)->some View{Card{VStack(alignment:.leading,spacing:7){Text(m.projectName(i.projectId)).small();Text(i.title).font(.headline);Text(m.statusLabel(i.presentationStatus?.key ?? "verifying")).small();ButtonP(title:"Open issue"){m.selectIssue(i.id,projectId:i.projectId)}.restoreDetailFocus(m,i.id)}.frame(maxWidth:.infinity,alignment:.leading)}}
    private func progress(_ w:CommandProgress)->some View{Card{VStack(alignment:.leading,spacing:7){Text(w.projectName).small();Text(w.title).font(.headline);Text(isActive(w) ? "Verified active":(w.presentationStatus?.key=="working" ? "Checking":m.progressLabel(w))).small();Text(w.reason).small();HStack{ButtonP(title:"Open issue"){m.selectIssue(w.id,projectId:w.projectId)}.restoreDetailFocus(m,w.id);if let r=w.reviewId{ButtonP(title:"Open review"){m.selectReview(r)}.restoreDetailFocus(m,r)};if let u=w.ciEvidenceUrl ?? w.releaseEvidenceUrl{ButtonP(title:"Evidence"){m.openReviewURL(u)}}}}.frame(maxWidth:.infinity,alignment:.leading)}}
    private func decision(_ a:CommandAttention)->some View{
        Card{VStack(alignment:.leading,spacing:7){Text(m.projectName(a.projectId)).small();Text(a.title).font(.headline);Text("Review the exact existing request; no approval is inferred.").small()
            if a.kind=="pm_testing",let r=m.state.pmReviews?.first(where:{$0.id==a.targetId&&$0.projectId==a.projectId}),let i=m.state.issues?.first(where:{$0.id==r.issueId}),let p=m.state.projects.first(where:{$0.id==a.projectId}),a.actionLabel != "Review Stale Candidate",r.status=="pending",i.pm?.id==r.id,i.pm?.status=="pending",i.pm?.candidate==r.candidate,i.target?.sourceUrl==p.sourceUrl{
                let required=r.checks.filter{$0.required}
                Text(String(required.filter{$0.status=="passed"}.count)+" of "+String(required.count)+" required checks reported passed; broader safety not established.").small()
                Text("Research citations and "+String(r.artifactIds.count)+" attached evidence items: open the existing review.").small()
            }
            ButtonP(title:a.actionLabel,prominent:true){m.openAttention(a)}.restoreDetailFocus(m,a.targetId)
        }.frame(maxWidth:.infinity,alignment:.leading)}
    }
}
