import SwiftUI
import Combine
import AppKit

struct RootView:View {
    @ObservedObject var m:WorkbenchStore
    @Environment(\.proofRender) var proof
    var body:some View{
        VStack(spacing:0){
            header
            HStack(spacing:0){
                Sidebar(m:m).frame(width:175)
                Rectangle().fill(P.stroke).frame(width:1)
                MiddlePane(m:m).frame(width:255)
                Rectangle().fill(P.stroke).frame(width:1)
                detail.frame(maxWidth:.infinity,maxHeight:.infinity)
            }.frame(maxHeight:.infinity)
            footer
        }.frame(maxWidth:.infinity,maxHeight:.infinity).background(P.bg).foregroundStyle(P.text).environment(\.colorScheme,.dark)
        .sheet(isPresented:$m.settingsOpen){ConnectionSheet(m:m)}
        .alert("Changes were not saved",isPresented:$m.showConflict){Button("Review current state",role:.cancel){}} message:{Text(m.message)}
        .onReceive(Timer.publish(every:30,on:.main,in:.common).autoconnect()){_ in Task{await m.quietRefresh()}}
    }
    var header:some View{
        HStack(spacing:14){
            HStack(spacing:8){Image(systemName:"wrench.adjustable.fill").font(.system(size:17,weight:.medium));Text("WORKBENCH").font(.system(size:15,weight:.heavy,design:.monospaced)).tracking(0.8)}
            Text(" / ").foregroundStyle(P.dim);Text(m.section.rawValue).font(.system(size:13,weight:.medium)).foregroundStyle(P.muted)
            Spacer()
            if m.fixture {Badge(value:"Generic fixture",tint:P.amber)}
            else {Badge(value:m.link == .connected ? "Connected":m.link == .connecting ? "Connecting":"Disconnected",tint:m.link == .connected ? P.green:P.amber)}
            ButtonP(title:"Refresh",icon:"arrow.clockwise",disabled:m.busy || m.fixture){Task{await m.refresh()}}
            ButtonP(title:"Connection",icon:"gearshape"){m.settingsOpen=true}
        }.padding(.horizontal,17).frame(height:57).background(P.side).dividerLine()
    }
    var footer:some View{
        HStack(spacing:9){Circle().fill(m.link == .connected ? P.green:P.amber).frame(width:6,height:6);Text(m.message).font(.system(size:11,weight:.medium)).lineLimit(2)
            Spacer();if let synced=m.lastSynced{Text("Last sync \(synced.formatted(date:.omitted,time:.shortened))").caption()}
            Text(m.fixture ? "Illustrative state":m.link == .connected ? "Revision \(m.state.revision)":"No verified connection").caption()
        }.padding(.horizontal,16).padding(.vertical,11).background(P.side).overlay(Rectangle().fill(P.stroke).frame(height:1),alignment:.top)
    }
    @ViewBuilder var detail:some View{
        switch m.section {
        case .today:TodayDetail(m:m)
        case .projects:if let p=m.state.projects.first(where:{$0.id==m.selected}){ProjectDetail(m:m,p:p).id(p.id)}else{EmptyPanel(icon:"folder",title:"Select a project",detail:"Connect to a Workbench service or create a project when connected.")}
        case .reviews:if let r=m.state.pmReviews?.first(where:{$0.id==m.selected}){PMReviewDetail(m:m,r:r).id(r.id+":"+r.status)}else if let q=m.state.questions?.first(where:{$0.id==m.selected}){QuestionDetail(m:m,q:q).id(q.id+":"+q.status)}else if let r=m.state.reviews.first(where:{$0.id==m.selected}){if r.mode=="workshop"{WorkshopDetail(m:m,r:r).id(r.id+":"+String(r.draftRevision ?? 0)+":"+String(r.ratingRevision ?? 0)+":"+r.status)}else{ReviewDetail(m:m,r:r).id(r.id)}}else{EmptyPanel(icon:"rectangle.on.rectangle",title:"No reviews selected",detail:"Pending review options and their recorded decisions appear here.")}
        case .activity:if let g=m.activityMilestones.first(where:{$0.id==m.selected}){MilestoneDetail(m:m,group:g).id(g.id)}else{EmptyPanel(icon:"waveform.path.ecg",title:"No activity",detail:"Events reported by your Workbench service appear here.")}
        case .capture:CaptureDetail(m:m)
        case .issues:if let p=m.state.projects.first(where:{$0.id==m.selected && $0.identity != nil}){IssueLibraryDetail(m:m,p:p).id(p.id)}else{EmptyPanel(icon:"list.bullet.rectangle",title:"No Registered Project",detail:"Register a project identity before requesting work.")}
        }
    }
}
struct Sidebar:View {
    @ObservedObject var m:WorkbenchStore
    var body:some View{
        VStack(alignment:.leading,spacing:13){
            LabelCaps(value:"Workspace")
            ForEach(Section.allCases){s in
                Button{m.changeSection(s)}label:{HStack(spacing:10){Image(systemName:s.icon).font(.system(size:13,weight:.medium)).frame(width:19).foregroundStyle(m.section==s ? P.accentText:P.muted);Text(s.rawValue).font(.system(size:13,weight:m.section==s ? .semibold:.regular));Spacer();if s == .reviews && m.pendingCount>0{Text("\(m.pendingCount)").font(.system(size:10,weight:.semibold,design:.monospaced)).foregroundStyle(P.accentText)}}.padding(9).background(m.section==s ? P.accent.opacity(0.11):Color.clear,in:RoundedRectangle(cornerRadius:6)).overlay(RoundedRectangle(cornerRadius:6).strokeBorder(m.section==s ? P.accent.opacity(0.45):Color.clear,lineWidth:1))}.buttonStyle(.plain)
            }
            Spacer()
            VStack(alignment:.leading,spacing:7){LabelCaps(value:"Source");Text(m.fixture ? "Example state":m.link == .connected ? "Connected service":"Disconnected").font(.system(size:12,weight:.semibold));Text("Reported status is not independent verification.").caption().fixedSize(horizontal:false,vertical:true)}.padding(9).background(P.pane,in:RoundedRectangle(cornerRadius:6))
        }.padding(12).background(P.side)
    }
}
struct MiddlePane:View{
    @ObservedObject var m:WorkbenchStore
    @State private var showProject=false
    @State private var showReview=false
    @State private var showWorkshop=false
    var body:some View{
        VStack(alignment:.leading,spacing:0){
            HStack{VStack(alignment:.leading,spacing:4){LabelCaps(value:"Browse");Text(m.section.rawValue).font(.system(size:19,weight:.semibold))};Spacer()
                if m.section == .projects{ButtonP(title:"New",icon:"plus",disabled:!m.writable){showProject=true}}
                if m.section == .reviews{ButtonP(title:"Workshop",icon:"plus",disabled:!m.writable || m.state.projects.isEmpty){showWorkshop=true};ButtonP(title:"New",icon:"plus",disabled:!m.writable || m.state.projects.isEmpty){showReview=true}}
            }.padding(14)
            Rectangle().fill(P.stroke).frame(height:1)
            if m.section == .activity{ActivityControls(m:m).padding(.horizontal,12).padding(.vertical,10);Rectangle().fill(P.stroke).frame(height:1)}
            FlowScroll{
                VStack(alignment:.leading,spacing:8){
                    switch m.section{
                    case .today:
                        metric("Issue Draft Approval",(m.state.issues ?? []).filter{$0.status=="draft"}.count,"list.bullet.rectangle",P.accentText){m.changeSection(.issues)}
                        metric("Pending reviews",m.pendingCount,"rectangle.on.rectangle",P.accentText){m.changeSection(.reviews)}
                        metric("Actively Working",m.activelyWorkingProjects.count,"play.circle",P.green){m.changeSection(.projects)}
                        metric("Verification Pending",m.verificationPendingProjects.count,"exclamationmark.circle",P.amber){m.changeSection(.projects)}
                        metric("Captured",m.state.captures.count,"square.and.pencil",P.muted){m.changeSection(.capture)}
                    case .projects:
                        ForEach(ProjectLanes.order,id:\.self){lane in if m.state.projects.contains(where:{m.projectLane($0)==lane}){LabelCaps(value:ProjectLanes.label(lane));ForEach(m.state.projects.filter{m.projectLane($0)==lane}){p in row(p.name,p.nextAction?.isEmpty == false ? p.nextAction!:p.objective,m.projectLabel(p),p.id)}}}
                    case .issues:
                        ForEach(m.state.projects.filter{$0.identity != nil}){p in row(p.name,"\((m.state.issues ?? []).filter{$0.projectId==p.id}.count) issue records",(p.queueControl?.pendingDrafts ?? 0)>0 ? "Issue Draft Approval":nil,p.id)}
                    case .reviews:
                        ForEach((m.state.issues ?? []).filter{$0.status=="draft"}){i in Button{m.selectIssues(i.projectId)}label:{VStack(alignment:.leading,spacing:4){Text(i.title).small();Text("Issue Draft Approval").caption()}.frame(maxWidth:.infinity,alignment:.leading).padding(8)}.buttonStyle(.plain)}
                        ForEach((m.state.pmReviews ?? []).sorted{$0.status=="pending" && $1.status != "pending"}){r in row(r.title,"PM Testing · "+m.projectName(r.projectId),structuredLabel(r.status),r.id)}
                        ForEach((m.state.questions ?? []).sorted{$0.status=="pending" && $1.status != "pending"}){q in row(q.title,"Response Required · "+m.projectName(q.projectId),structuredLabel(q.status),q.id)}
                        ForEach(m.state.reviews.sorted{$0.status == "pending" && $1.status != "pending"}){r in row(r.title,m.projectName(r.projectId),r.mode != "workshop" && r.status=="decided" ? r.receiptLabel:r.status,r.id)}
                    case .activity:
                        ForEach(m.activityMilestones){g in MilestoneRow(m:m,group:g)}
                    case .capture:
                        ButtonP(title:"New capture",icon:"plus"){m.selected=nil}
                        ForEach(m.state.captures.sorted{$0.createdAt>$1.createdAt}){c in row(c.text,m.projectName(c.projectId),nil,c.id)}
                    }
                }.padding(11)
            }
            if m.link != .connected && !m.fixture{Text("No live connection. Data may be stale.").caption().padding(12)}
        }.background(P.pane).sheet(isPresented:$showProject){ProjectCreate(m:m)}.sheet(isPresented:$showReview){ReviewCreate(m:m)}.sheet(isPresented:$showWorkshop){WorkshopCreateSheet(m:m)}
    }
    func metric(_ title:String,_ n:Int,_ icon:String,_ color:Color,action:@escaping()->Void)->some View{
        Button(action:action){HStack{Image(systemName:icon).foregroundStyle(color);Text(title).font(.system(size:12));Spacer();Text("\(n)").font(.system(size:17,weight:.semibold,design:.monospaced)).foregroundStyle(color)}.padding(12).background(P.card,in:RoundedRectangle(cornerRadius:6))}.buttonStyle(.plain)
    }
    func row(_ title:String,_ sub:String,_ status:String?,_ id:String)->some View{
        Button{m.selected=id}label:{VStack(alignment:.leading,spacing:6){Text(title).font(.system(size:13,weight:.semibold)).lineLimit(2);Text(sub).small().lineLimit(2);if let status{Badge(value:status)}}.padding(10).frame(maxWidth:.infinity,alignment:.leading).background(m.selected==id ? P.accent.opacity(0.10):P.card,in:RoundedRectangle(cornerRadius:7)).overlay(RoundedRectangle(cornerRadius:7).strokeBorder(m.selected==id ? P.accent:P.stroke,lineWidth:1))}.buttonStyle(.plain).accessibilityLabel(title)
    }
}
struct TodayDetail:View {
    @ObservedObject var m:WorkbenchStore
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:18){
            VStack(alignment:.leading,spacing:5){LabelCaps(value:"Command center / overview");Text("Today").font(.system(size:29,weight:.semibold));Text("Review decisions, check evidence, and keep work moving.").small()}
            if m.link != .connected && !m.fixture {
                Card{VStack(alignment:.leading,spacing:10){Text("Connect to Workbench").font(.system(size:18,weight:.semibold));Text("No source has been verified. Connect before reading or writing tasks.").small();ButtonP(title:"Configure connection",icon:"gearshape",prominent:true){m.settingsOpen=true}}.frame(maxWidth:.infinity,alignment:.leading)}
            }
            heading("Waiting for your decision","Pending reviews · not approvals to deploy")
            if m.pendingCount==0{Text("No pending reviews in the currently loaded state.").small()}
            ForEach(m.pendingPM){r in Card{HStack{VStack(alignment:.leading){Text(r.title).font(.system(size:15,weight:.semibold));Text("PM Testing · "+m.projectName(r.projectId)).small()};Spacer();ButtonP(title:"Open Showcase",prominent:true){m.selectReview(r.id)}}}}
            ForEach(m.pendingQuestions){q in Card{HStack{VStack(alignment:.leading){Text(q.title).font(.system(size:15,weight:.semibold));Text("Response Required · "+m.projectName(q.projectId)).small()};Spacer();ButtonP(title:"Answer Question"){m.selectReview(q.id)}}}}
            ForEach(m.pending){r in Card{HStack{VStack(alignment:.leading,spacing:5){Text(r.title).font(.system(size:15,weight:.semibold));Text(m.projectName(r.projectId)+" · \(r.options.count) options").small()};Spacer();ButtonP(title:"Compare",icon:"arrow.right",prominent:true){m.selectReview(r.id)}}}}
            heading("Decision follow-through","Recorded preferences awaiting confirmed handling")
            let outstanding=m.state.reviews.filter{$0.mode != "workshop" && $0.status=="decided" && $0.receipts?["handled"] == nil}
            if outstanding.isEmpty{Text("No outstanding receipts.").small()}
            ForEach(outstanding){r in Card{HStack{VStack(alignment:.leading,spacing:5){Text(r.title).font(.system(size:15,weight:.semibold));Text(m.projectName(r.projectId)+" · "+r.receiptLabel).small()};Spacer();ButtonP(title:"Receipt"){m.selectReview(r.id)}}}}
            heading("Worker Status","Attributed lease and recovery evidence")
            if m.activelyWorkingProjects.isEmpty && m.verificationPendingProjects.isEmpty{Text("No Current Worker Leases").small()}
            ForEach(m.activelyWorkingProjects+m.verificationPendingProjects){p in Card{HStack{VStack(alignment:.leading,spacing:5){Text(p.name).font(.system(size:15,weight:.semibold));Text(m.projectReason(p)).small()};Spacer();Badge(value:m.projectLabel(p),tint:laneTint(m.projectLane(p)));ButtonP(title:"Open"){m.selectProject(p.id)}}}}
            heading("Needs attention","Blocked, waiting or stale reported work")
            if m.stale.isEmpty && m.blockers.isEmpty{Text("No workstream requires attention in the currently loaded state.").small()}
            ForEach(m.stale+m.blockers){w in Card{HStack{VStack(alignment:.leading,spacing:5){Text(w.title).font(.system(size:15,weight:.semibold));Text(w.nextStep).small();Text("Reported \(Stamp.display(w.updatedAt))"+((w.observation?.reporterLabel).map{" · "+$0} ?? "")).caption()};Spacer();Badge(value:w.displayStatus,tint:P.status(w.stale ? "stale":w.status));ButtonP(title:"Open"){m.selectProject(w.projectId)}}}}
            heading("Project next actions","Owner-recorded priorities")
            let nextActions=m.state.projects.filter{$0.nextAction?.isEmpty == false}
            if nextActions.isEmpty{Text("No project next actions set.").small()}
            ForEach(nextActions){p in Card{HStack{VStack(alignment:.leading,spacing:5){Text(p.name).font(.system(size:15,weight:.semibold));Text(p.nextAction ?? "").small()};Spacer();ButtonP(title:"Open"){m.selectProject(p.id)}}}}
            heading("Recent activity","Latest meaningful milestones")
            ForEach(Array(ActivityProjection.groups(m.state).prefix(3))){g in HStack{Text(g.latest.project+" · "+g.latest.title).font(.system(size:13));Spacer();Badge(value:g.latest.status,tint:m.activityStatusColor ? ActivityProjection.tint(g.latest.status):P.muted);Text(Stamp.display(g.latest.event.createdAt)).caption()}.padding(.vertical,6)}
        }.padding(24)
    }}
    func heading(_ title:String,_ sub:String)->some View{VStack(alignment:.leading,spacing:4){Text(title).font(.system(size:18,weight:.semibold));Text(sub).caption()}}
}
struct MediaView:View{
    @ObservedObject var m:WorkbenchStore
    let option:ReviewOption
    @State var image:NSImage?
    @State var error=""
    @State var allowExternal=false
    var external:Bool{
        guard let client=try? m.client(),let url=client.base.media(option.mediaUrl) else{return false}
        return !client.base.sameOrigin(url)
    }
    var body:some View{
        ZStack{
            P.pane
            if m.fixture,option.mediaUrl.contains("/assets/"){MapProof(dark:option.id=="b")}
            else if let image{Image(nsImage:image).resizable().scaledToFit().padding(5)}
            else if external && !allowExternal{VStack(spacing:8){Text("External preview").small();ButtonP(title:"Load image",icon:"arrow.down.circle"){allowExternal=true;Task{await load()}}}}
            else {VStack(spacing:8){Image(systemName:"photo").font(.system(size:27,weight:.light)).foregroundStyle(P.dim);Text(option.mediaUrl.isEmpty ? "No media supplied":error.isEmpty ? "Loading preview…":error).small().multilineTextAlignment(.center)}.padding(14)}
        }.frame(height:230).clipShape(RoundedRectangle(cornerRadius:5)).task(id:option.mediaUrl){await load()}
    }
    func load()async{
        guard !m.fixture,!option.mediaUrl.isEmpty,(!external || allowExternal) else{return};image=nil;error=""
        do{let data=try await m.client().image(option.mediaUrl);guard let img=NSImage(data:data),img.size.width>0,img.size.height>0,img.size.width<=8192,img.size.height<=8192,img.size.width*img.size.height<=32_000_000 else{throw APIError.invalidResponse};image=img}
        catch{self.error="Preview unavailable · "+error.localizedDescription}
    }
}
struct ReviewDetail:View{
    @ObservedObject var m:WorkbenchStore
    let r:Review
    @Environment(\.proofRender) var proof
    @State var chosen=""
    @State var grade=""
    @State var notes=""
    @State var warning=""
    @State var receiptStage:String?=nil
    @State var pinning=false
    init(m:WorkbenchStore,r:Review){
        self.m=m;self.r=r
        _chosen=State(initialValue:m.fixture && r.id=="r1" ? "a":r.decision?.optionId ?? "")
        _grade=State(initialValue:m.fixture && r.id=="r1" ? "A-":"")
        _notes=State(initialValue:m.fixture && r.id=="r1" ? "Clear route hierarchy. Keep the lighter contours.":"")
    }
    let grades=["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D","F"]
    var body:some View{
        FlowScroll{
            VStack(alignment:.leading,spacing:16){
                HStack{VStack(alignment:.leading,spacing:5){LabelCaps(value:m.projectName(r.projectId)+" / Review");Text(r.title).font(.system(size:27,weight:.semibold));NativeMarkdown(raw:r.description);CopyMarkdown(value:visualMarkdown(r));if let label=r.reporterLabel{Text("Reported by "+label).caption()}};Spacer();Badge(value:r.status)}
                HStack{
                    if let url=r.reviewUrl,!url.isEmpty{ButtonP(title:"Open pinned Pages version",icon:"arrow.up.right.square"){m.openURL(url)}}
                    if r.status=="pending"{ButtonP(title:r.reviewUrl?.isEmpty == false ? "Edit pinned version":"Pin Pages version",disabled:!m.writable){pinning=true}}
                    Spacer()
                }
                if r.reviewUrl?.isEmpty == false{Text("Opens separately with Pages access unchanged. Missing or expired versions may be unavailable.").caption()}
                HStack{LabelCaps(value:"Compare candidates");Spacer();Text("Select an option to record your decision").caption()}
                LazyVGrid(columns:[GridItem(.flexible(),spacing:12),GridItem(.flexible(),spacing:12)],alignment:.leading,spacing:12){ForEach(r.options){o in candidate(o)}}
                if let decision=r.decision{Card{VStack(alignment:.leading,spacing:8){LabelCaps(value:"Recorded decision");Text(r.options.first{$0.id==decision.optionId}?.label ?? decision.optionId).font(.system(size:18,weight:.semibold));Text("Grade: "+(decision.grade.isEmpty ? "Not graded":decision.grade)).small();NativeMarkdown(raw:decision.notes);Text(Stamp.display(decision.createdAt)).caption()}.frame(maxWidth:.infinity,alignment:.leading)}}
                else if r.status=="pending" {decisionPanel}
                if r.decision != nil {receiptPanel}
                Text("Review decisions record feedback only; they do not authorize deployment or tool execution.").caption()
            }.padding(24)
        }.onAppear{if chosen.isEmpty{chosen=r.decision?.optionId ?? ""}}
        .sheet(isPresented:$pinning){ReviewPin(m:m,r:r)}
        .sheet(isPresented:Binding(get:{receiptStage != nil},set:{if !$0{receiptStage=nil}})){if let stage=receiptStage{ReceiptEdit(m:m,r:r,stage:stage)}}
    }
    var receiptPanel:some View {
        Card{VStack(alignment:.leading,spacing:10){
            HStack{LabelCaps(value:"Decision receipt");Spacer();Text(r.receiptLabel).small()}
            Text("Recording a decision does not imply that it was delivered or executed.").caption()
            ForEach(["acknowledged","handled"],id:\.self){stage in
                if let rec=r.receipts?[stage]{
                    Divider()
                    Text(stage.capitalized).font(.system(size:14,weight:.semibold))
                    Text(Stamp.display(rec.at)+" · "+(rec.source=="owner" ? "Owner attested":"Reported by "+rec.actor)).caption()
                    Text(rec.note).small()
                    if !rec.evidenceUrl.isEmpty{ButtonP(title:"Evidence",icon:"arrow.up.right.square"){m.openURL(rec.evidenceUrl)}}
                }
            }
            if r.receipts?["handled"] == nil{
                let stage=r.receipts?["acknowledged"] == nil ? "acknowledged":"handled"
                ButtonP(title:stage=="acknowledged" ? "Record confirmed acknowledgment":"Record completed handling",disabled:!m.writable){receiptStage=stage}
            }
        }.frame(maxWidth:.infinity,alignment:.leading)}

    }
    func candidate(_ o:ReviewOption)->some View{
        let selected=chosen==o.id || r.decision?.optionId==o.id
        return Button{if r.status=="pending"{chosen=o.id}}label:{
            VStack(alignment:.leading,spacing:9){
                HStack{Text(o.label).font(.system(size:14,weight:.semibold));Spacer();if selected{Image(systemName:"checkmark.circle.fill").foregroundStyle(P.accentText)}else{Image(systemName:"circle").foregroundStyle(P.dim)}}
                MediaView(m:m,option:o)
                NativeMarkdown(raw:o.description)
                if selected{Badge(value:"Selected",tint:P.accentText)}
            }.padding(12).frame(maxWidth:.infinity,alignment:.leading).background(selected ? P.accent.opacity(0.09):P.card,in:RoundedRectangle(cornerRadius:8)).overlay(RoundedRectangle(cornerRadius:8).strokeBorder(selected ? P.accent:P.stroke,lineWidth:selected ? 2:1))
        }.buttonStyle(.plain).accessibilityLabel(o.label+(selected ? ", selected":""))
    }
    var decisionPanel:some View{
        Card{
            VStack(alignment:.leading,spacing:12){
                HStack{Text("Your decision").font(.system(size:17,weight:.semibold));Spacer();Text(chosen.isEmpty ? "Choose a candidate":r.options.first{$0.id==chosen}?.label ?? "").foregroundStyle(P.accentText).font(.system(size:12,weight:.semibold))}
                LabelCaps(value:"Grade (optional)")
                HStack(spacing:4){ForEach(grades,id:\.self){g in Button{grade=g}label:{Text(g.isEmpty ? "—":g).font(.system(size:11,weight:.semibold,design:.monospaced)).frame(maxWidth:.infinity).padding(.vertical,8).foregroundStyle(grade==g ? P.accentText:P.muted).background(grade==g ? P.accent.opacity(0.14):P.bg,in:RoundedRectangle(cornerRadius:5)).overlay(RoundedRectangle(cornerRadius:5).strokeBorder(grade==g ? P.accent:P.stroke,lineWidth:1))}.buttonStyle(.plain).accessibilityLabel(g.isEmpty ? "No grade":g)}}
                LabelCaps(value:"Notes")
                if proof{Text(notes.isEmpty ? "What works? What should change?":notes).small().frame(maxWidth:.infinity,minHeight:65,alignment:.topLeading).padding(10).background(P.bg,in:RoundedRectangle(cornerRadius:5))}
                else{TextEditor(text:$notes).font(.system(size:13)).scrollContentBackground(.hidden).frame(minHeight:67,maxHeight:110).padding(6).background(P.bg,in:RoundedRectangle(cornerRadius:5)).accessibilityLabel("Decision notes")}
                HStack{Text(m.writable ? "Saves to the shared service":m.fixture ? "Fixture · writes disabled":"Disconnected · writes disabled").caption();Spacer();ButtonP(title:"Record decision",icon:"checkmark",prominent:true,disabled:chosen.isEmpty || !m.writable){Task{if await m.write("review.decide",["id":r.id,"optionId":chosen,"grade":grade,"notes":notes]){warning=""}}}}
            }
        }
    }
}

