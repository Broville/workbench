import Foundation
import SwiftUI
import AppKit

struct ReviewHistoryEntry:Codable,Equatable,Identifiable {
    let id:String;let recordId:String;let kind:String;let kindLabel:String;let projectId:String;let title:String;let revision:Int;let displayId:String?;let outcome:String;let recordedAt:String?;let snapshot:String;let snapshotEventId:String?;let workshop:Bool
}
struct HistoricalReviewLink:Codable {let label:String;let url:String}
struct HistoricalReviewContext:Codable {let label:String;let id:String;let route:String}
struct HistoricalReviewEvent:Codable,Identifiable {let id:String;let summary:String;let type:String;let createdAt:String;let evidenceUrl:String;let nextStep:String;let artifactIds:[String]}
struct HistoricalReviewOption:Codable,Identifiable {let id:String;let label:String;let description:String;let artifactId:String?;let mediaUrl:String?;let grade:String;let notes:String;let selected:Bool}
struct HistoricalReviewDetail:Codable {
    let entry:ReviewHistoryEntry;let title:String;let body:String;let notes:String;let grade:String;let decision:String;let decisionAt:String?;let candidate:String;let artifactIds:[String];let links:[HistoricalReviewLink];let timeline:[HistoricalReviewEvent];let contextLinks:[HistoricalReviewContext];let technical:String;let unavailable:Bool;let options:[HistoricalReviewOption]
}
extension APIClient {
    func history(_ id:String)async throws->HistoricalReviewDetail {
        try base.requireNativeSupport()
        let (data,res)=try await session.data(for:request(base.endpoint("review-history").appendingPathComponent(id)))
        guard let response=res as? HTTPURLResponse else{throw APIError.invalidResponse}
        guard data.count<=8*1024*1024 else{throw APIError.tooLarge}
        guard (200...299).contains(response.statusCode) else{throw APIError.http(response.statusCode,"Historical review unavailable")}
        let detail=try JSONDecoder().decode(HistoricalReviewDetail.self,from:data)
        guard detail.entry.id==id else{throw APIError.invalidResponse}
        return detail
    }
}
struct HistoricalReviewDetailView:View {
    @ObservedObject var m:WorkbenchStore
    let entry:ReviewHistoryEntry
    @State private var record:HistoricalReviewDetail?
    @State private var error=""
    @State private var showTechnical=false
    @State private var continuation:Review?
    var body:some View {
        FlowScroll{VStack(alignment:.leading,spacing:14){
            Text(entry.title).font(.system(size:25,weight:.semibold))
            Text(m.projectName(entry.projectId)+" · "+entry.kindLabel+" · Revision "+String(entry.revision)+" · "+entry.outcome).small()
            if let at=entry.recordedAt{Text(Stamp.display(at)).caption()}
            Text("Historical Record · Read Only. No approval or execution authority is granted here.").caption()
            if let record{content(record)}else{Text(error.isEmpty ? "Loading Exact Retained Evidence…":error).small()}
        }.frame(maxWidth:.infinity,alignment:.leading).padding(24)}
        .task(id:entry.id+":"+entry.snapshot+":"+entry.outcome+":"+(entry.recordedAt ?? "")){record=nil;error="";do{record=try await m.client().history(entry.id)}catch{self.error=error.localizedDescription}}
        .sheet(isPresented:$showTechnical){if let record{SheetShell(title:"Technical Details",help:"Exact Retained Record And Audit Evidence"){Text(record.technical).font(.system(.body,design:.monospaced)).textSelection(.enabled);CopyMarkdown(value:record.technical)}}}
        .sheet(item:$continuation){VisualPreferenceCreateSheet(m:m,previous:$0)}
    }
    @ViewBuilder func content(_ h:HistoricalReviewDetail)->some View{
        if h.unavailable{Text("The exact prior revision content was not retained by the earlier implementation. Its real identifier and related activity remain available.").small()}
        if !h.body.isEmpty{Text("Exact Recorded Review").font(.headline);NativeMarkdown(raw:h.body);CopyMarkdown(value:h.body)}
        if !h.decision.isEmpty || !h.grade.isEmpty || !h.notes.isEmpty{Text("Recorded Decision And Feedback").font(.headline);Text(h.decision).small();if !h.grade.isEmpty{Text("Grade: "+h.grade).small()};if let at=h.decisionAt{Text(Stamp.display(at)).caption()};NativeMarkdown(raw:h.notes)}
        if !h.candidate.isEmpty{Text(h.candidate).font(.system(.caption,design:.monospaced)).textSelection(.enabled)}
        ForEach(h.options){o in Card{VStack(alignment:.leading,spacing:5){Text(o.label).font(.headline);Text(o.id+(o.selected ? " · Selected":"")+(o.grade.isEmpty ? "":" · Grade "+o.grade)).caption();NativeMarkdown(raw:o.description);NativeMarkdown(raw:o.notes);if let id=o.artifactId{PrivateAttachmentList(m:m,ids:[id])}else if let u=o.mediaUrl{Text(u).caption().textSelection(.enabled)}}}}
        PrivateAttachmentList(m:m,ids:h.artifactIds)
        ForEach(Array(h.links.enumerated()),id:\.offset){_,link in
            if entry.kind=="pm_testing"{PMEvidenceLink(m:m,title:link.label,value:link.url,destination:link.label=="Candidate App / Canary" || link.label=="Development Field Guide")}
            else{ButtonP(title:link.label){m.openReviewURL(link.url)}}
        }
        ForEach(Array(h.contextLinks.enumerated()),id:\.offset){_,link in ButtonP(title:link.id.hasPrefix("continue:") ? "Continue Visual Preference":link.route=="workshops" ? "Open Historical Conversation":link.label){if link.id.hasPrefix("continue:"){continuation=m.state.reviews.first{$0.id==String(link.id.dropFirst(9)) && $0.status=="decided" && $0.nextReviewId==nil}}else if link.route=="workshops"{m.selectLegacyWorkshop(link.id)}else{m.selectReview(link.id)}}.restoreDetailFocus(m,link.id)}
        Text("Related Activity Across Retained Revisions").font(.headline)
        ForEach(h.timeline){event in Card{VStack(alignment:.leading,spacing:6){Text(Stamp.display(event.createdAt)+" · "+event.type).caption();Text(event.summary).small();if !event.nextStep.isEmpty{NativeMarkdown(raw:event.nextStep)};if !event.evidenceUrl.isEmpty{if entry.kind=="pm_testing"{PMEvidenceLink(m:m,title:"Evidence",value:event.evidenceUrl)}else{ButtonP(title:"Evidence"){m.openReviewURL(event.evidenceUrl)}}};PrivateAttachmentList(m:m,ids:event.artifactIds)}}}
        ButtonP(title:"Technical Details"){showTechnical=true}
    }
}
