import SwiftUI
import AppKit

struct WorkshopCreateSheet:View{
    @ObservedObject var m:WorkbenchStore
    let previous:Review?
    @Environment(\.dismiss) var dismiss
    @State var project:String
    @State var title:String
    @State var description:String
    @State private var draftId=UUID().uuidString
    init(m:WorkbenchStore,previous:Review?=nil){self.m=m;self.previous=previous;_project=State(initialValue:previous?.projectId ?? m.state.projects.first?.id ?? "");_title=State(initialValue:previous?.title ?? "");_description=State(initialValue:previous?.description ?? "")}
    var body:some View{SheetShell(title:previous==nil ? "New Workshop":"New Iteration",help:"Private visual review; selection records design direction, not code approval."){
        Picker("Project",selection:$project){ForEach(m.state.projects){Text($0.name).tag($0.id)}}.disabled(previous != nil)
        TextField("Title",text:$title);TextEditor(text:$description).frame(height:100).accessibilityLabel("Description")
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Create Draft",prominent:true,disabled:!m.writable || project.isEmpty || title.isEmpty){Task{
            var p:[String:Any]=["projectId":project,"draftId":draftId,"draftRevision":0,"title":title,"description":description,"options":previous?.options.compactMap{ o in o.artifactId.map{["label":o.label,"description":o.description,"artifactId":$0]}} ?? [],"artifactIds":previous?.artifactIds ?? []]
            if let previous{p["previousReviewId"]=previous.id}
            if await m.write("review.workshop_save",p){m.selectReview("workshop:"+draftId);dismiss()}
        }}}
    }}
}
struct EditableWorkshopOption:Identifiable{
    let id:String
    var label:String
    var description:String
    var artifactId:String
    var payload:[String:String]{["label":label,"description":description,"artifactId":artifactId]}
}
struct WorkshopDetail:View{
    @ObservedObject var m:WorkbenchStore
    let r:Review
    @State var title:String
    @State var description:String
    @State var options:[EditableWorkshopOption]
    @State var supports:[String]
    @State var chosen:String
    @State var notes:String
    @State var grades:[String:String]
    @State var optionNotes:[String:String]
    @State var iteration=false
    @StateObject var images=NativeAttachmentDraft()
    @StateObject var files=NativeAttachmentDraft()
    let gradeChoices=["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D+","D","D-","F"]
    init(m:WorkbenchStore,r:Review){self.m=m;self.r=r;_title=State(initialValue:r.title);_description=State(initialValue:r.description);_options=State(initialValue:r.options.compactMap{o in o.artifactId.map{EditableWorkshopOption(id:o.id,label:o.label,description:o.description,artifactId:$0)}});_supports=State(initialValue:r.artifactIds ?? []);_chosen=State(initialValue:r.decision?.optionId ?? r.ratingDraft?.optionId ?? "");_notes=State(initialValue:r.decision?.notes ?? r.ratingDraft?.notes ?? "");let ratings=r.decision?.ratings ?? r.ratingDraft?.ratings ?? [];_grades=State(initialValue:Dictionary(uniqueKeysWithValues:ratings.map{($0.optionId,$0.grade)}));_optionNotes=State(initialValue:Dictionary(uniqueKeysWithValues:ratings.map{($0.optionId,$0.notes)}))}
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:16){
        LabelCaps(value:m.projectName(r.projectId)+" / Workshop")
        HStack{Text(r.title).font(.system(size:27,weight:.semibold));Spacer();Badge(value:r.status)}
        Text("Iteration "+String(r.iteration ?? 1)).caption();CopyMarkdown(value:visualMarkdown(r))
        HStack{if let id=r.previousReviewId{ButtonP(title:"Previous Iteration"){m.selectReview(id)}.restoreDetailFocus(m,id)};if let id=r.nextReviewId{ButtonP(title:"Next Iteration"){m.selectReview(id)}.restoreDetailFocus(m,id)}else if ["pending","decided"].contains(r.status){ButtonP(title:"New Iteration",disabled: !m.writable){iteration=true}}}
        if r.status=="draft"{draftEditor}
        else{
            NativeMarkdown(raw:r.description)
            LazyVGrid(columns:[GridItem(.adaptive(minimum:240),spacing:12)],spacing:12){ForEach(r.options){o in candidate(o)}}
            PrivateAttachmentList(m:m,ids:r.artifactIds ?? [])
            if r.status=="pending"{TextEditor(text:$notes).frame(height:100).accessibilityLabel("Direction Notes")
                HStack{ButtonP(title:"Save Ratings Draft",disabled: !m.writable){Task{await rate(false)}};Spacer();ButtonP(title:"Record Direction",prominent:true,disabled: !m.writable || chosen.isEmpty){Task{await rate(true)}}}
            }else if let d=r.decision{Text("Selected Direction: "+d.optionId).small();NativeMarkdown(raw:d.notes)}
        }
        Text(m.message).caption()
    }.padding(24)}.sheet(isPresented:$iteration){WorkshopCreateSheet(m:m,previous:r)}}
    var draftEditor:some View{VStack(alignment:.leading,spacing:12){
        TextField("Title",text:$title);TextEditor(text:$description).frame(height:100)
        ForEach($options){$o in Card{VStack(alignment:.leading,spacing:8){
            Text(o.id).caption();TextField("Option Label",text:$o.label);TextField("Option Notes",text:$o.description)
            PrivateAttachmentList(m:m,ids:[o.artifactId]);ButtonP(title:"Remove Option"){options.removeAll{$0.id==o.id}}
        }}}
        NativeAttachmentPicker(m:m,draft:images,imagesOnly:true,title:"Add Visual Options")
        ForEach(supports,id:\.self){id in HStack{PrivateAttachmentList(m:m,ids:[id]);ButtonP(title:"Remove Support"){supports.removeAll{$0==id}}}}
        NativeAttachmentPicker(m:m,draft:files,title:"Add Supporting Files")
        HStack{ButtonP(title:"Save Draft",prominent:true,disabled: !m.writable || title.isEmpty || options.count+images.files.count>5 || supports.count+files.files.count>5){Task{await save()}};Spacer();ButtonP(title:"Publish Saved Draft",disabled: !m.writable || r.options.count<2){Task{_ = await m.write("review.workshop_publish",["id":r.id,"draftRevision":r.draftRevision ?? 0])}}}
    }}
    func candidate(_ o:ReviewOption)->some View{Card{VStack(alignment:.leading,spacing:8){
        Text(o.label).font(.system(size:15,weight:.semibold));Text(o.id).caption().textSelection(.enabled);ButtonP(title:"Copy ID"){NSPasteboard.general.clearContents();NSPasteboard.general.setString(o.id,forType:.string)};NativeMarkdown(raw:o.description)
        if let id=o.artifactId,let meta=m.state.artifactBindings?.first(where:{$0.id==id && $0.verified}){AttachmentThumbnail(m:m,meta:meta,large:true)}
        if r.status=="pending"{
            ButtonP(title:chosen==o.id ? "Selected Direction":"Choose Direction",prominent:chosen==o.id,disabled: !m.writable){chosen=o.id}
            Picker("Grade (Optional)",selection:Binding(get:{grades[o.id] ?? ""},set:{grades[o.id]=$0})){ForEach(gradeChoices,id:\.self){Text($0.isEmpty ? "Unrated":$0).tag($0)}}.disabled(!m.writable)
            TextField("Option Notes",text:Binding(get:{optionNotes[o.id] ?? ""},set:{optionNotes[o.id]=$0})).disabled(!m.writable)
        }else{
            if chosen==o.id{Badge(value:"Selected Direction",tint:P.green)}
            Text("Grade: "+((grades[o.id] ?? "").isEmpty ? "Unrated":grades[o.id]!)).small();NativeMarkdown(raw:optionNotes[o.id] ?? "")
        }
    }.frame(maxWidth:.infinity,alignment:.leading)}}
    func save()async{
        guard let draftId=r.draftId else{return};let scope=UploadScope(projectId:r.projectId,kind:"review",sourceId:draftId)
        guard let newImages=await m.upload(images,scope:scope),let newFiles=await m.upload(files,scope:scope) else{return}
        var p:[String:Any]=["projectId":r.projectId,"draftId":draftId,"draftRevision":r.draftRevision ?? 0,"title":title,"description":description,"options":options.map(\.payload)+newImages.map{["label":$0.name,"description":"","artifactId":$0.id]},"artifactIds":supports+newFiles.map(\.id)]
        if let previous=r.previousReviewId{p["previousReviewId"]=previous}
        _ = await m.write("review.workshop_save",p)
    }
    func rate(_ decide:Bool)async{
        let values=r.options.compactMap{o -> [String:String]? in let g=grades[o.id] ?? "",n=optionNotes[o.id] ?? "";return g.isEmpty && n.isEmpty ? nil:["optionId":o.id,"grade":g,"notes":n]}
        _ = await m.write(decide ? "review.workshop_decide":"review.workshop_rate",["id":r.id,"draftRevision":r.draftRevision ?? 0,"ratingRevision":r.ratingRevision ?? 0,"optionId":chosen,"notes":notes,"ratings":values])
    }
}

