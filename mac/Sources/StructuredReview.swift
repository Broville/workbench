import SwiftUI
import AppKit

struct PMPointer:Codable,Equatable{let id:String;let revision:Int;let candidate:String;let status:String;let latestGrade:String}
struct PMSource:Codable,Equatable{let provider:String;let repositoryId:String;let externalId:String;let issueNumber:Int?;let issueUrl:String;let prUrl:String;let checksUrl:String}
struct PMCheck:Codable,Equatable{let label:String;let status:String;let required:Bool;let evidenceUrl:String}
struct PMDecision:Codable,Equatable{let outcome:String;let grade:String;let notes:String;let artifactIds:[String];let candidate:String;let revision:Int;let createdAt:String;let mergeAuthorized:Bool;let productionAuthorized:Bool;var closureAuthorized:Bool?=nil;var normalDeliveryAuthorized:Bool?=nil;var promotionRestricted:Bool?=nil}
struct BatchPMIssue:Codable,Identifiable,Equatable{var id:String{issueId};let issueId:String;let issueNumber:Int;let issueUrl:String;let title:String;let acceptance:String;let evidenceUrl:String;var draftRevision:Int?=nil;var ownerSummary:OwnerSummary?=nil}
struct EvidenceApprovedDraft:Codable,Equatable{let draftRevision:Int;let approvedAt:String}
struct EvidenceWorker:Codable,Equatable{let taskId:String;let runId:String;let generation:Int;let workstreamId:String;let terminal:WorkerTerminal}
struct EvidenceManifest:Codable,Equatable{let approvedDraft:EvidenceApprovedDraft;let source:NoCodeSource;let worker:EvidenceWorker;let evidenceUrl:String}
struct PMReleaseSite:Codable,Equatable{let projectId:String;let origin:String;let priorSiteSourceSha:String;let priorCanonicalSha:String;let priorVersionId:String;let aclRevision:Int}
struct PMReleaseTarget:Codable,Equatable{let id:String;let origin:String;let priorRevision:String;let priorReleaseId:String;let policyEvidenceUrl:String}
struct PMReleasePlan:Codable,Equatable{let policy:String;let policyEvidenceUrl:String;let candidateTree:String;let candidateEvidenceUrl:String;let site:PMReleaseSite?;var branch:String?=nil;var target:PMReleaseTarget?=nil}
func readableDeliveryEvidence(_ raw:String)->String{guard let data=raw.data(using:.utf8),let obj=try? JSONSerialization.jsonObject(with:data),let pretty=try? JSONSerialization.data(withJSONObject:obj,options:[.prettyPrinted,.sortedKeys,.withoutEscapingSlashes]),let text=String(data:pretty,encoding:.utf8) else{return raw};return text}
struct PMWaveDocument:Codable,Equatable {let path:String;let evidenceUrl:String}
struct PMWaveConstitution:Codable,Equatable {let sourceUrl:String;let sourceCommit:String;let sourceTree:String;let documents:[PMWaveDocument]}
struct PMWaveRequirement:Codable,Equatable {let memberId:String;let acceptanceId:String;let criterion:String}
struct PMWaveSpecification:Codable,Equatable {let requirements:[PMWaveRequirement]}
struct PMWaveIntegration:Codable,Equatable {let evidenceUrl:String}
struct PMWaveTask:Codable,Equatable,Identifiable {let id:String;let memberId:String;let owner:String;let worktree:String;let status:String;let dependsOn:[String];let integration:PMWaveIntegration?}
struct PMWaveExecution:Codable,Equatable {let constitution:PMWaveConstitution;let specification:PMWaveSpecification;let tasks:[PMWaveTask];let waves:[[String]];let integratedCommit:String;let integratedTree:String}
struct PMMaintenanceCompatibility:Codable,Equatable {let mainCommit:String;let mainTree:String;let candidate:String;let candidateTree:String;let evidenceUrl:String}
struct PMDeliveryPractice:Codable,Equatable {let execution:PMWaveExecution?;var compatibility:PMMaintenanceCompatibility?=nil}
struct PMReview:Codable,Identifiable,Equatable{
    let id:String;let projectId:String;let issueId:String;let revision:Int;let candidate:String;let status:String;let title:String;let description:String;let changes:[String];let whatToTest:[String];let checks:[PMCheck];let limitations:[String];let appUrl:String;let guideUrl:String;let evidenceUrl:String;let artifactIds:[String];let source:PMSource;let mergeAfterPM:Bool;let previousId:String?;let reporterLabel:String;let decision:PMDecision?;var batchIssues:[BatchPMIssue]?=nil;var displayId:String?=nil;var candidateType:String?=nil;var evidenceManifest:EvidenceManifest?=nil;var releasePlan:PMReleasePlan?=nil;var ownerSummary:OwnerSummary?=nil;var deliveryEvidenceText:String?=nil;var deliveryPractice:PMDeliveryPractice?=nil
    var evidenceOnly:Bool{candidateType=="evidence_only"}
    var recordedScope:String{guard let d=decision else{return ""};if status=="superseded"{return "Historical decision. No current merge or closure authority."};if d.outcome != "approved"{return "No current merge or production authority."};if evidenceOnly && d.closureAuthorized==true{return "Verified issue closure scope only. No merge or production authority."};if d.promotionRestricted==true{return "Exact merge approved; Production promotion explicitly held by owner."};if d.productionAuthorized{return "Exact merge and normal Production promotion approved. Independent qualification and platform permissions remain required."};if d.normalDeliveryAuthorized==true{return releasePlan?.policy=="source-only-after-pm" ? "Normal source/distribution delivery approved; no live Production destination.":"Normal source completion approved; no live Production destination asserted."};return d.mergeAuthorized ? "Historical recorded exact merge scope; no new promotion authority inferred.":"No current merge or production authority."}

