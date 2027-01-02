import SwiftUI
import Combine
import AppKit

struct RootView:View {
    @ObservedObject var m:WorkbenchStore
    @Environment(\.proofRender) var proof
    @FocusState private var layerCloseFocused:String?
    @State private var managersOffice=false
    @State private var managerLastPoll=Date.distantPast
    @State private var managerClock=Date()
    #if WORKBENCH_CAPTURE_QUALIFICATION
    private let managerProofView:String?
    // Proof-only state injection exercises the real native view, not a mockup.
    // The compile flag is forbidden for signed distribution builds.
    init(m:WorkbenchStore,managerProofView:String?=nil,managerProofClock:Date?=nil){
        self.m=m;self.managerProofView=managerProofView
        _managersOffice=State(initialValue:managerProofView != nil)
        _managerClock=State(initialValue:managerProofClock ?? Date())
    }
    #endif
    @AppStorage("Workbench.accent") private var selectedAccent="violet"
    var detailPresented:Bool{m.detailPresented}
    var captureControl:some View{
        Button{m.openCapture()}label:{
            Image(systemName:"plus").font(.system(size:24,weight:.heavy)).foregroundStyle(P.text).frame(width:44,height:44)
                .background(P.card,in:RoundedRectangle(cornerRadius:9)).overlay(RoundedRectangle(cornerRadius:9).strokeBorder(P.stroke,lineWidth:1))
        }.buttonStyle(.plain).accessibilityLabel("Capture").help("Capture").keyboardShortcut("n",modifiers:[.command,.shift])
    }
    var body:some View{
        ZStack{VStack(spacing:0){
            header
            if managersOffice{
                #if WORKBENCH_CAPTURE_QUALIFICATION
                ManagerOfficeExperimental(m:m,now:managerClock,proofInitialView:managerProofView)
                #else
                ManagerOfficeExperimental(m:m,now:managerClock)
                #endif
            }
            else{HStack(spacing:0){
                Sidebar(m:m).frame(width:175)
                Rectangle().fill(P.stroke).frame(width:1)
                MiddlePane(m:m).frame(width:255)
                Rectangle().fill(P.stroke).frame(width:1)
                detail.frame(maxWidth:.infinity,maxHeight:.infinity)
            }.frame(maxHeight:.infinity)}
            footer
        }.disabled(detailPresented).accessibilityHidden(detailPresented)
        ForEach(m.detailStack){d in
            detailLayer(d)
                .disabled(m.currentDetail != d).accessibilityHidden(m.currentDetail != d)
        }
        }.onExitCommand{if m.detailPresented{m.closeDetail()}}.frame(maxWidth:.infinity,maxHeight:.infinity).background(P.bg).foregroundStyle(P.text).environment(\.colorScheme,.dark)
        // The same top-right affordance stays available above detail layers;
        // the background copy is hidden, not a second navigation action.
        .overlay(alignment:.topTrailing){if detailPresented{captureControl.padding(.trailing,17).padding(.top,6)}}
        .environment(\.openURL,OpenURLAction{url in if m.openInternalDetailURL(url){return .handled};return .systemAction})
        .sheet(isPresented:$m.captureOpen){CapturePanel(m:m)}
        .sheet(isPresented:$m.settingsOpen){WorkbenchSettingsSheet(m:m)}
        .alert("Changes were not saved",isPresented:$m.showConflict){Button("Review current state",role:.cancel){}} message:{Text(m.message)}
        .onReceive(Timer.publish(every:8,on:.main,in:.common).autoconnect()){now in if managersOffice{managerClock=now;if now.timeIntervalSince(managerLastPoll)<60{return}};managerLastPoll=now;Task{await m.quietRefresh()}}
    }
    var header:some View{
        HStack(spacing:14){
            HStack(spacing:8){WorkbenchBrandMark(accent:P.accentColor(selectedAccent),size:38);Text("Workbench").font(.system(size:16,weight:.semibold)).tracking(0.1)}
            
            Spacer()
            ButtonP(title:managersOffice ? "Advanced workspace":"Manager’s Office (experimental)"){managerClock=Date();managersOffice.toggle()}
            if m.fixture {Badge(value:"Generic fixture",tint:P.amber)}
            else {Badge(value:m.link == .connected ? "Connected":m.link == .connecting ? "Connecting":"Disconnected",tint:m.link == .connected ? P.green:P.amber)}
            if m.link == .failed {ButtonP(title:"Try Again",icon:"arrow.clockwise",disabled:m.busy || m.fixture){Task{await m.refresh()}}}
            captureControl.opacity(detailPresented ? 0:1).accessibilityHidden(detailPresented)

        }.padding(.horizontal,17).frame(height:57).background(P.side).dividerLine()
    }
    var footer:some View{
        HStack(spacing:9){Circle().fill(m.link == .connected ? P.green:P.amber).frame(width:6,height:6);Text(m.message).font(.system(size:11,weight:.medium)).lineLimit(2)
            Spacer();if let synced=m.lastSynced{Text("Last sync \(synced.formatted(date:.omitted,time:.shortened))").caption()}
            NativeUpdateControl(enabled:!m.fixture)
        }.padding(.horizontal,16).padding(.vertical,11).background(P.side).overlay(Rectangle().fill(P.stroke).frame(height:1),alignment:.top)
    }
    @ViewBuilder var detail:some View{
        switch m.section {
        case .today:TodayDetail(m:m)
        case .projects:EmptyPanel(icon:"folder",title:"Choose A Project",detail:"Select a project to open its details and controls.")
        case .reviews:EmptyPanel(icon:"rectangle.on.rectangle",title:"Review Studio",detail:"Select a review to open its exact details and decisions.")
        case .workshops:EmptyPanel(icon:"bubble.left.and.bubble.right",title:"Workshop",detail:"Select a project conversation to open its transcript.")
        case .activity:EmptyPanel(icon:"waveform.path.ecg",title:"Activity",detail:"Select a history record or activity event to open its retained details.")
        case .capture:TodayDetail(m:m)
        case .issues:if let p=m.state.projects.first(where:{$0.id==m.selected && $0.identity != nil}){IssueLibraryDetail(m:m,p:p).id(p.id)}else{EmptyPanel(icon:"list.bullet.rectangle",title:"No Registered Project",detail:"Register a project identity before requesting work.")}
        }
    }
    func detailLayer(_ d:WorkbenchDetail)->some View{
        GeometryReader{g in ZStack{
            Color.black.opacity(0.66).ignoresSafeArea().accessibilityHidden(true)
            VStack(spacing:0){
                HStack{
                    Text(d.title).font(.system(size:19,weight:.semibold))
                    if let id=displayID(d){ButtonP(title:id){NSPasteboard.general.clearContents();NSPasteboard.general.setString(id,forType:.string);m.message="Copied "+id}}
                    Spacer();Button(m.detailStack.count>1 ? "Back":"Close"){m.closeDetail()}.focused($layerCloseFocused,equals:d.id).accessibilityLabel(m.detailStack.count>1 ? "Back To Previous Details":"Close "+d.title)
                }.padding(18)
                Divider().overlay(P.stroke)
                layerContent(d).frame(maxWidth:.infinity,maxHeight:.infinity)
            }.frame(width:min(900,max(360,g.size.width-48)),height:min(780,max(360,g.size.height-48))).background(P.side,in:RoundedRectangle(cornerRadius:13)).overlay(RoundedRectangle(cornerRadius:13).strokeBorder(P.stroke,lineWidth:1)).clipShape(RoundedRectangle(cornerRadius:13)).shadow(radius:24).accessibilityElement(children:.contain).accessibilityLabel(d.title)
                .environment(\.nativeDetailOrigin,d.id)
                .onAppear{if m.currentDetail==d{layerCloseFocused=d.id}}
        }}
    }
    func displayID(_ d:WorkbenchDetail)->String?{
        if case .history(let id)=d{return m.historicalReference(id)?.displayId}
        let id=d.recordID
        return m.state.issues?.first(where:{$0.id==id})?.displayId ?? m.state.pmReviews?.first(where:{$0.id==id})?.displayId ?? m.state.questions?.first(where:{$0.id==id})?.displayId ?? m.state.reviews.first(where:{$0.id==id})?.displayId
    }
    @ViewBuilder func layerContent(_ d:WorkbenchDetail)->some View{
        switch d{
        case .project(let id):
            if let p=m.state.projects.first(where:{$0.id==id}){ProjectDetail(m:m,p:p).id(p.id)}else{Text("Project no longer available.").small()}
        case .issueLibrary(let id):
            if let p=m.state.projects.first(where:{$0.id==id && $0.identity != nil}){IssueLibraryDetail(m:m,p:p).id(p.id)}else{Text("Project no longer available.").small()}
        case .issue(let id):
            if let i=m.state.issues?.first(where:{$0.id==id}),let p=m.state.projects.first(where:{$0.id==i.projectId}){IssueLibraryDetail(m:m,p:p,focusedIssueId:id).id(id)}else{Text("Issue no longer available.").small()}
        case .history(let id):
            if let h=m.historicalReference(id){HistoricalReviewDetailView(m:m,entry:h).id(h.id)}else{Text("Historical record no longer available.").small()}
        case .workshop(let id):
            if let w=m.state.workshopSessions?.first(where:{$0.id==id}){WorkshopChatDetail(m:m,sessionId:w.id).id(w.id)}
            else if let r=m.state.reviews.first(where:{$0.id==id && $0.mode=="workshop"}){WorkshopDetail(m:m,r:r).id(r.id+":"+String(r.draftRevision ?? 0)+":"+String(r.ratingRevision ?? 0)+":"+r.status)}
            else{Text("Workshop no longer available.").small()}
        case .review(let id):
            if let i=m.state.issues?.first(where:{$0.id==id}),let p=m.state.projects.first(where:{$0.id==i.projectId}){IssueDraftReviewDetail(m:m,p:p,i:i).id(i.id+":"+String(i.draftRevision)+":"+i.status)}
            else if let r=m.state.pmReviews?.first(where:{$0.id==id}){PMReviewDetail(m:m,r:r).id(r.id+":"+r.status)}
            else if let q=m.state.questions?.first(where:{$0.id==id}){QuestionDetail(m:m,q:q).id(q.id+":"+q.status)}
            else if let r=m.state.reviews.first(where:{$0.id==id}){ReviewDetail(m:m,r:r).id(r.id)}
            else{Text("Review no longer available.").small()}
        case .milestone(let id):
            if let g=m.milestone(id){MilestoneDetail(m:m,group:g).id(id)}else{Text("Activity no longer available.").small()}
        case .attention:CommandAttentionDetail(m:m)
        case .status(let key):CommandStatusDetail(m:m,key:key)
        }
    }

}
struct Sidebar:View {
    @ObservedObject var m:WorkbenchStore
    var body:some View{
        VStack(alignment:.leading,spacing:13){
            LabelCaps(value:"Workspace")
            ForEach(Section.allCases){s in
                Button{m.changeSection(s)}label:{
                    HStack(spacing:10){NavigationRaster(name:s.navAsset);Text(s.rawValue).font(.system(size:13,weight:m.section==s ? .semibold:.regular));Spacer();if s == .reviews && m.pendingCount>0{Text("\(m.pendingCount)").font(.system(size:10,weight:.semibold,design:.monospaced)).foregroundStyle(P.text)}}
                        .padding(.horizontal,9).frame(minHeight:44).background(m.section==s ? Color.white.opacity(0.12):Color.clear,in:RoundedRectangle(cornerRadius:6)).overlay(RoundedRectangle(cornerRadius:6).strokeBorder(m.section==s ? Color.white.opacity(0.65):Color.clear,lineWidth:1))
                }.buttonStyle(.plain).accessibilityLabel(s.rawValue).accessibilityAddTraits(m.section==s ? .isSelected:[]).help(s.rawValue)
            }
            Spacer()
            ButtonP(title:"Settings",icon:"gearshape"){m.settingsOpen=true}
            VStack(alignment:.leading,spacing:7){LabelCaps(value:"Source");Text(m.fixture ? "Example state":m.link == .connected ? "Connected service":"Disconnected").font(.system(size:12,weight:.semibold));Text("Reported status is not independent verification.").caption().fixedSize(horizontal:false,vertical:true)}.padding(9).background(P.pane,in:RoundedRectangle(cornerRadius:6))
        }.padding(12).background(P.side)
    }
}
struct MiddlePane:View{
    @ObservedObject var m:WorkbenchStore
    @State private var showProject=false
    @FocusState private var focusedProject:String?
    @FocusState private var reviewSearchFocused:Bool
    @State private var showWorkshop=false
    @State private var reviewSearch=""
    func matchesReview(_ title:String,_ id:String?)->Bool{let q=reviewSearch.trimmingCharacters(in:.whitespacesAndNewlines);return q.isEmpty || title.localizedCaseInsensitiveContains(q) || id?.localizedCaseInsensitiveContains(q)==true}
    var body:some View{
        VStack(alignment:.leading,spacing:0){
            VStack(alignment:.leading,spacing:10){
                HStack{VStack(alignment:.leading,spacing:4){LabelCaps(value:"Browse");Text(m.section.rawValue).font(.system(size:19,weight:.semibold))};Spacer()
                    if m.section == .projects{ButtonP(title:"New",icon:"plus",disabled:!m.writable){showProject=true}}
                }
                if m.section == .reviews{TextField("Find Review By ID Or Title",text:$reviewSearch).focused($reviewSearchFocused)}
                if m.section == .workshops{ButtonP(title:"New Workshop",icon:"plus",disabled:!m.writable || !m.state.projects.contains(where:{$0.identity != nil})){showWorkshop=true}}
            }.padding(14)
            Rectangle().fill(P.stroke).frame(height:1)
            if m.section == .activity{ActivityControls(m:m).padding(.horizontal,12).padding(.vertical,10);Rectangle().fill(P.stroke).frame(height:1)}
            FlowScroll{
                VStack(alignment:.leading,spacing:8){
                    switch m.section{
                    case .today:
                        metric("Needs Review · Action Cards",m.attention.count,"rectangle.on.rectangle",P.accentText,focus:"attention"){m.openDetail(.attention)}
                        ForEach(["queued","working","verifying","deploying","blocked","on_hold"],id:\.self){k in metric(m.statusLabel(k),m.statusCount(k),"list.bullet.rectangle",P.accentText,focus:k){m.openDetail(.status(k))}}
                    case .projects:
                        ForEach(ProjectLanes.order,id:\.self){lane in if m.state.projects.contains(where:{m.projectLane($0)==lane}){LabelCaps(value:ProjectLanes.label(lane));ForEach(m.state.projects.filter{m.projectLane($0)==lane}){p in row(p.name,p.objective,m.projectLabel(p),p.id)}}}
                    case .issues:
                        ForEach(m.state.projects.filter{$0.identity != nil}){p in row(p.name,"\((m.state.issues ?? []).filter{$0.projectId==p.id}.count) issue records",(p.queueControl?.pendingDrafts ?? 0)>0 ? "Issue Draft Approval":nil,p.id)}
                    case .reviews:
                        LabelCaps(value:"Needs Review · "+String(m.reviewAttention.count))
                        ForEach(m.reviewAttention.filter{matchesReview($0.title,$0.displayId)}){a in Button{m.selected=a.targetId;m.openAttention(a)}label:{VStack(alignment:.leading,spacing:5){Text(a.title).small();Text(a.gate+" · "+m.projectName(a.projectId)).caption();Text(a.actionLabel).font(.system(size:11,weight:.semibold)).foregroundStyle(P.accentText)}.frame(maxWidth:.infinity,alignment:.leading).padding(10).background(m.selected==a.targetId ? P.accent.opacity(0.12):P.card,in:RoundedRectangle(cornerRadius:7))}.buttonStyle(.plain).focused($focusedProject,equals:a.targetId).accessibilityLabel(a.actionLabel+": "+a.title)}
                    case .workshops:
                        ForEach(m.workshopRows){w in
                            row(w.title,m.projectName(w.projectId),w.status,w.id)
                                .accessibilityValue(m.projectName(w.projectId)+" · "+w.status)
                        }
                    case .activity:
                        LabelCaps(value:"Review History · "+String(m.reviewHistoryEntries.count))
                        ForEach(m.reviewHistoryEntries){h in Button{m.selectHistory(h.id)}label:{VStack(alignment:.leading,spacing:5){Text(h.title).small();Text(m.projectName(h.projectId)+" · "+h.kindLabel+" · Revision "+String(h.revision)).caption();if let code=h.displayId{Text(code).caption()};Text(h.outcome).caption()}.frame(maxWidth:.infinity,alignment:.leading).padding(10).background(P.card,in:RoundedRectangle(cornerRadius:7))}.buttonStyle(.plain).focused($focusedProject,equals:h.id).accessibilityLabel("Open Historical Review: "+h.title)}
                        LabelCaps(value:"Activity History")
                        ForEach(m.activityMilestones){g in MilestoneRow(m:m,group:g)}
                    case .capture:EmptyView() // legacy alias opens the global sheet
                    }
                }.padding(11)
            }
            if m.link != .connected && !m.fixture{Text("No live connection. Data may be stale.").caption().padding(12)}
        }.background(P.pane).onChange(of:m.focusReturnVersion){_ in
            guard m.focusReturnOrigin=="tab:"+m.section.rawValue,let returned=m.focusReturnDetail else{return}
            if m.section == .reviews{
                let visible=m.reviewAttention.filter{matchesReview($0.title,$0.displayId)}
                if let next=visible.first(where:{$0.targetId==returned.recordID}) ?? visible.first{focusedProject=next.targetId}
                else{reviewSearchFocused=true}
            }else{focusedProject=returned.recordID}
        }.sheet(isPresented:$showProject){ProjectCreate(m:m)}.sheet(isPresented:$showWorkshop){WorkshopSessionCreate(m:m)}
    }
    func metric(_ title:String,_ n:Int,_ icon:String,_ color:Color,focus:String,action:@escaping()->Void)->some View{
        Button(action:action){HStack{Image(systemName:icon).foregroundStyle(color);Text(title).font(.system(size:12));Spacer();Text("\(n)").font(.system(size:17,weight:.semibold,design:.monospaced)).foregroundStyle(color)}.padding(12).background(P.card,in:RoundedRectangle(cornerRadius:6))}.buttonStyle(.plain).focused($focusedProject,equals:focus)
    }
    func row(_ title:String,_ sub:String,_ status:String?,_ id:String)->some View{
        Button{m.selected=id;if m.section == .projects{m.selectProject(id)}else if m.section == .reviews{m.selectReview(id)}else if m.section == .workshops{m.selectWorkshop(id)}}label:{VStack(alignment:.leading,spacing:6){Text(title).font(.system(size:13,weight:.semibold)).lineLimit(2);Text(sub).small().lineLimit(2);if let status{Badge(value:status)}}.padding(10).frame(maxWidth:.infinity,alignment:.leading).background(m.selected==id ? P.accent.opacity(0.10):P.card,in:RoundedRectangle(cornerRadius:7)).overlay(RoundedRectangle(cornerRadius:7).strokeBorder(m.selected==id ? P.accent:P.stroke,lineWidth:1))}.buttonStyle(.plain).focused($focusedProject,equals:id).accessibilityLabel(title)
    }
}
struct TodayDetail:View {
    @ObservedObject var m:WorkbenchStore
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:18){
            Text("Command Deck").font(.system(size:29,weight:.semibold))
            if m.link != .connected && !m.fixture {
                Card{VStack(alignment:.leading,spacing:10){Text("Connect to Workbench").font(.system(size:18,weight:.semibold));Text("No source has been verified. Connect before reading or writing tasks.").small();ButtonP(title:"Configure connection",icon:"gearshape",prominent:true){m.settingsOpen=true}}.frame(maxWidth:.infinity,alignment:.leading)}
            }
            heading("Needs Review","")
            if m.attention.isEmpty{Text("No Requests Need Your Attention").small()}
            ForEach(Array(m.attention.prefix(3))){a in Card{HStack{VStack(alignment:.leading,spacing:5){Text(a.title).font(.system(size:15,weight:.semibold));Text(a.gate+" · "+m.projectName(a.projectId)).small()};Spacer();if let id=a.displayId{ButtonP(title:id){NSPasteboard.general.clearContents();NSPasteboard.general.setString(id,forType:.string);m.message="Copied "+id}};ButtonP(title:a.actionLabel,prominent:true){m.openAttention(a)}.restoreDetailFocus(m,a.targetId)}}}
            if m.attention.count>3{ButtonP(title:"View All "+String(m.attention.count)+" Requests"){m.openDetail(.attention)}.restoreDetailFocus(m,"attention")}
            heading("Work In Progress","")
            if m.workInProgress.isEmpty{Text("No Active Work").small()}
            ForEach(m.workInProgress){w in CommandProgressRow(m:m,row:w)}
            heading("Waiting Or Queued","")
            if m.waitingStatusUnits.isEmpty{Text("No Waiting Work").small()}
            ForEach(m.waitingStatusUnits){item in
                if let w=m.selectedProgress(item.id){CommandProgressRow(m:m,row:w)}else{CommandStatusRow(m:m,item:item)}
            }
            heading("Recent Activity","Latest meaningful milestones")
            ForEach(Array(ActivityProjection.groups(m.state).prefix(3))){g in HStack{Text(g.latest.project+" · "+g.latest.title).font(.system(size:13));Spacer();Badge(value:g.latest.event.presentationStatus?.label ?? g.latest.status,tint:m.activityStatusColor ? ActivityProjection.tint(g.latest.status):P.muted);Text(Stamp.display(g.latest.event.createdAt)).caption()}.padding(.vertical,6)}
        }.padding(24)
    }}
    func heading(_ title:String,_ sub:String)->some View{VStack(alignment:.leading,spacing:4){Text(title).font(.system(size:18,weight:.semibold));if !sub.isEmpty{Text(sub).caption()}}}
}
struct CommandProgressRow:View{
    @ObservedObject var m:WorkbenchStore
    let row:CommandProgress
    var body:some View{let w=row;let key=m.statusUnits.first(where:{$0.id==w.id}).map{m.unitKey($0)} ?? w.presentationStatus?.key;Card{VStack(alignment:.leading,spacing:7){
        Text(w.projectName+(w.batchCount>1 ? " · "+String(w.batchCount)+" Related Issues":"")).small()
        HStack{Text(w.title).font(.system(size:15,weight:.semibold));Spacer();Badge(value:m.progressLabel(w),tint:key=="blocked" ? P.red:key=="working" ? P.green:P.amber)}
        if !m.activeProgress(w){let reason=m.statusUnits.first(where:{$0.id==w.id}).map{m.unitReason($0)} ?? w.reason;if !reason.isEmpty{Text(reason).caption().fixedSize(horizontal:false,vertical:true)}}
        HStack{ButtonP(title:"Open Issue"){m.selectIssue(w.id,projectId:w.projectId)}.restoreDetailFocus(m,w.id);if let u=w.releaseEvidenceUrl{ButtonP(title:"Release Evidence"){m.openReviewURL(u)}};if let u=w.ciEvidenceUrl{ButtonP(title:"CI Evidence"){m.openReviewURL(u)}};if let r=w.reviewId{ButtonP(title:"Open Review"){m.selectReview(r)}.restoreDetailFocus(m,r)};if let v=w.sourceIssue,let u=URL(string:v){Link("Source Issue",destination:u)};if let v=w.sourcePR,let u=URL(string:v){Link("PR",destination:u)};if let v=w.sourceChecks,let u=URL(string:v){Link("Checks",destination:u)}}
    }}}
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
    @MainActor init(m:WorkbenchStore,r:Review){
        self.m=m;self.r=r
        let d=m.savedDraft("visual:"+r.id)
        _chosen=State(initialValue:m.fixture && r.id=="r1" ? "a":r.decision?.optionId ?? d["chosen"] ?? "")
        _grade=State(initialValue:m.fixture && r.id=="r1" ? "A-":d["grade"] ?? "")
        _notes=State(initialValue:m.fixture && r.id=="r1" ? "Clear route hierarchy. Keep the lighter contours.":d["notes"] ?? "")
    }
    let grades=["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D","F"]
    var body:some View{
        FlowScroll{
            VStack(alignment:.leading,spacing:16){
                HStack{VStack(alignment:.leading,spacing:5){LabelCaps(value:m.projectName(r.projectId)+" / Review");Text(r.title).font(.system(size:27,weight:.semibold));NativeMarkdown(raw:r.description);CopyMarkdown(value:visualMarkdown(r));if let label=r.reporterLabel{Text("Reported by "+label).caption()}};Spacer();Badge(value:r.status)}
                HStack{LabelCaps(value:"Compare candidates");Spacer();Text("Select an option to record your decision").caption()}
                LazyVGrid(columns:[GridItem(.flexible(),spacing:12),GridItem(.flexible(),spacing:12)],alignment:.leading,spacing:12){ForEach(r.options){o in candidate(o)}}
                if let decision=r.decision{Card{VStack(alignment:.leading,spacing:8){LabelCaps(value:"Recorded decision");Text(r.options.first{$0.id==decision.optionId}?.label ?? decision.optionId).font(.system(size:18,weight:.semibold));Text("Grade: "+(decision.grade.isEmpty ? "Not graded":decision.grade)).small();NativeMarkdown(raw:decision.notes);Text(Stamp.display(decision.createdAt)).caption()}.frame(maxWidth:.infinity,alignment:.leading)}}
                else if r.status=="pending" {decisionPanel}
                Text("Review decisions record feedback only; they do not authorize deployment or tool execution.").caption()
            }.padding(24)
        }.onAppear{if chosen.isEmpty{chosen=r.decision?.optionId ?? ""}}.onChange(of:chosen){_,_ in saveDraft()}.onChange(of:grade){_,_ in saveDraft()}.onChange(of:notes){_,_ in saveDraft()}
    }
    func saveDraft(){if r.status=="pending"{m.stageDraft("visual:"+r.id,["chosen":chosen,"grade":grade,"notes":notes])}}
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
                HStack{Text(m.writable ? "Saves to the shared service":m.fixture ? "Fixture · writes disabled":"Disconnected · writes disabled").caption();Spacer();ButtonP(title:"Record decision",icon:"checkmark",prominent:true,disabled:chosen.isEmpty || !m.writable){Task{if await m.write("review.decide",["id":r.id,"optionId":chosen,"grade":grade,"notes":notes]){warning="";m.clearDraft("visual:"+r.id)}}}}
            }
        }
    }
}

