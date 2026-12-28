import SwiftUI
import UniformTypeIdentifiers

struct IssueOperation:Identifiable {let id:String;let issue:ManagedIssue;let mode:String}
func issueStatus(_ s:String)->String{switch s{case "draft":return "Issue Draft Approval";case "changes_requested":return "Changes Requested";case "approved":return "Approved · Awaiting Adapter";case "verification_pending":return "Verification Pending";case "open":return "Open";case "closed":return "Closed";default:return "Superseded"}}
struct DraftText:View{
    let bodyText:String
    var body:some View{VStack(alignment:.leading,spacing:5){
        ForEach(Array(bodyText.components(separatedBy:"\n").enumerated()),id:\.offset){_,line in
            if line.hasPrefix("## "){Text(String(line.dropFirst(3))).font(.system(size:14,weight:.semibold)).padding(.top,5)}
            else if line.hasPrefix("- "){HStack(alignment:.top,spacing:7){Text("•");Text(String(line.dropFirst(2))).fixedSize(horizontal:false,vertical:true)}.font(.system(size:13))}
            else if !line.isEmpty{Text(verbatim:line).font(.system(size:13)).fixedSize(horizontal:false,vertical:true)}
        }
    }.frame(maxWidth:.infinity,alignment:.leading)}
}
struct IssueLibraryDetail:View{
    @ObservedObject var m:WorkbenchStore
    let p:Project
    @State var request=false
    @State var settings=false
    @State var operation:IssueOperation?
    var all:[ManagedIssue]{(m.state.issues ?? []).filter{$0.projectId==p.id}}
    var drafts:[ManagedIssue]{all.filter{["draft","changes_requested"].contains($0.status)}}
    var rows:[ManagedIssue]{all.filter{$0.queued && $0.status=="open"}.sorted{($0.position ?? 0)<($1.position ?? 0)}}
    var selected:ManagedIssue?{all.first{$0.id==p.queueControl?.activeIssueId}}
    var rest:[ManagedIssue]{all.filter{!$0.queued && $0.id != p.queueControl?.activeIssueId && !["draft","changes_requested"].contains($0.status)}}
    var canStart:Bool{p.queueControl?.activeIssueId==nil && p.status != "shelved" && p.shelfRequested != true && (p.worker==nil || ["succeeded","failed","cancelled"].contains(p.worker!.phase))}
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:16){
            HStack{VStack(alignment:.leading,spacing:4){Text("Issue Library").font(.system(size:27,weight:.semibold));Text(p.name).small()};Spacer();ButtonP(title:"Request Issue",icon:"plus",prominent:true,disabled:!m.writable){request=true}}
            HStack{Badge(value:"Auto-Implementation: "+((p.queueControl?.autoImplementation ?? false) ? "On":"Off"));Badge(value:"Auto-Order: "+((p.queueControl?.autoOrder ?? false) ? "On":"Off"));Spacer();ButtonP(title:"Queue Settings",disabled:!m.writable){settings=true}}
            if !drafts.isEmpty{Text("Issue Draft Approval").font(.system(size:19,weight:.semibold));ForEach(drafts){i in card(i)}}
            if let i=selected{Text("Selected Root").font(.system(size:19,weight:.semibold));card(i)}
            if let r=p.queueControl?.recommendation,r.queueRevision==p.queueControl?.revision{Card{VStack(alignment:.leading,spacing:6){Text("Order Recommendation").font(.system(size:15,weight:.semibold));Text(r.reason).small();ForEach(r.issueIds,id:\.self){id in Text(all.first{$0.id==id}?.title ?? id).caption()};ButtonP(title:"Apply Recommendation",disabled:!m.writable){Task{_ = await m.write("queue.order",["projectId":p.id,"queueRevision":r.queueRevision,"issueIds":r.issueIds])}}}}}
            Text("Managed Queue").font(.system(size:19,weight:.semibold))
            if rows.isEmpty{Text("No verified queued issues. Approved provider issues enter after verified materialization.").small()}
            ForEach(Array(rows.enumerated()),id:\.element.id){n,i in
                card(i,index:n).draggable(i.id).dropDestination(for:String.self){items,_ in
                    guard m.writable,let first=items.first,let from=rows.firstIndex(where:{$0.id==first}),from != n else{return false}
                    move(from,n);return true
                }
            }
            if !rest.isEmpty{Text("Issue Records").font(.system(size:19,weight:.semibold));ForEach(rest){i in card(i)}}
        }.padding(24)
    }.sheet(isPresented:$request){IssueRequestSheet(m:m,projectId:p.id)}
     .sheet(isPresented:$settings){QueueSettingsSheet(m:m,p:p)}
     .sheet(item:$operation){op in ManagedIssueSheet(m:m,p:p,op:op)}}
    func move(_ from:Int,_ to:Int){guard m.writable,from != to,to>=0,to<rows.count else{return};var ids=rows.map(\.id);let id=ids.remove(at:from);ids.insert(id,at:to);Task{_ = await m.write("queue.order",["projectId":p.id,"queueRevision":p.queueControl?.revision ?? 0,"issueIds":ids])}}
    func op(_ i:ManagedIssue,_ mode:String){operation=IssueOperation(id:i.id+"-"+mode,issue:i,mode:mode)}
    func card(_ i:ManagedIssue,index:Int?=nil)->some View{Card{VStack(alignment:.leading,spacing:10){
        HStack(alignment:.top){Text((index.map{String($0+1)+". "} ?? "")+i.title).font(.system(size:15,weight:.semibold)).fixedSize(horizontal:false,vertical:true);Spacer();Badge(value:p.queueControl?.activeIssueId==i.id ? "Selected Root":issueStatus(i.status),tint:i.status=="closed" ? P.green:P.accentText)}
        Text("Draft Revision "+String(i.draftRevision)).caption()
        if let r=m.state.intakes?.first(where:{$0.id==i.requestId}){Text(r.source.channel.capitalized+" · "+r.source.sourceId).caption()}
        if let f=i.feedback{Text(f).small().foregroundStyle(P.amber)}
        PrivateAttachmentList(m:m,ids:(i.feedbackArtifacts ?? [])+(i.draftArtifacts ?? []))
        if ["draft","changes_requested"].contains(i.status){DraftText(bodyText:i.body)
            HStack{if i.status=="draft"{ButtonP(title:"Approve Draft",prominent:true,disabled:!m.writable){op(i,"approve")}};ButtonP(title:"Request Changes",disabled:!m.writable){op(i,"feedback")};ButtonP(title:"Revise Draft",disabled:!m.writable){op(i,"revise")};ButtonP(title:"Split Draft",disabled:!m.writable){op(i,"split")}}
        }
        if i.status=="approved"{Text("Draft approved; await scoped adapter creation reservation.").small()}
        if i.status=="verification_pending"{Text("One reserved attempt. Verify provider receipt; never retry creation blindly.").small()}
        if i.queuePending==true{Text("Queue Full · awaiting available queue slot").small()}
        if let x=i.external{HStack{
            if let u=x.url{ButtonP(title:x.number.map{"GitHub Issue #"+String($0)} ?? "Provider Issue"){m.openURL(u)}}
            if let u=x.prUrl{ButtonP(title:"Pull Request"){m.openURL(u)}}
            if let u=x.checksUrl{ButtonP(title:"Checks"){m.openURL(u)}}
        }}
        if let n=index{HStack{
            ButtonP(title:"Start",prominent:true,disabled:!m.writable || !canStart){op(i,"queue.start")}
            ButtonP(title:"Unqueue",disabled:!m.writable){op(i,"queue.remove")}
            ButtonP(title:"Move Up",disabled:!m.writable || n==0){move(n,n-1)}
            ButtonP(title:"Move Down",disabled:!m.writable || n==rows.count-1){move(n,n+1)}
        }}else if i.status=="open" && p.queueControl?.activeIssueId != i.id{ButtonP(title:"Queue Issue",disabled:!m.writable){op(i,"queue.add")}}
        else if i.status=="open" && ["local","site"].contains(i.external?.provider ?? "") && p.worker?.taskId==i.id && p.worker?.phase=="succeeded"{ButtonP(title:"Verify Local Closure",disabled:!m.writable){op(i,"issue.local_close")}}
        DisclosureGroup("Source And Exact Draft"){VStack(alignment:.leading,spacing:8){
            Text("Issue Identity: "+i.id).caption().textSelection(.enabled)
            if let r=m.state.intakes?.first(where:{$0.id==i.requestId}){Text(verbatim:r.input.text).small().fixedSize(horizontal:false,vertical:true);if !r.input.artifactIds.isEmpty{PrivateAttachmentList(m:m,ids:r.input.artifactIds)}}
            DraftText(bodyText:i.body)
            if let a=i.approval{Text("Approved "+Stamp.display(a.approvedAt)).caption()}
            if let u=i.external?.receipt.evidenceUrl{ButtonP(title:"Verified Receipt"){m.openURL(u)}}
        }}
    }.frame(maxWidth:.infinity,alignment:.leading)}}
}
struct IssueRequestSheet:View{
    @ObservedObject var m:WorkbenchStore
    let capture:Capture?
    @Environment(\.dismiss) var dismiss
    @State var projectId:String
    @State var raw:String
    @State var sourceId:String
    @StateObject var attachments=NativeAttachmentDraft()
    init(m:WorkbenchStore,projectId:String,capture:Capture?=nil){self.m=m;self.capture=capture;_projectId=State(initialValue:projectId);_raw=State(initialValue:capture?.text ?? "");_sourceId=State(initialValue:capture?.id ?? UUID().uuidString)}
    var body:some View{SheetShell(title:"Request Issue",help:"Immediately prepare a reviewable draft. No provider creation until exact Issue Draft Approval; attachments stay private."){
        Picker("Project",selection:$projectId){Text("Select A Project").tag("");ForEach(m.state.projects.filter{$0.identity != nil}){p in Text(p.name).tag(p.id)}}.disabled(capture != nil)
        LabelCaps(value:"Request");TextEditor(text:$raw).frame(height:150).disabled(capture != nil).accessibilityLabel("Issue Request")
        ScrollView{NativeAttachmentPicker(m:m,draft:attachments)}.frame(maxHeight:200)
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:"Prepare Draft",prominent:true,disabled:!m.writable || projectId.isEmpty || raw.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty){Task{let channel=capture==nil ? "workbench":"capture";guard let files=await m.upload(attachments,scope:UploadScope(projectId:projectId,kind:"request",sourceId:channel+":"+sourceId)) else{return};if await m.write("intake.request",["projectId":projectId,"channel":channel,"sourceId":sourceId,"text":raw,"artifactIds":files.map(\.id)]){m.selectIssues(projectId);dismiss()}}}}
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
    @Environment(\.dismiss) var dismiss
    @State var title:String
    @State var content:String
    @StateObject var attachments=NativeAttachmentDraft()
    var i:ManagedIssue{op.issue}
    init(m:WorkbenchStore,p:Project,op:IssueOperation){self.m=m;self.p=p;self.op=op;_title=State(initialValue:op.issue.title);_content=State(initialValue:op.mode=="revise" ? op.issue.body:"")}
    var label:String{switch op.mode{case "approve":return "Approve Draft";case "feedback":return "Request Changes";case "revise":return "Save Revision";case "split":return "Prepare Drafts";case "queue.add":return "Queue Issue";case "queue.remove":return "Unqueue";case "queue.start":return "Start";default:return "Verify Local Closure"}}
    var body:some View{SheetShell(title:op.mode=="approve" ? "Confirm?":label,help:p.name+" · "+i.title){
        if op.mode=="approve"{ScrollView{DraftText(bodyText:i.body)}.frame(maxHeight:250);Text("Approve this exact revision and scope. Configured adapter may create the provider issue once.").small()}
        else if op.mode=="revise"{TextField("Title",text:$title);TextEditor(text:$content).frame(height:160)}
        else if ["feedback","split"].contains(op.mode){Text(op.mode=="split" ? "One distinct scope per line (2–8)":"Describe what should change.").small();TextEditor(text:$content).frame(height:120)}
        else{Text(op.mode=="queue.start" ? "Select this root; actual worker start remains separately verified.":"Retain issue history and apply the scoped queue action.").small()}
        if ["feedback","revise"].contains(op.mode){ScrollView{NativeAttachmentPicker(m:m,draft:attachments)}.frame(maxHeight:200)}
        if op.mode=="approve"{PrivateAttachmentList(m:m,ids:(m.state.intakes?.first(where:{$0.id==i.requestId})?.input.artifactIds ?? [])+(i.feedbackArtifacts ?? [])+(i.draftArtifacts ?? []))}
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:label,prominent:true,disabled:!m.writable){Task{if await save(){dismiss()}}}}
    }}
    func save()async->Bool{
        var data:[String:Any]=["projectId":p.id,"issueId":i.id]
        var type:String
        if ["approve","feedback","split","revise"].contains(op.mode){data["draftRevision"]=i.draftRevision
            switch op.mode{case "approve":type="issue.approve";data["title"]=i.title;data["body"]=i.body
            case "revise":type="issue.revise";data["title"]=title;data["body"]=content
            case "feedback":type="issue.feedback";data["feedback"]=content
            default:type="intake.split";data["scopes"]=content.components(separatedBy:"\n").map{$0.trimmingCharacters(in:.whitespacesAndNewlines)}.filter{!$0.isEmpty}.map{["title":String($0.prefix(160)),"body":$0]}}
        }else{type=op.mode;data["queueRevision"]=p.queueControl?.revision ?? 0}
        if ["feedback","revise"].contains(op.mode){guard let files=await m.upload(attachments,scope:UploadScope(projectId:p.id,kind:op.mode=="feedback" ? "issue_feedback":"issue_draft",sourceId:i.id+":"+String(i.draftRevision))) else{return false};data["artifactIds"]=files.map(\.id)}
        return await m.write(type,data)
    }
}