    var markdown:String{
        let checked=checks.map{"- "+$0.label+" — "+$0.status+($0.required ? " (required)":"")}.joined(separator:"\n")
        return ["# "+title,description,"## Changes",changes.map{"- "+$0}.joined(separator:"\n"),"## What To Test",whatToTest.map{"- "+$0}.joined(separator:"\n"),"## Verified Checks",checked,"## Limitations",limitations.map{"- "+$0}.joined(separator:"\n"),"Candidate: "+candidate,"Issue: "+source.issueUrl,evidenceOnly ? "Mode: Evidence Only (No Repository Changes)" : "PR: "+source.prUrl,evidenceOnly ? "Verified source: "+(evidenceManifest?.source.sourceUrl ?? "")+"\nTerminal evidence: "+evidenceUrl+"\nApproval permits verified issue closure only; no merge or production scope." : "Checks: "+source.checksUrl,"App: "+appUrl,"Guide: "+guideUrl,deliveryEvidenceText.map{"## Delivery Qualification Evidence\n"+readableDeliveryEvidence($0)} ?? ""].joined(separator:"\n")
    }
}
struct QuestionOption:Codable,Identifiable,Equatable{let id:String;let label:String;let description:String}
struct QuestionResponse:Codable,Equatable{let optionId:String;let text:String;let createdAt:String}
struct QuestionScope:Codable,Equatable{let issueId:String;let candidate:String?;let checkpointId:String;let reason:String;let issueUrl:String?;let prUrl:String?;let checksUrl:String?}
struct QuestionResolution:Codable,Equatable{let reason:String;let evidenceUrl:String?}
struct StructuredQuestion:Codable,Identifiable,Equatable{let id:String;let projectId:String;let status:String;let title:String;let prompt:String;let responseType:String;let options:[QuestionOption];let response:QuestionResponse?;var scope:QuestionScope?=nil;var resolution:QuestionResolution?=nil;var displayId:String?=nil}
func structuredLabel(_ status:String)->String{switch status{case "pending":return "Needs Review";case "approved":return "Approved";case "changes_requested":return "Changes Requested";case "superseded":return "Superseded";case "answered":return "Responded";case "obsolete":return "No Longer Required";default:return status.capitalized}}
func visualMarkdown(_ r:Review)->String{
    let options=r.options.map{"## "+$0.label+"\n"+$0.description+($0.visualId.map{"\nVisual ID: "+$0} ?? "")}.joined(separator:"\n\n")
    var output=["# "+r.title,r.description,options].joined(separator:"\n\n")
    if let d=r.decision {output += "\n\n## Recorded Preference\n"+(r.options.first(where:{$0.id==d.optionId})?.label ?? d.optionId)+"\nGrade: "+(d.grade.isEmpty ? "Not Graded":d.grade)+"\n"+d.notes;for rating in d.ratings ?? []{output += "\n- "+rating.optionId+" · "+(rating.grade.isEmpty ? "Not Graded":rating.grade)+" · "+rating.notes}}
    return output
}
struct CopyMarkdown:View{let value:String;@State private var copied=false
    var body:some View{ButtonP(title:copied ? "Copied":"Copy Markdown"){NSPasteboard.general.clearContents();NSPasteboard.general.setString(value,forType:.string);copied=true}}
}
// Render a conservative Markdown subset as native text; raw HTML and embedded content are never interpreted.
struct NativeMarkdown:View{
    let raw:String
    enum Block{case heading(String),paragraph(String),bullet(String),code(String),table([[String]])}
    var blocks:[Block]{
        let lines=raw.components(separatedBy:"\n");var out:[Block]=[],i=0
        func row(_ s:String)->[String]{s.trimmingCharacters(in:.whitespacesAndNewlines).trimmingCharacters(in:CharacterSet(charactersIn:"|")).components(separatedBy:"|").map{$0.trimmingCharacters(in:.whitespaces)}}
        while i<lines.count{let line=lines[i]
            if line.hasPrefix("```"){var code:[String]=[];i+=1;while i<lines.count && !lines[i].hasPrefix("```"){code.append(lines[i]);i+=1};out.append(.code(code.joined(separator:"\n")))}
            else if line.contains("|") && i+1<lines.count && row(lines[i+1]).count>1 && row(lines[i+1]).allSatisfy({$0.range(of:"^:?-{3,}:?$",options:.regularExpression) != nil}){var cells=[row(line)];i+=2;while i<lines.count && lines[i].contains("|"){cells.append(row(lines[i]));i+=1};out.append(.table(cells));continue}
            else if line.range(of:"^#{1,5}\\s+",options:.regularExpression) != nil{out.append(.heading(line.replacingOccurrences(of:"^#{1,5}\\s+",with:"",options:.regularExpression)))}
            else if line.range(of:"^\\s*([-*]|[0-9]+\\.)\\s+",options:.regularExpression) != nil{out.append(.bullet(line))}
            else if !line.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty{out.append(.paragraph(line))}
            i+=1
        };return out
    }
    func inline(_ value:String)->Text{
        let regex=try! NSRegularExpression(pattern:"(\\*\\*[^*]+\\*\\*|`[^`]+`)")
        var result=Text(""),end=value.startIndex
        for m in regex.matches(in:value,range:NSRange(value.startIndex...,in:value)){guard let r=Range(m.range,in:value) else{continue};result=result+Text(verbatim:String(value[end..<r.lowerBound]));let part=String(value[r]);if part.hasPrefix("**"){result=result+Text(verbatim:String(part.dropFirst(2).dropLast(2))).bold()}else{result=result+Text(verbatim:String(part.dropFirst().dropLast())).font(.system(.body,design:.monospaced))};end=r.upperBound}
        return result+Text(verbatim:String(value[end...]))
    }
    var body:some View{VStack(alignment:.leading,spacing:7){
        ForEach(Array(blocks.enumerated()),id:\.offset){_,block in
            switch block{
            case .heading(let s):inline(s).font(.system(size:15,weight:.semibold)).padding(.top,5)
            case .paragraph(let s):inline(s).font(.system(size:13)).fixedSize(horizontal:false,vertical:true)
            case .bullet(let s):inline(s.hasPrefix("- ") || s.hasPrefix("* ") ? "• "+String(s.dropFirst(2)):s).font(.system(size:13)).fixedSize(horizontal:false,vertical:true)
            case .code(let s):Text(verbatim:s).font(.system(size:12,design:.monospaced)).textSelection(.enabled).padding(9).frame(maxWidth:.infinity,alignment:.leading).background(P.card,in:RoundedRectangle(cornerRadius:6))
            case .table(let rows):ScrollView(.horizontal){VStack(alignment:.leading,spacing:1){ForEach(Array(rows.enumerated()),id:\.offset){n,row in HStack(spacing:1){ForEach(Array(row.enumerated()),id:\.offset){_,cell in inline(cell).font(.system(size:12,weight:n==0 ? .semibold:.regular)).frame(minWidth:110,alignment:.leading).padding(8).background(P.card)}}}}}
            }
        }
    }.frame(maxWidth:.infinity,alignment:.leading)}
}
func nativePMEvidenceURL(_ raw:String)->URL?{
    guard let parts=URLComponents(string:raw),let scheme=parts.scheme?.lowercased(),let host=parts.host?.lowercased(),parts.user==nil,parts.password==nil,
          scheme=="https" || (scheme=="http" && ["127.0.0.1","localhost","::1","[::1]"].contains(host)) else{return nil}
    return parts.url
}
func nativePMExternalURL(_ raw:String,destination:Bool=false)->Bool{
    guard let url=nativePMEvidenceURL(raw) else{return false}
    if destination{return true}
    return url.scheme?.lowercased()=="https" && url.host?.lowercased()=="github.com" && (url.port==nil || url.port==443) &&
        url.path.range(of:"^/[^/]+/[^/]+/(issues|pull)/[1-9][0-9]*/?$",options:.regularExpression) != nil
}
struct PMEvidenceLink:View{
    @ObservedObject var m:WorkbenchStore
    let title:String
    let value:String
    var destination=false
    @State private var detail=false
    var binding:PrivateArtifactBinding?{
        guard let url=nativePMEvidenceURL(value),let base=try? APIEndpoint(m.baseURL),base.sameOrigin(url),url.fragment==nil,
              url.query==nil || url.query=="download=1" else{return nil}
        return m.state.artifactBindings?.first(where:{b in
            b.verified && base.endpoint("attachments").appendingPathComponent("files").appendingPathComponent(b.id).path==url.path
        })
    }
    var body:some View{
        if nativePMEvidenceURL(value) != nil{
            ButtonP(title:title){
                if nativePMExternalURL(value,destination:destination){m.openReviewURL(value)}else{detail=true}
            }.sheet(isPresented:$detail){
                if let binding{AttachmentPreviewSheet(m:m,meta:binding)}
                else{PMEvidenceReferenceSheet(title:title,value:value)}
            }
        }
    }
}
struct PMEvidenceReferenceSheet:View{
    let title:String
    let value:String
    @Environment(\.dismiss) var dismiss
    @State private var copied=false
    var body:some View{VStack(alignment:.leading,spacing:12){
        HStack{Text(title).font(.headline);Spacer();ButtonP(title:"Close"){dismiss()}}
        Text("Retained Source Reference · No sealed in-app copy is available for this URL. The referenced content is not opened or fetched.").small()
        ScrollView{Text(verbatim:value).font(.system(.body,design:.monospaced)).textSelection(.enabled).frame(maxWidth:.infinity,alignment:.leading)}.frame(maxHeight:200)
        ButtonP(title:copied ? "Copied Source URL":"Copy Source URL"){NSPasteboard.general.clearContents();copied=NSPasteboard.general.setString(value,forType:.string)}
    }.padding(24).frame(width:560).background(P.side)}
}
struct PMReleasePlanCard:View{
    @ObservedObject var m:WorkbenchStore
    let plan:PMReleasePlan
    var body:some View{Card{VStack(alignment:.leading,spacing:5){
        Text("Exact Release Plan").font(.system(size:17,weight:.semibold))
        Text(plan.policy=="source-only-after-pm" ? "Source/distribution only; no live Production deployment.":"Normal release after PM. Platform authorization and live verification remain required.").small()
        Text("Candidate Tree: "+plan.candidateTree).caption()
        if let site=plan.site{Text("Target: "+site.origin).small()
        Text("Previous Private Site Source (Checkout Prerequisite): "+site.priorSiteSourceSha).caption()
        Text("Previous Canonical Release (Rollback): "+site.priorCanonicalSha).caption()
        Text("Rollback Version: "+site.priorVersionId+" · ACL Revision "+String(site.aclRevision)).caption()} else {if let branch=plan.branch{Text("Release Branch: "+branch).small()};if let target=plan.target{Text("Target: "+target.origin+" · Rollback: "+target.priorReleaseId).small()}}
        PMEvidenceLink(m:m,title:"Policy Evidence",value:plan.policyEvidenceUrl)
        PMEvidenceLink(m:m,title:"Exact Tree Evidence",value:plan.candidateEvidenceUrl)
    }}}
}
struct OwnerSummaryCard:View{
 let summary:OwnerSummary?;let fallback:String;var tests:[String]=[];var limitations:[String]=[]
 var limits:[String]{var seen=Set<String>();return ((summary?.limitations ?? [])+limitations).filter{seen.insert($0).inserted}}
 var body:some View{Card{VStack(alignment:.leading,spacing:10){
  Text("Summary").font(.headline);if summary==nil{Text("Original recorded overview; no separate plain-English summary was supplied.").caption()};NativeMarkdown(raw:summary?.summary ?? fallback)
  Text("What To Test").font(.headline);let steps=summary?.whatToTest ?? tests;if steps.isEmpty{Text("No separate hands-on steps were supplied. Review exact technical scope.").caption()}else{NativeMarkdown(raw:steps.map{"- "+$0}.joined(separator:"\n"))}
  if !limits.isEmpty{Text("Important Limitations").font(.headline);NativeMarkdown(raw:limits.map{"- "+$0}.joined(separator:"\n"))}
 }.frame(maxWidth:.infinity,alignment:.leading)}}
}
struct PMReviewDetail:View{
    @ObservedObject var m:WorkbenchStore
    let r:PMReview
    @State var decision:String?
    @State var technicalOpen=false
    var summary:OwnerSummary?{r.ownerSummary?.revision==r.revision && r.ownerSummary?.candidate==r.candidate ? r.ownerSummary:nil}
    var actionable:Bool{guard let i=m.state.issues?.first(where:{$0.id==r.issueId}),let p=m.state.projects.first(where:{$0.id==r.projectId}) else{return false};return r.status=="pending" && i.pm?.id==r.id && i.pm?.status=="pending" && i.target?.sourceUrl==p.sourceUrl && (r.evidenceOnly ? evidenceCurrent(i,p) : (r.source.provider != "github" || i.external?.prHead==r.candidate))}
    func evidenceCurrent(_ i:ManagedIssue,_ p:Project)->Bool{guard let e=r.evidenceManifest,let w=p.worker else{return false};return i.external?.noCode==e.source && i.draftRevision==e.approvedDraft.draftRevision && (i.external?.prUrl ?? "").isEmpty && w.phase=="succeeded" && w.taskId==r.issueId && w.runId==e.worker.runId && w.generation==e.worker.generation && w.terminal==e.worker.terminal}
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:15){
        LabelCaps(value:m.projectName(r.projectId)+(r.evidenceOnly ? " / Evidence Only · PM Testing" : " / PM Testing"))
        HStack{Text(r.title).font(.system(size:25,weight:.semibold));Spacer();Badge(value:structuredLabel(r.status))}
        OwnerSummaryCard(summary:summary,fallback:r.description,tests:r.whatToTest,limitations:r.limitations)
        HStack{link("App / Staging",r.appUrl);link("Development Field Guide",r.guideUrl);link(r.source.issueNumber.map{"Issue #"+String($0)} ?? "Source Issue",r.source.issueUrl);ButtonP(title:"Technical Details"){technicalOpen=true}}
        if r.evidenceOnly{Text("No pull request required. Approval allows verified issue closure only.").small()}
        let incomplete=r.checks.filter{$0.required && $0.status != "passed"};if !incomplete.isEmpty{Text(String(incomplete.count)+" required check(s) not verified. See Technical Details before deciding.").small().foregroundStyle(P.amber)}
        if let members=r.batchIssues,!members.isEmpty{Text("Included Issues").font(.headline);ForEach(members){x in Card{VStack(alignment:.leading,spacing:5){Text("#"+String(x.issueNumber)+" · "+x.title).small();if let summary=x.ownerSummary,summary.revision==r.revision,summary.candidate==r.candidate,summary.draftRevision==x.draftRevision{NativeMarkdown(raw:summary.summary);NativeMarkdown(raw:summary.whatToTest.map{"- "+$0}.joined(separator:"\n"));if !summary.limitations.isEmpty{NativeMarkdown(raw:summary.limitations.map{"- "+$0}.joined(separator:"\n"))}}else{Text("Exact acceptance and evidence in Technical Details.").caption()}}}}}
        PrivateAttachmentList(m:m,ids:r.artifactIds)
        if let d=r.decision{Text("Recorded Feedback").font(.system(size:17,weight:.semibold));Text("Decision: "+structuredLabel(d.outcome)+" · Grade: "+(d.grade.isEmpty ? "Not Graded":d.grade)).small();NativeMarkdown(raw:d.notes);PrivateAttachmentList(m:m,ids:d.artifactIds);Text(r.recordedScope).caption()}
        if actionable{Text("Approval is explicit. Grade and comments are optional.").small();HStack{ButtonP(title:"Request Changes",disabled:!m.writable){decision="changes_requested"};Spacer();ButtonP(title:"Approve Exact Candidate",prominent:true,disabled:!m.writable){decision="approved"}}}
    }.padding(24)}.sheet(isPresented:Binding(get:{decision != nil},set:{if !$0{decision=nil}})){PMDecisionSheet(m:m,r:r,outcome:decision ?? "changes_requested")}
    .sheet(isPresented:$technicalOpen){SheetShell(title:"Technical Details",help:r.title+" · Revision "+String(r.revision)){
        NativeMarkdown(raw:r.description)
        Card{VStack(alignment:.leading,spacing:7){Text((r.evidenceOnly ? "Exact Evidence · No Repository Changes" : "Exact Candidate")+" · Revision "+String(r.revision)).font(.system(size:14,weight:.semibold));Text(r.candidate).font(.system(size:12,design:.monospaced)).textSelection(.enabled);Text(r.source.provider+" · "+r.source.externalId+" · "+r.reporterLabel).caption();CopyMarkdown(value:r.markdown)
            LazyVGrid(columns:[GridItem(.adaptive(minimum:135),spacing:6)],alignment:.leading,spacing:6){link(r.source.issueNumber.map{"Issue #"+String($0)} ?? "Source Issue",r.source.issueUrl);link("Pull Request",r.source.prUrl);link("Checks",r.source.checksUrl);link("App / Staging",r.appUrl);link("Development Field Guide",r.guideUrl);link(r.evidenceOnly ? "Terminal Evidence" : "Source Evidence",r.evidenceUrl);if let e=r.evidenceManifest{link("Verified Source Revision",e.source.sourceUrl)}}
            if r.evidenceOnly{Text("No pull request required. Approval allows verified issue closure only.").caption()}
        }.frame(maxWidth:.infinity,alignment:.leading)}
        if let a=r.releasePlan{PMReleasePlanCard(m:m,plan:a)}
        if let waves=r.deliveryPractice?.execution{PMWaveDetails(m:m,e:waves,compatibility:r.deliveryPractice?.compatibility)}
        if let evidence=r.deliveryEvidenceText{Text("Exact Delivery Qualification Evidence").font(.system(size:17,weight:.semibold));Text("Agent-owned plan, scoped constitution/specification and task evidence when applicable, before/after test trace and matching Guide proof.").caption();Text(readableDeliveryEvidence(evidence)).font(.system(size:12,design:.monospaced)).textSelection(.enabled).fixedSize(horizontal:false,vertical:true).frame(maxWidth:.infinity,alignment:.leading)}
        if let members=r.batchIssues,!members.isEmpty{Text("Combined Approved Scope").font(.system(size:17,weight:.semibold));ForEach(members){x in Card{VStack(alignment:.leading,spacing:5){Text("Issue #"+String(x.issueNumber)+" · "+x.title).small();NativeMarkdown(raw:x.acceptance);link("Issue",x.issueUrl);link("Evidence",x.evidenceUrl)}}}}
        Text("Changes").font(.system(size:17,weight:.semibold));NativeMarkdown(raw:r.changes.map{"- "+$0}.joined(separator:"\n"))
        Text("What To Test").font(.system(size:17,weight:.semibold));NativeMarkdown(raw:r.whatToTest.map{"- "+$0}.joined(separator:"\n"))
        Text("Verified Checks").font(.system(size:17,weight:.semibold));if r.evidenceOnly && r.checks.isEmpty{Text("No build or CI checks required for this read-only audit.").caption()};ForEach(Array(r.checks.enumerated()),id:\.offset){_,c in HStack{Text(c.label).small();Spacer();Badge(value:c.status.replacingOccurrences(of:"_",with:" ").capitalized,tint:c.status=="passed" ? P.green:P.amber);Text(c.required ? "Required":"Optional").caption();link("Evidence",c.evidenceUrl)}}
        if !r.limitations.isEmpty{Text("Limitations").font(.system(size:15,weight:.semibold));NativeMarkdown(raw:r.limitations.map{"- "+$0}.joined(separator:"\n"))}

    ButtonP(title:"Close Technical Details",prominent:true){technicalOpen=false}
    }}}
    @ViewBuilder func link(_ title:String,_ value:String)->some View{PMEvidenceLink(m:m,title:title,value:value,destination:title=="App / Staging" || title=="Development Field Guide")}
}
struct PMDecisionSheet:View{
    @ObservedObject var m:WorkbenchStore
    let r:PMReview;let outcome:String
    @Environment(\.dismiss) var dismiss
    @State var grade=""
    @State var notes=""
    @State var promotionRestricted=false
    @StateObject var attachments=NativeAttachmentDraft()
    var draftKey:String{"pm:"+r.id+":"+r.candidate+":"+outcome}
    func saveDraft(){m.stageDraft(draftKey,["grade":grade,"notes":notes])}
    var approve:Bool{outcome=="approved"}
    var body:some View{SheetShell(title:approve ? "Approve PM Testing?":"Request Changes",help:r.title+" · "+m.projectName(r.projectId)+" · Revision "+String(r.revision)){
        Text(r.candidate).font(.system(size:12,design:.monospaced)).textSelection(.enabled)
        if !r.source.prUrl.isEmpty{PMEvidenceLink(m:m,title:"Designated Pull Request",value:r.source.prUrl)}
        Text(approve ? (r.evidenceOnly ? "Approve exact evidence; verified issue closure scope only, no merge or production authority.":r.mergeAfterPM ? (r.releasePlan != nil ? "Approve exact candidate and normal release; platform permission remains separate.":"Approve exact candidate; normal merge and established delivery follow."):"Approve exact candidate; normal source delivery follows without inventing a live destination."):(r.evidenceOnly ? "Keep the same issue, then present a fresh evidence-only revision.":"Keep the same issue and PR, then present a fresh revision.")).small()
        if approve && (r.releasePlan?.site != nil || r.releasePlan?.target != nil){Toggle("Exception: Hold Production Promotion (Explain In Comments)",isOn:$promotionRestricted)}
        Picker("Grade (Optional)",selection:$grade){ForEach(["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D+","D","D-","F"],id:\.self){Text($0.isEmpty ? "Not Graded":$0).tag($0)}}
        LabelCaps(value:approve ? "Comments (Optional)":"Actionable Feedback");TextEditor(text:$notes).frame(height:90)
        ScrollView{NativeAttachmentPicker(m:m,draft:attachments)}.frame(maxHeight:180)
        Text(m.message).caption()
        HStack{ButtonP(title:"Cancel"){dismiss()};Spacer();ButtonP(title:approve ? "Approve Exact Candidate":"Request Changes",prominent:true,disabled:!m.writable || (!approve && notes.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && attachments.files.isEmpty)){Task{let guardToken=m.guardFor("pm.decide",["id":r.id]);guard let files=await m.upload(attachments,scope:UploadScope(projectId:r.projectId,kind:"pm_feedback",sourceId:r.issueId+":"+String(r.revision))) else{return};if await m.write("pm.decide",["projectId":r.projectId,"issueId":r.issueId,"id":r.id,"revision":r.revision,"candidate":r.candidate,"outcome":outcome,"grade":grade,"notes":notes,"artifactIds":files.map(\.id),"promotionRestricted":promotionRestricted],precondition:guardToken){m.clearDraft(draftKey);dismiss()}}}}
    }.onAppear{let d=m.savedDraft(draftKey);grade=d["grade"] ?? "";notes=d["notes"] ?? ""}.onChange(of:grade){_,_ in saveDraft()}.onChange(of:notes){_,_ in saveDraft()}}
}
struct QuestionDetail:View{
    @ObservedObject var m:WorkbenchStore
    let q:StructuredQuestion
    @State private var selected=""
    @State private var response=""
    var draftKey:String{"question:"+q.id}
    func saveDraft(){if q.status=="pending"{m.stageDraft(draftKey,["selected":selected,"response":response])}}
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:14){
        LabelCaps(value:m.projectName(q.projectId)+" / Response Required");HStack{Text(q.title).font(.system(size:25,weight:.semibold));Spacer();Badge(value:q.status=="pending" ? "Awaiting Response":structuredLabel(q.status))}
        Text("What Is Being Asked?").font(.system(size:17,weight:.semibold));NativeMarkdown(raw:q.prompt);CopyMarkdown(value:q.prompt);Text("This is a question, not a development approval.").caption()
        if let scope=q.scope{Text("Exact Issue Decision").font(.system(size:17,weight:.semibold));Text(scope.reason).small();Text("Candidate: "+(scope.candidate ?? "No Designated PR Yet")+" · Checkpoint: "+scope.checkpointId).caption();ButtonP(title:"Open Selected Issue"){m.selectIssue(scope.issueId,projectId:q.projectId)}.restoreDetailFocus(m,scope.issueId);if let v=scope.issueUrl,let u=URL(string:v){Link("Source Issue",destination:u)};if let v=scope.prUrl,let u=URL(string:v){Link("Pull Request",destination:u)};if let v=scope.checksUrl,let u=URL(string:v){Link("Checks",destination:u)}}
        if q.status=="pending"{if q.responseType=="choice"{ForEach(q.options){o in Card{VStack(alignment:.leading,spacing:7){HStack{Text(o.label).font(.system(size:15,weight:.semibold));Spacer();ButtonP(title:selected==o.id ? "Selected":"Choose",prominent:selected==o.id,disabled:!m.writable){selected=o.id}};NativeMarkdown(raw:o.description)}}}}
            Text(q.responseType=="text" ? "Response":"Comments (Optional)").small();TextEditor(text:$response).frame(height:115)
            ButtonP(title:"Send Response",prominent:true,disabled:!m.writable || (q.responseType=="choice" ? selected.isEmpty:response.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)){Task{if await m.write("question.respond",["projectId":q.projectId,"id":q.id,"optionId":selected,"response":response]){m.clearDraft(draftKey)}}}
        }else if q.status=="obsolete"{Text("No Longer Required").font(.system(size:17,weight:.semibold));Text(q.resolution?.reason ?? "Exact scope changed.").small();if let v=q.resolution?.evidenceUrl,let u=URL(string:v){Link("Verified Evidence",destination:u)}}else if let r=q.response{Text("Recorded Response").font(.system(size:17,weight:.semibold));Text(q.options.first(where:{$0.id==r.optionId})?.label ?? "").small();NativeMarkdown(raw:r.text)}
        Text(m.message).caption()
    }.padding(24)}.onAppear{let d=m.savedDraft(draftKey);selected=d["selected"] ?? "";response=d["response"] ?? ""}.onChange(of:selected){_,_ in saveDraft()}.onChange(of:response){_,_ in saveDraft()}}
}