func laneTint(_ lane:String)->Color{switch lane{case "working":return P.green;case "blocked":return P.red;case "needs_review","on_hold","queued","deploying","verifying":return P.amber;default:return P.muted}}
struct ProjectOperation:Identifiable {let id:String;let title:String}
struct ProjectDetail:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project
    @State var requestIssue=false
    @State var showGuide=false
    @State var guideMigration=false
    @State var editProject=false
    @State var operation:ProjectOperation?
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:17){
            HStack{VStack(alignment:.leading,spacing:6){Text(p.name).font(.system(size:29,weight:.semibold));Text(p.description).small()};Spacer();Badge(value:m.projectLabel(p),tint:laneTint(m.projectLane(p)))}
            Text(m.projectReason(p)).small()
            if let ci=p.ciMonitoring,ci.health != "disabled"{Text("CI Monitoring · "+ci.health.replacingOccurrences(of:"_",with:" ").capitalized).small();ForEach(Array(ci.alerts.enumerated()),id:\.offset){_,a in HStack{Text(a.jobKey+" · "+a.status.replacingOccurrences(of:"_",with:" ").capitalized).small();ButtonP(title:"CI Evidence"){m.openReviewURL(a.evidenceUrl)}}}}
            if p.lifecycle?.needsOwner==true && m.projectActive(p){Badge(value:"Worker Lease Active",tint:P.green)}
            if p.shelfRequested==true{Text("Shelf Requested · awaiting worker acknowledgement").caption()}
            if let next=m.nextAction(p.id){
                if let a=next.nextAction{Card{HStack{VStack(alignment:.leading,spacing:5){LabelCaps(value:"Next Action");Text(a.title).font(.system(size:15,weight:.semibold))};Spacer();ButtonP(title:a.actionLabel,prominent:true){m.openAttention(a)}}}}
                if let title=next.activeIssueTitle{Text(title).small()}
                HStack{if let url=next.sourceIssue{ButtonP(title:"GitHub Issue"){m.openURL(url)}};if let url=next.sourcePR{ButtonP(title:"GitHub PR"){m.openURL(url)}};if let url=next.sourceChecks{ButtonP(title:"GitHub Checks"){m.openURL(url)}}}
            }
            sourceCard
            HStack{
                ButtonP(title:"Edit Project",disabled:!m.writable){editProject=true}
                if p.identity != nil {ButtonP(title:"Issue Library"){m.selectIssues(p.id)}.restoreDetailFocus(m,p.id);ButtonP(title:"Request Issue",disabled:!m.writable){requestIssue=true}}
                ButtonP(title:p.shelfRequested==true ? "Withdraw Shelf Request":p.status=="shelved" ? "Unshelve Project":"Shelve Project",disabled:!m.writable){let undo=p.status=="shelved"||p.shelfRequested==true;operation=ProjectOperation(id:undo ? "unshelf":"shelf",title:undo ? "Unshelve Project":"Shelve Project")}
            }
            if p.guideAccess?.state=="external",let url=p.guideAccess?.url{
                ButtonP(title:"Development Field Guide"){m.openReviewURL(url)}
                Text((p.guideAccess?.coverage ?? []).map{$0.environment+" · "+$0.release+" ("+$0.status+")"}.joined(separator:" · ")).caption()
            }else if p.guideAccess?.state=="native" || (p.guideAccess==nil && p.guide != nil){ButtonP(title:"Development Field Guide"){showGuide=true}}
            else if p.guideAccess?.state=="absent"{ButtonP(title:"Create Field Guide",disabled:!m.writable){Task{_ = await m.write("guide.request",["projectId":p.id])}}}
            else{ButtonP(title:p.guideAccess?.state=="pending" ? "Field Guide Requested":p.guideAccess?.state=="stale" ? "Development Field Guide":"Create Field Guide",disabled:true){};Text(p.guideAccess?.reason ?? "Existing Guide identity and access require reconciliation before creation.").caption()}
            if let old=p.guideAccess?.formerArchiveUrl{ButtonP(title:"Former Guide Archive"){m.openReviewURL(old)}}
            if p.guideAccess?.migration != nil{ButtonP(title:"Move Field Guide Link",disabled:!m.writable){guideMigration=true}}
            ForEach(p.reconciliation ?? [],id:\.kind){r in Text(r.kind.replacingOccurrences(of:"_",with:" ").capitalized+" · "+r.effectiveStatus.replacingOccurrences(of:"_",with:" ").capitalized+" · "+r.reason).caption()}
            if let w=p.worker{WorkerPanel(m:m,p:p,w:w,operation:$operation)}
            Text("Workstreams").font(.system(size:19,weight:.semibold))
            ForEach(m.state.workstreams.filter{$0.projectId==p.id}){w in WorkstreamCard(m:m,w:w)}
            Text("Reviews").font(.system(size:18,weight:.semibold))
            ForEach((m.state.pmReviews ?? []).filter{$0.projectId==p.id}){r in Card{HStack{Text("PM Testing · "+r.title).small();Spacer();ButtonP(title:"Showcase"){m.selectReview(r.id)}.restoreDetailFocus(m,r.id)}}}
            ForEach((m.state.questions ?? []).filter{$0.projectId==p.id}){q in Card{HStack{Text("Question · "+q.title).small();Spacer();ButtonP(title:"Response"){m.selectReview(q.id)}.restoreDetailFocus(m,q.id)}}}
            ForEach(m.state.reviews.filter{$0.projectId==p.id && $0.mode != "workshop"}){r in Card{HStack{Text(r.title).font(.system(size:14,weight:.semibold));Spacer();Badge(value:r.status);ButtonP(title:"Review"){m.selectReview(r.id)}.restoreDetailFocus(m,r.id)}}}
            Text("Workstream reports and worker leases are attributed evidence, not independent verification.").caption()
        }.padding(24)
    }.confirmationDialog("Move Field Guide Link?",isPresented:$guideMigration,titleVisibility:.visible){if let g=p.guideAccess?.migration{Button("Move Guide Link"){Task{_ = await m.write("guide.rebind",["projectId":p.id,"expectedRevision":g.expectedRevision,"priorUrl":g.priorUrl,"url":g.url,"reportId":g.reportId,"confirm":true])}}};Button("Cancel",role:.cancel){}} message:{if let g=p.guideAccess?.migration{Text("Current: "+g.priorUrl+"\nVerified new: "+g.url+"\nFormer archive and evidence remain unchanged.")}}.sheet(isPresented:$showGuide){FieldGuideSheet(m:m,p:p)}.sheet(isPresented:$requestIssue){IssueRequestSheet(m:m,projectId:p.id,capture:nil)}.sheet(isPresented:$editProject){ProjectCreate(m:m,project:p)}.sheet(item:$operation){op in ProjectControlSheet(m:m,p:p,op:op)}}
    var sourceCard:some View{Card{VStack(alignment:.leading,spacing:8){
        LabelCaps(value:"Objective");Text(p.objective).font(.system(size:16,weight:.semibold))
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
        VStack(alignment:.leading,spacing:7){
            Text("Task And Evidence").font(.system(size:14,weight:.semibold))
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
            HStack{Text("Reported \(Stamp.display(w.updatedAt))"+((w.observation?.reporterLabel).map{" · "+$0} ?? "")).caption();Spacer();if !w.evidenceUrl.isEmpty{ButtonP(title:"Evidence",icon:"arrow.up.right.square"){m.openURL(w.evidenceUrl)}};if w.orphanRemovalEligible==true{ButtonP(title:"Remove Orphan",disabled:!m.writable){editing=true}}}
        }.frame(maxWidth:.infinity,alignment:.leading)
    }.sheet(isPresented:$editing){OrphanRemoval(m:m,w:w)}}
}
struct ActivityControls:View {
    @ObservedObject var m:WorkbenchStore
    var body:some View{
        VStack(alignment:.leading,spacing:6){
            HStack(spacing:10){ActivityCheck(label:"Project color",isOn:$m.activityProjectColor);ActivityCheck(label:"Status color",isOn:$m.activityStatusColor)}
            TextField("Search Evidence",text:$m.activityQuery)
            Picker("Review History Project",selection:$m.historyProject){Text("All Projects").tag("");ForEach(m.state.projects){Text($0.name).tag($0.id)}}
            Picker("Review History Type",selection:$m.historyKind){Text("All Review Types").tag("");Text("Issue Drafts").tag("issue_draft");Text("PM Testing").tag("pm_testing");Text("Questions").tag("question");Text("Visual Decisions").tag("visual")}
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
        Button{m.selected=group.id;m.selectMilestone(group.id)}label:{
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
        }.buttonStyle(.plain).accessibilityLabel(e.project+", "+e.title+", "+e.status).restoreDetailFocus(m,group.id)
    }
}
struct MilestoneDetail:View{
    @ObservedObject var m:WorkbenchStore
    let group:ActivityMilestone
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
                VStack(alignment:.leading,spacing:8){
                    Text("Related History (\(group.events.count))").font(.system(size:13,weight:.semibold))
                    VStack(alignment:.leading,spacing:12){ForEach(group.events,id:\.event.id){v in
                        VStack(alignment:.leading,spacing:5){Text(Stamp.display(v.event.createdAt)+" · "+v.event.type).caption();Text(v.event.summary).small();if !v.event.evidenceUrl.isEmpty{ButtonP(title:"Evidence",icon:"arrow.up.right.square"){m.openURL(v.event.evidenceUrl)}}}.frame(maxWidth:.infinity,alignment:.leading)
                    }}.padding(.top,8)
                }
            }
        }.padding(28).frame(maxWidth:.infinity,alignment:.leading)
    }}
    func detail(_ title:String,_ value:String)->some View{VStack(alignment:.leading,spacing:5){Text(title).font(.system(size:12,weight:.semibold)).foregroundStyle(P.muted);Text(value).font(.system(size:15)).fixedSize(horizontal:false,vertical:true)}}
}