func laneTint(_ lane:String)->Color{switch lane{case "actively_working","completed":return P.green;case "needs_me","on_hold","waiting","verification_pending":return P.amber;default:return P.muted}}
struct ProjectOperation:Identifiable {let id:String;let title:String}
struct ProjectDetail:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project
    @State var newWork=false
    @State var nextEditing=false
    @State var showGuide=false
    @State var configureGuide=false
    @State var guideEnvironment="Production"
    @State var editProject=false
    @State var operation:ProjectOperation?
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:17){
            HStack{VStack(alignment:.leading,spacing:6){Text(p.name).font(.system(size:29,weight:.semibold));Text(p.description).small()};Spacer();Badge(value:m.projectLabel(p),tint:laneTint(m.projectLane(p)))}
            Text(m.projectReason(p)).small()
            if p.lifecycle?.needsOwner==true && m.projectActive(p){Badge(value:"Worker Lease Active",tint:P.green)}
            if p.shelfRequested==true{Text("Shelf Requested · awaiting worker acknowledgement").caption()}
            sourceCard
            HStack{
                ButtonP(title:"Edit Project",disabled:!m.writable){editProject=true}
                if p.identity != nil {ButtonP(title:"Issue Library"){m.selectIssues(p.id)}}
                ButtonP(title:p.shelfRequested==true ? "Withdraw Shelf Request":p.status=="shelved" ? "Unshelve Project":"Shelve Project",disabled:!m.writable){let undo=p.status=="shelved"||p.shelfRequested==true;operation=ProjectOperation(id:undo ? "unshelf":"shelf",title:undo ? "Unshelve Project":"Shelve Project")}
            }
            if p.guide != nil{ButtonP(title:"Development Field Guide"){showGuide=true}}else{ButtonP(title:"Configure Field Guide",disabled:!m.writable){configureGuide=true}}
            ForEach(p.reconciliation ?? [],id:\.kind){r in Text(r.kind.replacingOccurrences(of:"_",with:" ").capitalized+" · "+r.effectiveStatus.replacingOccurrences(of:"_",with:" ").capitalized+" · "+r.reason).caption()}
            if let w=p.worker{WorkerPanel(m:m,p:p,w:w,operation:$operation)}
            HStack{Text("Workstreams").font(.system(size:19,weight:.semibold));Spacer();ButtonP(title:"Add workstream",icon:"plus",disabled:!m.writable){newWork=true}}
            ForEach(m.state.workstreams.filter{$0.projectId==p.id}){w in WorkstreamCard(m:m,w:w)}
            Text("Reviews").font(.system(size:18,weight:.semibold))
            ForEach((m.state.pmReviews ?? []).filter{$0.projectId==p.id}){r in Card{HStack{Text("PM Testing · "+r.title).small();Spacer();ButtonP(title:"Showcase"){m.selectReview(r.id)}}}}
            ForEach((m.state.questions ?? []).filter{$0.projectId==p.id}){q in Card{HStack{Text("Question · "+q.title).small();Spacer();ButtonP(title:"Response"){m.selectReview(q.id)}}}}
            ForEach(m.state.reviews.filter{$0.projectId==p.id}){r in Card{HStack{Text(r.title).font(.system(size:14,weight:.semibold));Spacer();Badge(value:r.status);ButtonP(title:"Review"){m.selectReview(r.id)}}}}
            Text("Workstream reports and worker leases are attributed evidence, not independent verification.").caption()
        }.padding(24)
    }.sheet(isPresented:$showGuide){FieldGuideSheet(m:m,p:p)}.sheet(isPresented:$configureGuide){VStack{Text("Expected Current Environments").font(.headline);TextField("Production, Canary",text:$guideEnvironment);ButtonP(title:"Configure",disabled:!m.writable){Task{let env=guideEnvironment.split(separator:",").map{String($0).trimmingCharacters(in:.whitespaces)};if await m.write("guide.configure",["projectId":p.id,"environments":env]){configureGuide=false}}};ButtonP(title:"Cancel"){configureGuide=false}}.padding(24).frame(width:400).background(P.side)}.sheet(isPresented:$newWork){WorkCreate(m:m,project:p)}.sheet(isPresented:$nextEditing){ProjectNextEdit(m:m,p:p)}.sheet(isPresented:$editProject){ProjectCreate(m:m,project:p)}.sheet(item:$operation){op in ProjectControlSheet(m:m,p:p,op:op)}}
    var sourceCard:some View{Card{VStack(alignment:.leading,spacing:8){
        LabelCaps(value:"Objective");Text(p.objective).font(.system(size:16,weight:.semibold))
        HStack{LabelCaps(value:"Next action");Spacer();ButtonP(title:"Edit next action",disabled:!m.writable){nextEditing=true}};Text(p.nextAction?.isEmpty == false ? p.nextAction!:"Not set").small();if let at=p.nextActionAt{Text("Updated "+Stamp.display(at)).caption()}
        if let identity=p.identity{Text(identity.provider+" · "+identity.externalId).small()}else{Text("Provider Identity Not Registered").caption()}
        if !p.sourceUrl.isEmpty{ButtonP(title:"Open Source",icon:"arrow.up.right.square"){m.openURL(p.sourceUrl)}}
        if let receipt=p.sourceReceipt{Text("Owner-Attested Source").caption();ButtonP(title:"Source Evidence"){m.openURL(receipt.evidenceUrl)}}else if !p.sourceUrl.isEmpty{Text("Source link supplied; not independently verified.").caption()}
    }.frame(maxWidth:.infinity,alignment:.leading)}}
}
struct WorkerPanel:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project;let w:WorkerRecord
    @Binding var operation:ProjectOperation?
    var terminal:Bool{["succeeded","failed","cancelled"].contains(w.phase)}
    var body:some View{Card{VStack(alignment:.leading,spacing:9){
        Text("Worker Lifecycle").font(.system(size:18,weight:.semibold))
        Text(w.lastSummary).small()
        if let hold=w.hold,["paused","hold_ready","resume_requested"].contains(w.phase){Text("Hold Reason: "+hold.reason).small();Text("Resume Condition: "+hold.resumeCondition).small();if hold.requiresOwnerResume==true{Text("Owner Resume Required").caption()}}
        Text(w.reporterLabel+" · "+(!m.projectActive(p) && w.phase=="running" ? "Last Reported Running · Lease Unverified":w.phase.replacingOccurrences(of:"_",with:" "))).caption()
        if m.projectActive(p),let expiry=w.leaseExpiresAt{Text("Lease expires "+Stamp.display(expiry)).caption()}
        DisclosureGroup("Task And Evidence"){
            VStack(alignment:.leading,spacing:6){
                Text("Task: "+w.taskId).small();Text("Run: "+w.runId+" · Generation "+String(w.generation)).small()
                Text("Last Worker Observation: "+Stamp.display(w.lastObservedAt)).caption()
                if let c=w.checkpoint{Text("Checkpoint: "+c.id).small();ButtonP(title:"Checkpoint Evidence"){m.openURL(c.evidenceUrl)}}
                if let t=w.terminal{Text("Terminal Receipt: "+t.outcome).small();ButtonP(title:"Terminal Evidence"){m.openURL(t.evidenceUrl)}}
                if let e=w.evidenceUrl{ButtonP(title:"Latest Evidence"){m.openURL(e)}}
            }.frame(maxWidth:.infinity,alignment:.leading)
        }
        if !terminal{HStack{
            if ["running","resume_requested","recovery_requested"].contains(w.phase){control("pause","Request Pause")}
            if w.phase=="paused" && w.checkpoint != nil && p.status != "shelved" && p.shelfRequested != true{control("resume","Request Resume")}
            if w.phase=="running" && !m.projectActive(p) && w.checkpoint != nil && p.status != "shelved" && p.shelfRequested != true{control("recover","Request Recovery")}
            if w.phase != "cancel_requested"{control("cancel","Request Cancellation")}
        }}
    }.frame(maxWidth:.infinity,alignment:.leading)}}
    func control(_ code:String,_ label:String)->some View{ButtonP(title:label,disabled:!m.writable){operation=ProjectOperation(id:code,title:label)}}
}
struct ProjectControlSheet:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project;let op:ProjectOperation
    @Environment(\.dismiss) var dismiss
    @State var evidence=""
    @State var reason="Owner requested a pause"
    @State var resumeCondition="Explicit resume from acknowledged checkpoint"
    var shelf:Bool{op.id=="shelf"||op.id=="unshelf"}
    var body:some View{SheetShell(title:op.title,help:shelf ? "Preserve history. Shelving waits for worker acknowledgement; unshelving does not automatically resume.":"Record the request for the exact retained worker. No tool execution is initiated."){
        Text(p.name).font(.headline)
        if !shelf,let w=p.worker{Text(w.taskId+" · "+w.runId).small()}
        if op.id=="recover"{TextField("Reconciliation Evidence URL",text:$evidence).textFieldStyle(.roundedBorder)}
        if op.id=="pause"{TextField("Hold Reason",text:$reason).textFieldStyle(.roundedBorder);TextField("Resume Condition",text:$resumeCondition).textFieldStyle(.roundedBorder)}
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Confirm",prominent:true,disabled:!m.writable || (op.id=="recover" && evidence.isEmpty)){Task{
            var payload:[String:Any]=["id":p.id]
            if !shelf,let w=p.worker{payload=["projectId":p.id,"taskId":w.taskId,"runId":w.runId,"generation":w.generation,"action":op.id,"evidenceUrl":evidence,"reason":reason,"resumeCondition":resumeCondition]}
            if await m.write(shelf ? "project."+op.id:"worker.control",payload){dismiss()}
        }}}
    }}
}
struct WorkstreamCard:View{
    @ObservedObject var m:WorkbenchStore
    let w:Workstream
    @State var editing=false
    var body:some View{Card{
        VStack(alignment:.leading,spacing:9){
            HStack{Text(w.title).font(.system(size:15,weight:.semibold));Spacer();Badge(value:w.displayStatus,tint:P.status(w.stale ? "stale":w.status))}
            Text(w.nextStep).small()
            HStack{Text("Reported \(Stamp.display(w.updatedAt))"+((w.observation?.reporterLabel).map{" · "+$0} ?? "")).caption();Spacer();if !w.evidenceUrl.isEmpty{ButtonP(title:"Evidence",icon:"arrow.up.right.square"){m.openURL(w.evidenceUrl)}};ButtonP(title:"Update",disabled:!m.writable || w.workerRun?.retained==true){editing=true}}
        }.frame(maxWidth:.infinity,alignment:.leading)
    }.sheet(isPresented:$editing){WorkEdit(m:m,w:w)}}
}
struct ActivityControls:View {
    @ObservedObject var m:WorkbenchStore
    var body:some View{
        VStack(alignment:.leading,spacing:6){
            HStack(spacing:10){ActivityCheck(label:"Project color",isOn:$m.activityProjectColor);ActivityCheck(label:"Status color",isOn:$m.activityStatusColor)}
            TextField("Search Evidence",text:$m.activityQuery)
            ActivityCheck(label:"Show raw history",isOn:$m.activityRaw)
            Text("\(m.activityMilestones.count) "+(m.activityRaw ? "events":"milestones")+" · \(m.state.events.count) recorded").caption()
        }.frame(maxWidth:.infinity,alignment:.leading)
    }
}
struct ActivityCheck:View{
    let label:String
    @Binding var isOn:Bool
    var body:some View{Button{isOn.toggle()}label:{HStack(spacing:5){Image(systemName:isOn ? "checkmark.square.fill":"square").foregroundStyle(isOn ? P.accentText:P.muted);Text(label).foregroundStyle(P.text)}.font(.system(size:12)).frame(minHeight:24)}.buttonStyle(.plain).accessibilityLabel(label).accessibilityValue(isOn ? "On":"Off")}
}
struct MilestoneRow:View {
    @ObservedObject var m:WorkbenchStore
    let group:ActivityMilestone
    var body:some View{
        let e=group.latest
        Button{m.selected=group.id}label:{
            HStack(alignment:.top,spacing:9){
                RoundedRectangle(cornerRadius:2).fill(m.activityProjectColor ? ActivityProjection.palette[e.palette]:P.stroke).frame(width:4).padding(.vertical,2)
                VStack(alignment:.leading,spacing:6){
                    Text(e.project).font(.system(size:11,weight:.semibold)).foregroundStyle(P.muted).lineLimit(1)
                    Text(m.activityRaw ? e.event.summary:e.title).font(.system(size:13,weight:.semibold)).lineLimit(2).frame(maxWidth:.infinity,alignment:.leading)
                    if !m.activityRaw && e.title != e.event.summary{Text(e.event.summary).small().lineLimit(2)}
                    Badge(value:e.status,tint:m.activityStatusColor ? ActivityProjection.tint(e.status):P.muted)
                    Text(Stamp.display(e.event.createdAt)+(group.events.count>1 ? " · \(group.events.count) updates":"")).caption().lineLimit(2)
                }.frame(maxWidth:.infinity,alignment:.leading)
            }.padding(9).background(m.selected==group.id ? P.accent.opacity(0.10):P.card,in:RoundedRectangle(cornerRadius:7)).overlay(RoundedRectangle(cornerRadius:7).strokeBorder(m.selected==group.id ? P.accent:P.stroke,lineWidth:1))
        }.buttonStyle(.plain).accessibilityLabel(e.project+", "+e.title+", "+e.status)
    }
}
struct MilestoneDetail:View{
    @ObservedObject var m:WorkbenchStore
    let group:ActivityMilestone
    @State private var historyOpen=false
    var body:some View{FlowScroll{
        let e=group.latest
        VStack(alignment:.leading,spacing:20){
            HStack(spacing:8){RoundedRectangle(cornerRadius:2).fill(m.activityProjectColor ? ActivityProjection.palette[e.palette]:P.stroke).frame(width:4,height:22);LabelCaps(value:e.project+" / Activity");Spacer();Badge(value:e.status,tint:m.activityStatusColor ? ActivityProjection.tint(e.status):P.muted)}
            Text(m.activityRaw ? e.event.summary:e.title).font(.system(size:28,weight:.semibold)).fixedSize(horizontal:false,vertical:true)
            Text(Stamp.display(e.event.createdAt)+(group.events.count>1 ? " · \(group.events.count) related updates":"")).small()
            Card{VStack(alignment:.leading,spacing:18){
                detail("What changed",e.event.summary)
                Divider().overlay(P.stroke)
                detail("Verification",group.verification)
                Divider().overlay(P.stroke)
                detail(e.currentStep.isEmpty ? "Next step":"Current next step",!e.nextStep.isEmpty ? e.nextStep:(!e.currentStep.isEmpty ? e.currentStep:"Not recorded"))
                Divider().overlay(P.stroke)
                VStack(alignment:.leading,spacing:6){
                    Text("Evidence").font(.system(size:12,weight:.semibold)).foregroundStyle(P.muted)
                    if group.evidence.isEmpty{Text("No evidence link supplied.").small()}
                    else{ForEach(Array(group.evidence.enumerated()),id:\.element){index,url in ButtonP(title:group.evidence.count==1 ? "Open evidence":"Open evidence \(index+1)",icon:"arrow.up.right.square"){m.openURL(url)}}}
                }
            }.frame(maxWidth:.infinity,alignment:.leading)}
            Text((e.event.reporterLabel.map{"Reported by "+$0+". "} ?? "")+"Links and reported statuses are not independent verification.").caption()
            if group.events.count>1 || m.activityRaw{
                DisclosureGroup(isExpanded:$historyOpen){
                    VStack(alignment:.leading,spacing:12){ForEach(group.events,id:\.event.id){v in
                        VStack(alignment:.leading,spacing:5){Text(Stamp.display(v.event.createdAt)+" · "+v.event.type).caption();Text(v.event.summary).small();if !v.event.evidenceUrl.isEmpty{ButtonP(title:"Evidence",icon:"arrow.up.right.square"){m.openURL(v.event.evidenceUrl)}}}.frame(maxWidth:.infinity,alignment:.leading)
                    }}.padding(.top,8)
                }label:{Text("Related history (\(group.events.count))").font(.system(size:13,weight:.semibold))}
            }
        }.padding(28).frame(maxWidth:.infinity,alignment:.leading)
    }}
    func detail(_ title:String,_ value:String)->some View{VStack(alignment:.leading,spacing:5){Text(title).font(.system(size:12,weight:.semibold)).foregroundStyle(P.muted);Text(value).font(.system(size:15)).fixedSize(horizontal:false,vertical:true)}}
}