struct WorkshopSessionCreate:View{
 @ObservedObject var m:WorkbenchStore
 @Environment(\.dismiss) var dismiss
 @State private var project=""
 @State private var title=""
 @State private var sessionId=UUID().uuidString
 @State private var mode="inbox"
 var body:some View{SheetShell(title:"New Workshop",help:"Choose the project for this persistent conversation. No issue is created."){
    Picker("Project",selection:$project){Text("Choose A Project").tag("");ForEach(m.state.projects.filter{$0.identity != nil}){Text($0.name).tag($0.id)}}
    TextField("Title",text:$title)
    if m.state.workshopProvider?.configured == true{Picker("Workshop Mode",selection:$mode){Text("Inbox").tag("inbox");Text("Live").tag("live")};Text("Live sends necessary conversation text to Ollama Cloud. Private attachment bytes are not sent.").caption()}
    HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Start Workshop",prominent:true,disabled:!m.writable || title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || project.isEmpty){Task{var payload:[String:Any]=["projectId":project,"sessionId":sessionId,"title":title];if m.state.workshopProvider?.configured == true{payload["mode"]=mode};if await m.write("workshop.create",payload){m.selectWorkshop(sessionId);dismiss()}}}}
 }}
}
struct WorkshopChatDetail:View{
 @ObservedObject var m:WorkbenchStore
 let sessionId:String
 @State private var text=""
 @State private var showNativeGuide=false
 @State private var agreed=false
 @State private var revisesIssue=""
 @State private var messageId=UUID().uuidString
 @State private var generationId=UUID().uuidString
 @State private var liveRequest:String?=nil
 @State private var liveText=""
 @State private var liveNotice=""
 @State private var liveStarted=false
 @StateObject private var files=NativeAttachmentDraft()
 var session:WorkshopSession?{m.state.workshopSessions?.first{$0.id==sessionId}}
 var messages:[WorkshopMessage]{(m.state.workshopMessages ?? []).filter{$0.sessionId==sessionId && $0.projectId==session?.projectId}.sorted{$0.sequence<$1.sequence}}
 var body:some View{VStack(alignment:.leading,spacing:12){
   if let w=session{
    Text(w.title).font(.title2.bold())
    Text(m.projectName(w.projectId)+" · "+w.responseStatus).small()
    liveControls(w)
    if let p=m.state.projects.first(where:{$0.id==w.projectId}){
      if p.guideAccess?.state=="external",let url=p.guideAccess?.url{ButtonP(title:"Development Field Guide"){m.openReviewURL(url)};Text((p.guideAccess?.coverage ?? []).map{$0.environment+" · "+$0.release+" ("+$0.status+")"}.joined(separator:" · ")).caption()}
      else if p.guideAccess?.state=="native"{ButtonP(title:"Development Field Guide"){showNativeGuide=true}}
      else{Text(p.guideAccess?.reason ?? "Field Guide availability not verified.").caption()}
    }
    HStack{ButtonP(title:"Generate Issues",disabled:!m.writable || !w.available || w.generation != nil || w.newDecisions==0){Task{if await m.write("workshop.generate",["projectId":w.projectId,"sessionId":w.id,"expectedRevision":w.revision,"generationId":generationId]){generationId=UUID().uuidString}}};if w.generation != nil{Text("Awaiting Agent Draft Generation").caption()}}
    if let question=w.generationHistory.last?.clarification,!question.isEmpty{Text("Clarification Needed: "+question).small()}
    ForEach(w.generated){g in ButtonP(title:"Open Issue Draft · "+(m.state.issues?.first(where:{$0.id==g.issueId})?.title ?? g.issueId)){m.selectReview(g.issueId)}.restoreDetailFocus(m,g.issueId)}
    ScrollView{VStack(alignment:.leading,spacing:12){ForEach(messages){msg in HStack{
       if msg.role=="owner"{Spacer(minLength:30)}
       Card{VStack(alignment:.leading,spacing:8){Text((msg.role=="owner" ? "You":(msg.reporterLabel ?? "Agent"))+" · "+Stamp.display(msg.createdAt)).caption();NativeMarkdown(raw:msg.text);if msg.agreed==true{Text("Agreed Decision").caption()};PrivateAttachmentList(m:m,ids:msg.artifactIds);if let id=msg.reviewId{ButtonP(title:"Compare Visual Options"){m.selectWorkshop(id)}.restoreDetailFocus(m,id)}}}
       if msg.role != "owner"{Spacer(minLength:30)}
    }};if !liveText.isEmpty{Card{VStack(alignment:.leading){Text("Ollama · Streaming").caption();Text(liveText).small()}}}}}.accessibilityLabel("Workshop Conversation")
    if w.available{
      TextEditor(text:$text).frame(minHeight:80,maxHeight:130).accessibilityLabel("Message")
      Toggle("This Message Records An Agreed Decision",isOn:$agreed)
      if !w.generated.isEmpty{Picker("Related Prior Draft (Optional)",selection:$revisesIssue){Text("New Decision").tag("");ForEach(Array(Set(w.generated.map(\.issueId))).sorted(),id:\.self){i in Text(m.state.issues?.first(where:{$0.id==i})?.title ?? i).tag(i)}}}
      NativeAttachmentPicker(m:m,draft:files,title:"Private Attachments (Optional)")
      HStack{Spacer();Button{Task{await send(w)}}label:{HStack{if let image=WorkbenchBrandMark.asset("workshop-send"){Image(nsImage:image).resizable().frame(width:18,height:18)};Text("Send")}}.buttonStyle(.borderedProminent).accessibilityLabel("Send Message").disabled(!m.writable || text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || (w.mode == "live" && (liveRequest != nil || w.liveResponse?.status == "streaming" || m.state.workshopProvider?.liveAvailable != true)))}
    }else{Text("Project source changed; the transcript is read-only.").caption()}
    Text(m.message).caption()
   }else{Text("Workshop unavailable")}
 }.padding(18).sheet(isPresented:$showNativeGuide){if let w=session,let p=m.state.projects.first(where:{$0.id==w.projectId}){FieldGuideSheet(m:m,p:p)}}}
 @ViewBuilder func liveControls(_ w:WorkshopSession)->some View{
    if w.mode == "live"{
      Text(m.state.workshopProvider?.liveAvailable == true ? "Live · "+(m.state.workshopProvider?.model ?? "Ollama Cloud") : "Live Provider Disconnected · Configure The Workshop Provider In Settings").caption()
      if liveRequest != nil || w.liveResponse?.status == "streaming"{Text("Waiting For Live Reply…").caption()}
      if liveStarted || w.liveResponse?.status == "streaming"{ButtonP(title:"Stop Live Reply"){Task{await stopLive(w)}}}
      if liveRequest == nil && w.liveResponse?.status != "streaming" && m.state.workshopProvider?.liveAvailable == true,let last=messages.last(where:{$0.role=="owner" && $0.sequence>(w.repliedThrough ?? 0)}){ButtonP(title:"Retry Live Reply"){Task{await startLive(w,messageId:String(last.id.dropFirst(w.id.count+1)))}}}
      if !liveNotice.isEmpty{Text(liveNotice).caption()}else if let reason=w.liveResponse?.reason{Text(reason).caption()}
    }
 }
 func send(_ w:WorkshopSession)async{
    guard let attached=await m.upload(files,scope:UploadScope(projectId:w.projectId,kind:"workshop_message",sourceId:w.id+":"+messageId)),let latest=session else{return}
    var payload:[String:Any]=["projectId":latest.projectId,"sessionId":latest.id,"expectedRevision":latest.revision,"messageId":messageId,"text":text,"agreed":agreed,"artifactIds":attached.map(\.id)]
    if !revisesIssue.isEmpty{payload["revisesIssueId"]=revisesIssue}
    if await m.write("workshop.message",payload){let sent=messageId;text="";agreed=false;revisesIssue="";messageId=UUID().uuidString;files.resetAfterSave();if latest.mode=="live",let fresh=session{await startLive(fresh,messageId:sent)}}
 }
 @MainActor func startLive(_ w:WorkshopSession,messageId:String)async{
    guard liveRequest==nil,w.liveResponse?.status != "streaming",m.state.workshopProvider?.liveAvailable == true else{return}
    let request=UUID().uuidString;liveRequest=request;liveText="";liveNotice="";liveStarted=false
    do{try await m.client().workshopLive(["projectId":w.projectId,"sessionId":w.id,"expectedRevision":w.revision,"requestId":request,"messageId":messageId]){event in
       if event.type=="started"{liveStarted=true};if event.type=="delta"{liveText+=event.text ?? ""};if event.type=="error"{liveNotice=event.message ?? "Live reply unavailable."}
    }}catch{liveNotice=error.localizedDescription}
    liveRequest=nil;liveStarted=false;liveText="";await m.refresh()
 }
 @MainActor func stopLive(_ w:WorkshopSession)async{
    guard let request=liveRequest ?? w.liveResponse?.requestId else{return}
    do{try await m.client().workshopCancel(["projectId":w.projectId,"sessionId":w.id,"requestId":request]);liveNotice="Live reply interrupted. No partial assistant message retained.";await m.refresh()}catch{liveNotice=error.localizedDescription}
 }
}