struct CapturePanel:View{
    @ObservedObject var m:WorkbenchStore
    var showArchive:Bool=false
    @Environment(\.dismiss) private var dismiss
    var body:some View{
        VStack(spacing:0){
            HStack{Text("Capture").font(.system(size:24,weight:.semibold));Spacer();ButtonP(title:"Close"){dismiss()}.keyboardShortcut(.cancelAction)}.padding(20)
            Divider().overlay(P.stroke)
            CaptureDetail(m:m,showArchive:showArchive)
        }.frame(width:640).frame(minHeight:420,idealHeight:650,maxHeight:680).background(P.side).foregroundStyle(P.text).environment(\.colorScheme,.dark)
    }
}
struct CaptureDetail:View{
    @ObservedObject var m:WorkbenchStore
    @Environment(\.proofRender) var proof
    @State var text=""
    @State var project=""
    @State var requestIssue=false
    @State var sourceCapture:Capture?
    @State var sourceAgreement:IntakeRecord?
    @StateObject var attachments=NativeAttachmentDraft()
    @State var sourceId=UUID().uuidString
    @State private var archiveOpen=false
    @State private var operation:NoteOperation?
    init(m:WorkbenchStore,showArchive:Bool=false){self.m=m;_archiveOpen=State(initialValue:showArchive)}
    var entries:[Capture]{m.state.captures.filter{$0.effectiveStatus==(archiveOpen ? "archived":"active")}.sorted{($0.updatedAt ?? $0.createdAt)>($1.updatedAt ?? $1.createdAt)}}
    func referenced(_ note:Capture)->Bool{!(note.artifactIds ?? []).isEmpty || (m.state.intakes ?? []).contains{$0.source.channel=="capture" && $0.source.sourceId==note.id}}
    func begin(_ note:Capture,mode:String){
        guard let token=m.guardFor("capture."+mode,["id":note.id]) else{m.message="Refresh this note before making changes.";return}
        operation=NoteOperation(note:note,mode:mode,guardToken:token)
    }
    func change(_ note:Capture,mode:String){
        guard let token=m.guardFor("capture."+mode,["id":note.id]) else{m.message="Refresh this note before making changes.";return}
        Task{_ = await m.write("capture."+mode,["id":note.id,"noteRevision":note.effectiveRevision],precondition:token)}
    }
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:18){
            HStack{Text("New Note").font(.headline);Spacer();NoteIconAction(title:"Request Issue",name:"request-issue",prominent:true,disabled:!m.writable || !m.state.projects.contains{$0.identity != nil}){sourceCapture=nil;sourceAgreement=nil;requestIssue=true}}
            Card{
                VStack(alignment:.leading,spacing:12){
                    if proof{Text("What do you want to remember?").small().frame(maxWidth:.infinity,minHeight:100,alignment:.topLeading).padding(10).background(P.bg,in:RoundedRectangle(cornerRadius:6))}
                    else{TextEditor(text:$text).font(.system(size:15)).scrollContentBackground(.hidden).frame(minHeight:105).padding(7).background(P.bg,in:RoundedRectangle(cornerRadius:6)).accessibilityLabel("Capture note")}
                    NativeAttachmentPicker(m:m,draft:attachments,noteRaster:true)
                    HStack{if proof{Text("Project: Unassigned").small()}else{Picker("Project",selection:$project){Text("Unassigned").tag("");ForEach(m.state.projects){p in Text(p.name).tag(p.id)}}};Spacer()
                        NoteIconAction(title:"Save Note",name:"save",prominent:true,disabled:!m.writable || text.count>4000 || (text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && attachments.files.isEmpty)){
                            Task{let scope=UploadScope(projectId:project.isEmpty ? "unassigned":project,kind:"capture",sourceId:sourceId);guard let files=await m.upload(attachments,scope:scope) else{return};if await m.write("capture.create",["text":text,"projectId":project.isEmpty ? NSNull():project as Any,"sourceId":sourceId,"channel":"workbench","artifactIds":files.map(\.id)]){text="";project="";sourceId=UUID().uuidString;attachments.resetAfterSave();archiveOpen=false}}
                        }
                    }
                }
            }
            let agreements=(m.state.intakes ?? []).filter{$0.agreement?.status=="agreed"}
            if !agreements.isEmpty{Text("Agreements").font(.headline);ForEach(agreements){a in Card{VStack(alignment:.leading,spacing:8){Text(a.input.text).textSelection(.enabled);Text(m.projectName(a.projectId)+" · "+a.source.channel).small();ButtonP(title:"Refine And Draft",disabled:!m.writable){sourceCapture=nil;sourceAgreement=a;requestIssue=true}}}}}
            HStack{Text(archiveOpen ? "Archived Notes":"Notes").font(.system(size:20,weight:.semibold));Spacer();NoteIconAction(title:archiveOpen ? "Notes":"Archive",name:archiveOpen ? "notes":"archive"){archiveOpen.toggle()}}
            if entries.isEmpty{Text(archiveOpen ? "No Archived Notes":"No Notes Yet").small()}
            ForEach(entries){note in Card{VStack(alignment:.leading,spacing:10){
                if !note.text.isEmpty{Text(note.text).font(.system(size:15)).textSelection(.enabled).fixedSize(horizontal:false,vertical:true)}
                Text(m.projectName(note.projectId)+" · "+(note.channel ?? "workbench")+" · "+Stamp.display(note.updatedAt ?? note.createdAt)).small()
                ForEach((m.state.artifactBindings ?? []).filter{(note.artifactIds ?? []).contains($0.id)}){binding in AttachmentThumbnail(m:m,meta:binding,noteRaster:true)}
                if referenced(note){Text("This note retains attachments or issue evidence. Archive it instead of deleting.").caption()}
                HStack(spacing:7){
                    if archiveOpen{NoteIconAction(title:"Restore",name:"restore",disabled:!m.writable){change(note,mode:"restore")}}
                    else{
                        NoteIconAction(title:"Edit",name:"edit",disabled:!m.writable){begin(note,mode:"edit")}
                        NoteIconAction(title:"Archive",name:"archive",disabled:!m.writable){change(note,mode:"archive")}
                        if let pid=note.projectId,m.state.projects.contains(where:{$0.id==pid && $0.identity != nil}){NoteIconAction(title:"Request Issue",name:"request-issue",disabled:!m.writable){sourceCapture=note;sourceAgreement=nil;requestIssue=true}}
                    }
                    NoteIconAction(title:"Delete",name:"delete",disabled:!m.writable || referenced(note)){begin(note,mode:"delete")};Spacer()
                }
            }.frame(maxWidth:.infinity,alignment:.leading)}}
            Text(m.message).caption().accessibilityLabel("Note Action Status: "+m.message)
        }.padding(20)
    }.sheet(isPresented:$requestIssue){IssueRequestSheet(m:m,projectId:sourceAgreement?.projectId ?? sourceCapture?.projectId ?? project,capture:sourceCapture,agreement:sourceAgreement)}
    .sheet(item:$operation){op in NoteActionSheet(m:m,operation:op)}}
}
struct NoteOperation:Identifiable{
    let note:Capture;let mode:String;let guardToken:String
    var id:String{note.id+":"+mode+":"+String(note.effectiveRevision)}
}
struct NoteActionSheet:View{
    @ObservedObject var m:WorkbenchStore
    @Environment(\.dismiss) var dismiss
    let operation:NoteOperation
    @State private var text:String
    @State private var feedback=""
    init(m:WorkbenchStore,operation:NoteOperation){self.m=m;self.operation=operation;_text=State(initialValue:operation.note.text)}
    var note:Capture{operation.note}
    var deleting:Bool{operation.mode=="delete"}
    var stillExact:Bool{m.state.captures.contains{$0.id==note.id && $0.effectiveRevision==note.effectiveRevision && $0.effectiveStatus==note.effectiveStatus} && m.guardFor("capture."+operation.mode,["id":note.id])==operation.guardToken}
    var valid:Bool{stillExact && m.writable && (deleting || (text.count<=4000 && (!text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || !(note.artifactIds ?? []).isEmpty)))}
    var body:some View{SheetShell(title:deleting ? "Delete Note?":"Edit Note",help:deleting ? "Delete only this exact note. This cannot be undone. Referenced evidence must be archived instead.":"Only the note text changes. Its project, source and attachments remain intact."){
        Text(m.projectName(note.projectId)+" · Note Revision "+String(note.effectiveRevision)).caption()
        if deleting{Text(note.text).font(.headline).fixedSize(horizontal:false,vertical:true);Text(note.id).caption().textSelection(.enabled)}
        else{TextEditor(text:$text).font(.system(size:15)).scrollContentBackground(.hidden).frame(minHeight:140).accessibilityLabel("Note Text")}
        if !stillExact{Text("Note changed. Close and reopen its current revision.").small().foregroundStyle(P.amber)}
        if !feedback.isEmpty{Text(feedback).small()}
        HStack{ButtonP(title:"Cancel"){dismiss()}.keyboardShortcut(.cancelAction);Spacer()
            if deleting{Button("Delete Note",role:.destructive){Task{await submit()}}.disabled(!valid)}
            else{ButtonP(title:"Save Changes",prominent:true,disabled:!valid){Task{await submit()}}}
        }
    }}
    func submit()async{
        guard valid else{return}
        var payload:[String:Any]=["id":note.id,"noteRevision":note.effectiveRevision]
        if deleting{payload["confirmDelete"]=true}else{payload["text"]=text}
        if await m.write("capture."+operation.mode,payload,precondition:operation.guardToken){dismiss()}
        else{feedback=m.message}
    }
}
struct SheetShell<Content:View>:View{
    let title:String;let help:String;@ViewBuilder var content:()->Content
    var body:some View{VStack(alignment:.leading,spacing:12){Text(title).font(.system(size:24,weight:.semibold));Text(help).small().fixedSize(horizontal:false,vertical:true);ScrollView{VStack(alignment:.leading,spacing:15){content()}.frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,4)}}.padding(24).frame(width:500).frame(maxHeight:640).background(P.side).foregroundStyle(P.text).environment(\.colorScheme,.dark)}
}
struct WorkbenchSettingsSheet:View{
    @ObservedObject var m:WorkbenchStore
    @Environment(\.dismiss) var dismiss
    @State var connection=false
    @State var configuringCI=false
    @State var workflowOpen=false
    @AppStorage("Workbench.accent") private var selectedAccent="violet"
    @State var projectId=""
    @State var autoImplementation=true
    @State var autoOrder=true
    @State var autoBatch=true
    init(m:WorkbenchStore,initialProjectId:String=""){self.m=m;_projectId=State(initialValue:initialProjectId);let p=m.state.projects.first{$0.id==initialProjectId};_autoImplementation=State(initialValue:p?.queueControl?.autoImplementation ?? true);_autoOrder=State(initialValue:p?.queueControl?.autoOrder ?? true);_autoBatch=State(initialValue:p?.queueControl?.autoBatch ?? true)}
    var project:Project?{m.state.projects.first{$0.id==projectId}}
    var body:some View{
        if connection{ConnectionSheet(m:m)}
        else if workflowOpen{DeliveryWorkflowSheet{workflowOpen=false}}
        else if configuringCI,let p=project{CISettingsSheet(m:m,p:p){configuringCI=false}.id(p.id)}
        else{SheetShell(title:"Settings",help:"Configure the Workbench service and individual project queue controls."){
            Picker("Accent",selection:$selectedAccent){ForEach(["violet","blue","sage","amber"],id:\.self){Text($0.capitalized).tag($0)}}
            ButtonP(title:"Connection",icon:"gearshape"){connection=true}
            ButtonP(title:"Delivery Workflow"){workflowOpen=true}
            if m.state.githubConnectionAvailable == true,let endpoint=try? APIEndpoint(m.baseURL){ButtonP(title:"GitHub",icon:"arrow.up.right.square"){m.openURL(endpoint.url.appendingPathComponent("github-connection.html").absoluteString)}}
            if let u=URL(string:m.baseURL),u.host?.hasSuffix(".chatgpt.site")==true{ButtonP(title:"Agent Access"){m.openURL(m.baseURL.trimmingCharacters(in:CharacterSet(charactersIn:"/"))+"/site-agent-access.html")}}
            Text("Workshop Provider").font(.headline)
            Text(m.state.workshopProvider?.configured == true ? "Ollama Cloud Configured" : "No Live Provider Configured").small()
            if let provider=m.state.workshopProvider,provider.configured{Text("Configured Model: "+(provider.model ?? "Unavailable")).caption()}
            Text("Configure or revoke WORKSHOP_OLLAMA_API_KEY through authorized secure host settings and WORKSHOP_OLLAMA_MODEL as the model. Never paste credentials into chat.").caption()
            Text("Codex unavailable: "+(m.state.workshopProvider?.codex.reason ?? "No verified eligible authorization path is connected.")).caption()
            Picker("Project",selection:$projectId){Text("Select A Project").tag("");ForEach(m.state.projects.filter{$0.identity != nil}){p in Text(p.name).tag(p.id)}}
            if let p=project{Toggle("Auto-Implementation",isOn:$autoImplementation);Toggle("Auto-Order",isOn:$autoOrder);Toggle("Auto-Batch",isOn:$autoBatch)
                ButtonP(title:"Save Queue Settings",disabled:!m.writable){Task{_ = await m.write("queue.settings",["projectId":p.id,"queueRevision":p.queueControl?.revision ?? 0,"autoImplementation":autoImplementation,"autoOrder":autoOrder,"autoBatch":autoBatch])}}
                ButtonP(title:"CI Settings",disabled:!m.writable){configuringCI=true}
            };Text(m.message).caption();ButtonP(title:"Close"){dismiss()}
        }.onChange(of:projectId){_ in autoImplementation=project?.queueControl?.autoImplementation ?? true;autoOrder=project?.queueControl?.autoOrder ?? true;autoBatch=project?.queueControl?.autoBatch ?? true}}
    }
}
struct DeliveryWorkflowSheet:View{
    let back:()->Void
    static let phases:[(String,String,String?)]=[
        ("Ideation","Capture Chat, Voice, Notes or Workshop ideas. Agreement is not execution.",nil),
        ("Refine And Draft","Clarify scope, investigate proportionately and check duplicates.","Issue Draft PM Approval"),
        ("Create And Queue","Recheck duplicates before creation; queue the approved scope.",nil),
        ("Plan And Implement","Constitution, specification, plan, tasks, analysis and failing-first tests. Transfer evidence-backed universal UX lessons, not private feedback.",nil),
        ("Verify And Qualify","Qualify the exact candidate in isolated Staging, CI and Field Guide. Capture universal UX feedback; automatic external publication is disabled until qualified.","PM Testing Approval"),
        ("Production Release","Recheck main and coordinate exact approved release. Changed candidates need fresh PM Testing, not another release gate.",nil),
        ("Verify Release","Verify actual source or deployment, health, data, access and Guide.",nil),
        ("Close Issue","Confirm actual provider closure and retain receipts.",nil),
        ("Cleanup And Continue","Release exact coordination claims; clean only owned verified merged branches and continue.",nil)]
    var body:some View{SheetShell(title:"Delivery Workflow",help:"Nine phases. Exactly two routine approval gates."){
        ScrollView{VStack(alignment:.leading,spacing:15){ForEach(Self.phases.indices,id:\.self){n in VStack(alignment:.leading,spacing:5){Text(String(n+1)+". "+Self.phases[n].0).font(.headline);Text(Self.phases[n].1).small();if let gate=Self.phases[n].2{Text(gate).font(.subheadline.bold())}}.frame(maxWidth:.infinity,alignment:.leading)}}.frame(maxHeight:480)}
        ButtonP(title:"Back"){back()}
    }}
}
struct CISettingsSheet:View {
    @ObservedObject var m:WorkbenchStore
    let p:Project;let back:()->Void
    @State private var policy:CIProjectPolicy
    let initialGuard:String?
    init(m:WorkbenchStore,p:Project,back:@escaping()->Void){self.m=m;self.p=p;self.back=back;_policy=State(initialValue:p.ciPolicy ?? CIProjectPolicy());initialGuard=m.guardFor("ci.configure",["projectId":p.id])}
    var body:some View{SheetShell(title:"CI Settings",help:"Choose required compatibility checks and eligible runner routes; no access, installation, execution or provider override."){
        Text(p.name).font(.headline)
        CIRunnerFields(title:"Standard Linux",route:$policy.standardLinux,optional:false)
        CIRunnerFields(title:"Linux Native",route:$policy.compatibility.linux,optional:true)
        CIRunnerFields(title:"macOS Native",route:$policy.compatibility.macos,optional:true)
        CIRunnerFields(title:"Windows Native",route:$policy.compatibility.windows,optional:true)
        Text(m.message).caption()
        HStack{ButtonP(title:"Back"){back()};Spacer();ButtonP(title:"Save CI Settings",prominent:true,disabled:!m.writable){Task{await save()}}}
    }}
    func save()async{
        let payload:[String:Any]=["projectId":p.id,"policyRevision":policy.revision,"standardLinux":policy.standardLinux.payload,"compatibility":policy.compatibility.payload]
        if await m.write("ci.configure",payload,precondition:initialGuard){back()}
    }
}
struct CIRunnerFields:View {
    let title:String;@Binding var route:CIRunnerRoute;let optional:Bool
    var required:Bool{!optional || route.required==true}
    var status:String{if required && !route.github && !route.local{return "Blocked: No Allowed Runner For This Required Check"};if !required{return "Optional Compatibility Disabled; Repository Requirements Still Apply"};if !route.github{return "Local Only · Authorization Still Required"};if !route.local{return "GitHub Only"};return "Both Allowed · Qualified Fallback Only"}
    var body:some View{Card{VStack(alignment:.leading,spacing:9){
        Text(title).font(.headline)
        if optional{Toggle("Require "+title,isOn:Binding(get:{route.required==true},set:{route.required=$0}))}else{Text("Required code, lint, test and package verification; not native Linux compatibility.").caption()}
        Toggle(title+" Allow GitHub Actions",isOn:$route.github)
        Toggle(title+" Allow Qualified Local",isOn:$route.local)
        Picker(title+" Priority",selection:$route.priority){Text("GitHub First").tag("github");Text("Local First").tag("local")}
        Text(status).caption()
    }}}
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
    var managedSite:APIEndpoint?{guard let ep=try? APIEndpoint(base),ep.isManagedChatGPTSite else{return nil};return ep}
    var canUseCloudflare:Bool{(try? AccessJWT.origin(base)) != nil}
    var installed:Bool{AccessLogin.installed() != nil}
    var body:some View{SheetShell(title:"Connect to Workbench",help:"Choose your service. Native access requires a supported authenticated Workbench API."){
        TextField("Base URL",text:$base).textFieldStyle(.roundedBorder).disabled(signingIn || connecting)
        if let site=managedSite{
            Text("ChatGPT Site — Browser Access Only").font(.system(size:16,weight:.semibold))
            Text(APIError.siteBrowserOnly.localizedDescription).small()
            Text("Opening the existing Site does not connect this native client or copy any records. Cloudflare and manual tokens cannot establish its owner identity.").caption()
            HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Open Existing Site",icon:"arrow.up.right.square",prominent:true,disabled:site.managedSiteBrowserOrigin==nil){if let url=site.managedSiteBrowserOrigin{m.openURL(url.absoluteString)}}}
        }else{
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
        }
    }.onAppear{base=m.baseURL;boundBase=m.baseURL;token=managedSite==nil ? m.token:"";initialized=true}
      .onChange(of:base){old,new in
          guard initialized else{return}
          if managedSite != nil{token="";boundBase=new;return}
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
        do{let ep=try APIEndpoint(base);try ep.requireNativeSupport();connecting=true;validation=""
            Task{@MainActor in await m.configure(base,token);connecting=false
                if m.link == .connected{dismiss()}else{validation="Could not connect. Check the service address and token."}
            }
        }catch{validation=error.localizedDescription}
    }
}
struct ProjectCreate:View{
    @ObservedObject var m:WorkbenchStore
    let project:Project?
    let initialGuard:String?
    @Environment(\.dismiss) var dismiss
    @State var name:String;@State var desc:String;@State var objective:String;@State var source:String
    @State var provider:String;@State var providerId:String;@State var evidence:String
    init(m:WorkbenchStore,project:Project?=nil){
        self.m=m;self.project=project;initialGuard=m.guardFor(project==nil ? "project.create":"project.update",["id":project?.id ?? ""])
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
            if await m.write(project==nil ? "project.create":"project.update",payload,precondition:initialGuard){dismiss()}
        }}}
    }.textFieldStyle(.roundedBorder)}
}
struct OrphanRemoval:View{
    @ObservedObject var m:WorkbenchStore
    let w:Workstream
    @Environment(\.dismiss) var dismiss
    @State private var initialGuard:String?
    var body:some View{SheetShell(title:"Remove Orphaned Workstream",help:"Remove this manually-created duplicate from current workstreams. Original history is retained. No issue or worker is changed."){
        Text(w.title)
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Remove Orphan",prominent:true,disabled:!m.writable){Task{if await m.write("workstream.remove_orphan",["id":w.id,"projectId":w.projectId,"title":w.title,"updatedAt":w.updatedAt,"confirmRemoval":true],precondition:initialGuard){dismiss()}}}}
    }.onAppear{initialGuard=m.guardFor("workstream.remove_orphan",["id":w.id])}}
}