struct CaptureDetail:View{
    @ObservedObject var m:WorkbenchStore
    @Environment(\.proofRender) var proof
    @State var text=""
    @State var project=""
    @State var requestIssue=false
    @State var sourceCapture:Capture?
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:18){
            VStack(alignment:.leading,spacing:5){LabelCaps(value:"Capture / Inbox");Text("Capture a thought").font(.system(size:28,weight:.semibold));Text("Keep an idea, question, or next step without turning it into a new task automatically.").small();ButtonP(title:"Request Issue",icon:"plus",disabled:!m.writable || !m.state.projects.contains{$0.identity != nil}){sourceCapture=nil;requestIssue=true}}
            Card{
                VStack(alignment:.leading,spacing:12){
                    LabelCaps(value:"Note")
                    if proof{Text("What do you want to remember?").small().frame(maxWidth:.infinity,minHeight:110,alignment:.topLeading).padding(10).background(P.bg,in:RoundedRectangle(cornerRadius:6))}
                    else{TextEditor(text:$text).font(.system(size:15)).scrollContentBackground(.hidden).frame(minHeight:115).padding(7).background(P.bg,in:RoundedRectangle(cornerRadius:6)).accessibilityLabel("Capture note")}
                    HStack{if proof{Text("Project: Unassigned").small()}else{Picker("Project",selection:$project){Text("Unassigned").tag("");ForEach(m.state.projects){p in Text(p.name).tag(p.id)}}};Spacer();ButtonP(title:"Save capture",icon:"checkmark",prominent:true,disabled:!m.writable || text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty){Task{if await m.write("capture.create",["text":text,"projectId":project.isEmpty ? NSNull():project as Any]){text="";project="";m.selected=m.state.captures.max(by:{$0.createdAt<$1.createdAt})?.id}}}}
                }
            }
            if let capture=m.state.captures.first(where:{$0.id==m.selected}){Card{VStack(alignment:.leading,spacing:8){LabelCaps(value:"Saved capture");Text(capture.text).font(.system(size:16,weight:.medium));Text(m.projectName(capture.projectId)+" · "+Stamp.display(capture.createdAt)).small();if let pid=capture.projectId,m.state.projects.contains(where:{$0.id==pid && $0.identity != nil}){ButtonP(title:"Request Issue",disabled:!m.writable){sourceCapture=capture;requestIssue=true}}}.frame(maxWidth:.infinity,alignment:.leading)}}
            Text("Captures are stored only after the service confirms the save.").caption()
        }.padding(24)
    }.sheet(isPresented:$requestIssue){IssueRequestSheet(m:m,projectId:sourceCapture?.projectId ?? project,capture:sourceCapture)}}
}
struct SheetShell<Content:View>:View{
    let title:String;let help:String;@ViewBuilder var content:()->Content
    var body:some View{VStack(alignment:.leading,spacing:15){Text(title).font(.system(size:24,weight:.semibold));Text(help).small().fixedSize(horizontal:false,vertical:true);content()}.padding(24).frame(width:500).background(P.side).foregroundStyle(P.text).environment(\.colorScheme,.dark)}
}
struct ConnectionSheet:View{
    @ObservedObject var m:WorkbenchStore
    @Environment(\.dismiss) var dismiss
    @State var base=""
    @State var token=""
    @State var validation=""
    @State var loginTask:Task<Void,Never>?
    @State var login:AccessLogin?
    @State var signingIn=false
    @State var connecting=false
    @State var initialized=false
    @State var boundBase=""
    var canUseCloudflare:Bool{(try? AccessJWT.origin(base)) != nil}
    var installed:Bool{AccessLogin.installed() != nil}
    var body:some View{SheetShell(title:"Connect to Workbench",help:"Choose your service. Cloudflare sign-in opens the official browser flow only when you click the button."){
        TextField("Base URL",text:$base).textFieldStyle(.roundedBorder).disabled(signingIn || connecting)
        HStack(spacing:10){
            ButtonP(title:signingIn ? "Waiting for browser…":"Sign in with Cloudflare",icon:"lock.shield",prominent:true,disabled:!canUseCloudflare || !installed || signingIn || connecting || m.busy){signIn()}
            if signingIn {ButtonP(title:"Cancel sign-in"){cancelLogin()}}
        }
        if !installed{Text("Cloudflared is optional and was not found. Use the manual token field below.").caption()}
        else if signingIn{Text("Complete sign-in in your browser. This window will wait up to 3 minutes.").caption()}
        else{Text("Requires an HTTPS origin. The returned token stays in this session only.").caption()}
        Divider()
        SecureField("Optional bearer / Access JWT",text:$token).textFieldStyle(.roundedBorder).disabled(signingIn || connecting)
        if !validation.isEmpty{Text(validation).foregroundStyle(P.red).font(.system(size:12))}
        Text("No token in source, URLs, logs or stored preferences. Opening Workbench refreshes the configured service; later refreshes are manual.").caption()
        HStack{
            ButtonP(title:"Cancel",disabled:connecting){cancelLogin();dismiss()}
            Spacer()
            ButtonP(title:"Connect manually",prominent:true,disabled:m.busy || signingIn || connecting){connect()}
        }
    }.onAppear{base=m.baseURL;boundBase=m.baseURL;token=m.token;initialized=true}
      .onChange(of:base){old,new in
          guard initialized else{return}
          if let a=try? APIEndpoint(boundBase),let b=try? APIEndpoint(new),a.sameOrigin(b.url){boundBase=new;return}
          token="";boundBase=new
      }
      .onDisappear{cancelLogin()}
    }
    func signIn(){
        guard canUseCloudflare,installed,!signingIn,!connecting else{return}
        let helper=AccessLogin(),destination=base
        login=helper;signingIn=true;validation=""
        loginTask=Task{@MainActor in
            defer{if login === helper{signingIn=false;login=nil;loginTask=nil}}
            do{
                let jwt=try await helper.signIn(base:destination)
                guard !Task.isCancelled,login === helper,base==destination else{return}
                token=jwt;signingIn=false;connecting=true
                await m.configure(destination,jwt)
                connecting=false
                if m.link == .connected {dismiss()}else{validation="Sign-in completed, but the service did not connect. Check the address and Access policy, or retry."}
            }catch{
                guard !Task.isCancelled,login === helper else{return}
                validation=(error as? AccessLoginError)?.localizedDescription ?? "Cloudflare sign-in did not complete."
            }
        }
    }
    func cancelLogin(){
        login?.cancel();loginTask?.cancel();login=nil;loginTask=nil;signingIn=false
    }
    func connect(){
        do{_ = try APIEndpoint(base);connecting=true;validation=""
            Task{@MainActor in await m.configure(base,token);connecting=false
                if m.link == .connected{dismiss()}else{validation="Could not connect. Check the service address and token."}
            }
        }catch{validation=error.localizedDescription}
    }
}
struct ProjectCreate:View{
    @ObservedObject var m:WorkbenchStore
    let project:Project?
    @Environment(\.dismiss) var dismiss
    @State var name:String;@State var desc:String;@State var objective:String;@State var source:String
    @State var provider:String;@State var providerId:String;@State var evidence:String
    init(m:WorkbenchStore,project:Project?=nil){
        self.m=m;self.project=project
        _name=State(initialValue:project?.name ?? "");_desc=State(initialValue:project?.description ?? "");_objective=State(initialValue:project?.objective ?? "");_source=State(initialValue:project?.sourceUrl ?? "")
        _provider=State(initialValue:project?.identity?.provider ?? "local");_providerId=State(initialValue:project?.identity?.externalId ?? "");_evidence=State(initialValue:project?.sourceReceipt?.evidenceUrl ?? "")
    }
    var body:some View{SheetShell(title:project==nil ? "Register Project":"Edit Project",help:"Use a stable provider-native ID. For GitHub use the numeric repository ID, not its URL or name."){
        TextField("Project Name",text:$name);TextField("Description",text:$desc);TextField("Objective",text:$objective)
        TextField("Provider (github / local / hosted)",text:$provider).disabled(project?.identity != nil)
        TextField("Provider-Native ID",text:$providerId).disabled(project?.identity != nil)
        TextField("Source URL",text:$source);TextField("Source Evidence URL (Optional)",text:$evidence)
        Text("Owner-attested source evidence does not automatically verify a provider.").caption()
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Save",prominent:true,disabled:!m.writable || name.isEmpty || (project==nil && providerId.isEmpty)){Task{
            var payload:[String:Any]=["name":name,"description":desc,"objective":objective,"sourceUrl":source,"sourceEvidenceUrl":evidence]
            if let p=project{payload["id"]=p.id}
            if !providerId.isEmpty{payload["identity"]=["provider":provider,"externalId":providerId]}
            if await m.write(project==nil ? "project.create":"project.update",payload){dismiss()}
        }}}
    }.textFieldStyle(.roundedBorder)}
}
struct WorkCreate:View{
    @ObservedObject var m:WorkbenchStore
    let project:Project
    @Environment(\.dismiss) var dismiss
    @State var title="";@State var next=""
    var body:some View{SheetShell(title:"New workstream",help:"Creates a reported workstream; no work or tool execution is initiated."){
        TextField("Workstream title",text:$title);TextField("Next step",text:$next)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Create",prominent:true,disabled:!m.writable || title.isEmpty){Task{if await m.write("workstream.create",["projectId":project.id,"title":title,"nextStep":next]){dismiss()}}}}
    }.textFieldStyle(.roundedBorder)}
}
struct WorkEdit:View{
    @ObservedObject var m:WorkbenchStore
    let w:Workstream
    @Environment(\.dismiss) var dismiss
    @State var status="queued";@State var next="";@State var evidence=""
    var body:some View{SheetShell(title:"Update workstream",help:"Report the current status and evidence pointer. No independent verification is implied."){
        Picker("Reported status",selection:$status){ForEach(["queued","running","waiting","blocked","verified","paused"],id:\.self){Text($0.capitalized).tag($0)}}
        TextField("Next step",text:$next);TextField("Evidence URL (optional)",text:$evidence)
        Text("A link is an evidence pointer, not proof by itself.").caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Save update",prominent:true,disabled:!m.writable){Task{if await m.write("workstream.update",["id":w.id,"status":status,"nextStep":next,"evidenceUrl":evidence]){dismiss()}}}}
    }.textFieldStyle(.roundedBorder).onAppear{status=w.status;next=w.nextStep;evidence=w.evidenceUrl}}
}


