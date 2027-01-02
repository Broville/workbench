import SwiftUI
import AppKit

struct VisualPreferenceCreateSheet:View{
    @ObservedObject var m:WorkbenchStore
    let previous:Review?
    @Environment(\.dismiss) var dismiss
    @State var project:String
    @State var title:String
    @State var description:String
    @State private var draftId=UUID().uuidString
    init(m:WorkbenchStore,previous:Review?=nil){self.m=m;self.previous=previous;_project=State(initialValue:previous?.projectId ?? m.state.projects.first?.id ?? "");_title=State(initialValue:previous?.title ?? "");_description=State(initialValue:previous?.description ?? "")}
    var body:some View{SheetShell(title:previous==nil ? "New Visual Preference":"New Visual Iteration",help:"Private visual review; selection records design direction, not code approval."){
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
struct EditableVisualPreferenceOption:Identifiable{
    let id:String
    var label:String
    var description:String
    var artifactId:String
    var payload:[String:String]{["label":label,"description":description,"artifactId":artifactId]}
}
struct VisualPreferenceDetail:View{
    @ObservedObject var m:WorkbenchStore
    let r:Review
    @State var title:String
    @State var description:String
    @State var options:[EditableVisualPreferenceOption]
    @State var supports:[String]
    @State var chosen:String
    @State var notes:String
    @State var grades:[String:String]
    @State var optionNotes:[String:String]
    @State var iteration=false
    @StateObject var images=NativeAttachmentDraft()
    @StateObject var files=NativeAttachmentDraft()
    let gradeChoices=["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D+","D","D-","F"]
    init(m:WorkbenchStore,r:Review){self.m=m;self.r=r;_title=State(initialValue:r.title);_description=State(initialValue:r.description);_options=State(initialValue:r.options.compactMap{o in o.artifactId.map{EditableVisualPreferenceOption(id:o.id,label:o.label,description:o.description,artifactId:$0)}});_supports=State(initialValue:r.artifactIds ?? []);_chosen=State(initialValue:r.decision?.optionId ?? r.ratingDraft?.optionId ?? "");_notes=State(initialValue:r.decision?.notes ?? r.ratingDraft?.notes ?? "");let ratings=r.decision?.ratings ?? r.ratingDraft?.ratings ?? [];_grades=State(initialValue:Dictionary(uniqueKeysWithValues:ratings.map{($0.optionId,$0.grade)}));_optionNotes=State(initialValue:Dictionary(uniqueKeysWithValues:ratings.map{($0.optionId,$0.notes)}))}
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:16){
        LabelCaps(value:m.projectName(r.projectId)+" / Visual Preference")
        HStack{Text(r.title).font(.system(size:27,weight:.semibold));Spacer();Badge(value:r.status)}
        Text("Iteration "+String(r.iteration ?? 1)).caption();CopyMarkdown(value:visualMarkdown(r))
        HStack{if let id=r.previousReviewId{ButtonP(title:"Previous Iteration"){m.selectReview(id)}.restoreDetailFocus(m,id)};if let id=r.nextReviewId{ButtonP(title:"Next Iteration"){m.selectReview(id)}.restoreDetailFocus(m,id)}else if ["pending","decided"].contains(r.status){ButtonP(title:"New Visual Iteration",disabled: !m.writable){iteration=true}}}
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
    }.padding(24)}.sheet(isPresented:$iteration){VisualPreferenceCreateSheet(m:m,previous:r)}}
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

// Compatibility reader only. Older servers may return retained transcript
// records; on a current server that omits them the route explicitly explains
// their retired destination. Never create, send, generate or retry a reply.
struct HistoricalConversationDetail:View{
    @ObservedObject var m:WorkbenchStore
    let id:String
    var session:WorkshopSession?{m.state.workshopSessions?.first{$0.id==id}}
    var messages:[WorkshopMessage]{(m.state.workshopMessages ?? []).filter{$0.sessionId==id && $0.projectId==session?.projectId}.sorted{$0.sequence<$1.sequence}}
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:12){
        Text("Historical Conversation").font(.title2.bold())
        Text("Read Only · Standalone Workshop and owner Capture/Notes workflows have been retired. Existing issue drafts, approvals and Activity are retained.").small()
        if let w=session{
            Text(w.title).font(.headline);Text(m.projectName(w.projectId)).caption()
            ForEach(messages){msg in Card{VStack(alignment:.leading,spacing:8){
                Text((msg.role=="owner" ? "You":(msg.reporterLabel ?? "Agent"))+" · "+Stamp.display(msg.createdAt)).caption()
                NativeMarkdown(raw:msg.text)
                if msg.agreed==true{Text("Agreed Decision").caption()}
                PrivateAttachmentList(m:m,ids:msg.artifactIds)
                if let ref=msg.reviewId{ButtonP(title:"Open Visual Preference"){m.selectReview(ref)}.restoreDetailFocus(m,ref)}
            }}}
            ForEach(w.generated){g in ButtonP(title:"Open Retained Issue Draft"){m.selectReview(g.issueId)}.restoreDetailFocus(m,g.issueId)}
        }else{Text("The retired destination is no longer available in the active workspace. Related records and original source evidence remain in retained Activity.").small()}
        ButtonP(title:"Open Activity"){m.changeSection(.activity)}
    }.padding(24)}}
}