/// A single row per conversation or standalone current visual workshop.
struct WorkshopListRow:Identifiable{
    let id:String
    let projectId:String
    let title:String
    let status:String
    let updatedAt:String
    let reviewIds:[String]
    let isConversation:Bool
}
func workshopListRows(_ state:WorkbenchState)->[WorkshopListRow]{
    let sessions=state.workshopSessions ?? []
    let visuals=state.reviews.filter{$0.mode=="workshop" && ["draft","pending"].contains($0.status)}
    let messages=state.workshopMessages ?? []
    func time(_ stamp:String)->Date{Stamp.parse(stamp) ?? .distantPast}
    func visualStatus(_ r:Review)->String{r.status=="pending" ? "Awaiting Visual Direction":"Saved Draft"}
    var linked=Set<String>()
    var result:[WorkshopListRow]=[]
    for session in sessions{
        let candidates=messages.filter{$0.sessionId==session.id && $0.projectId==session.projectId}
        let ids=Set(candidates.compactMap(\.reviewId))
        let refs=visuals.filter{$0.projectId==session.projectId && ids.contains($0.id)}
        for r in refs{linked.insert(r.id)}
        var statuses=[session.responseStatus]
        for r in refs{let status=visualStatus(r);if !statuses.contains(status){statuses.append(status)}}
        let times=[session.updatedAt]+refs.compactMap{$0.updatedAt ?? $0.createdAt}
        let latest=times.max{time($0)<time($1)} ?? session.updatedAt
        result.append(WorkshopListRow(id:session.id,projectId:session.projectId,title:session.title,status:statuses.joined(separator:" · "),updatedAt:latest,reviewIds:refs.map(\.id),isConversation:true))
    }
    for r in visuals where !linked.contains(r.id){
        result.append(WorkshopListRow(id:r.id,projectId:r.projectId,title:r.title,status:visualStatus(r),updatedAt:r.updatedAt ?? r.createdAt ?? "",reviewIds:[],isConversation:false))
    }
    return result.sorted{a,b in
        let lhs=time(a.updatedAt),rhs=time(b.updatedAt)
        return lhs==rhs ? a.id<b.id:lhs>rhs
    }
}