struct ReviewCreate:View{
    @ObservedObject var m:WorkbenchStore
    @Environment(\.dismiss) var dismiss
    @State var project="";@State var title="";@State var description=""
    @State var a="";@State var ad="";@State var am=""
    @State var b="";@State var bd="";@State var bm="";@State var reviewUrl=""
    var body:some View{SheetShell(title:"New comparison",help:"Create a two-option review with labels, notes and optional image links. This does not execute a task."){
        Picker("Project",selection:$project){ForEach(m.state.projects){p in Text(p.name).tag(p.id)}}
        TextField("Review title",text:$title);TextField("Description",text:$description);TextField("Pinned Pages reader URL (optional)",text:$reviewUrl)
        LabelCaps(value:"Candidate A");TextField("Label",text:$a);TextField("Description",text:$ad);TextField("Media URL (optional)",text:$am)
        LabelCaps(value:"Candidate B");TextField("Label",text:$b);TextField("Description",text:$bd);TextField("Media URL (optional)",text:$bm)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Create review",prominent:true,disabled:!m.writable || project.isEmpty || title.isEmpty || a.isEmpty || b.isEmpty){Task{
            if await m.write("review.create",["projectId":project,"title":title,"description":description,"reviewUrl":reviewUrl,"options":[["id":"a","label":a,"description":ad,"mediaUrl":am],["id":"b","label":b,"description":bd,"mediaUrl":bm]]]){dismiss()}
        }}}
    }.textFieldStyle(.roundedBorder).onAppear{project=m.state.projects.first?.id ?? ""}}
}