struct PMWaveDetails:View {
    @ObservedObject var m:WorkbenchStore
    let e:PMWaveExecution
    var compatibility:PMMaintenanceCompatibility?=nil
    var body:some View{VStack(alignment:.leading,spacing:9){
        Text("Constitution, Specification And Execution Waves").font(.system(size:17,weight:.semibold))
        Text("One integrated candidate · \(e.specification.requirements.count) approved requirements · \(e.tasks.count) tasks · \(e.waves.count) execution waves. Agent-owned plan; no extra owner approval.").caption()
        Text("Constitution Source: "+e.constitution.sourceUrl).small()
        Text(e.constitution.sourceCommit+" · Tree "+e.constitution.sourceTree).font(.system(.caption,design:.monospaced)).textSelection(.enabled)
        ForEach(Array(e.constitution.documents.enumerated()),id:\.offset){_,d in PMEvidenceLink(m:m,title:d.path,value:d.evidenceUrl)}
        ForEach(Array(e.waves.enumerated()),id:\.offset){n,w in VStack(alignment:.leading,spacing:6){Text("Wave "+String(n+1)).font(.headline);ForEach(w,id:\.self){id in if let t=e.tasks.first(where:{$0.id==id}){Text(t.id+" · "+(t.status=="integrated" ? "Integrated":t.status)).small();Text(t.memberId+" · "+t.owner+" · "+t.worktree).caption();if !t.dependsOn.isEmpty{Text("Depends On: "+t.dependsOn.joined(separator:", ")).caption()};if let ev=t.integration{PMEvidenceLink(m:m,title:"Task Evidence",value:ev.evidenceUrl)}}}}}
        Text((compatibility == nil ? "Integrated Candidate: " : "Prior Integrated Candidate: ")+e.integratedCommit+" · Tree "+e.integratedTree).font(.system(.caption,design:.monospaced)).textSelection(.enabled)
        if let c=compatibility{Text("Exact Maintenance Requalification").font(.headline);Text("Original wave evidence retained; fresh combined candidate tests required.").small();Text("Maintenance Main: "+c.mainCommit+" · Tree "+c.mainTree).small().textSelection(.enabled);Text("Current Candidate: "+c.candidate+" · Tree "+c.candidateTree).small().textSelection(.enabled);PMEvidenceLink(m:m,title:"Maintenance Evidence",value:c.evidenceUrl)}
    }}
}