struct ProjectNextEdit:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project
    @Environment(\.dismiss) var dismiss
    @State var next=""
    var body:some View{SheetShell(title:"Project next action",help:"Set one concrete next action. Leave blank to clear."){
        TextField("Next action",text:$next)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Save",prominent:true,disabled:!m.writable){Task{if await m.write("project.nextAction",["id":p.id,"nextAction":next]){dismiss()}}}}
    }.textFieldStyle(.roundedBorder).onAppear{next=p.nextAction ?? ""}}
}
struct ReviewPin:View{
    @ObservedObject var m:WorkbenchStore
    let r:Review
    @Environment(\.dismiss) var dismiss
    @State var value=""
    var body:some View{SheetShell(title:"Pin Pages version",help:"Use an exact reader URL containing version and ETag from the configured Pages origin. Leave blank to clear."){
        TextField("Pinned reader URL",text:$value)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Save",prominent:true,disabled:!m.writable){Task{if await m.write("review.pin",["id":r.id,"reviewUrl":value]){dismiss()}}}}
    }.textFieldStyle(.roundedBorder).onAppear{value=r.reviewUrl ?? ""}}
}
struct ReceiptEdit:View{
    @ObservedObject var m:WorkbenchStore
    let r:Review;let stage:String
    @Environment(\.dismiss) var dismiss
    @State var note="";@State var evidence=""
    var body:some View{SheetShell(title:stage=="acknowledged" ? "Confirm acknowledgment":"Confirm handling",help:stage=="acknowledged" ? "Only record after actual confirmation from the intended recipient.":"Only record after the agreed handling actually occurred. This is an owner attestation."){
        TextField(stage=="acknowledged" ? "Who acknowledged it, and how?":"What actually happened?",text:$note)
        TextField("Evidence URL (optional)",text:$evidence)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Record",prominent:true,disabled:!m.writable || note.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty){Task{if let d=r.decision,await m.write("review.receipt",["id":r.id,"stage":stage,"optionId":d.optionId,"decidedAt":d.createdAt,"note":note,"evidenceUrl":evidence]){dismiss()}}}}
    }.textFieldStyle(.roundedBorder)}
}
