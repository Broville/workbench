import SwiftUI
import Foundation

struct ActivityEntry {
    let event:Event
    let title:String
    let status:String
    let entityKey:String
    let nextStep:String
    let currentStep:String
    let project:String
    let palette:Int
}
struct ActivityMilestone:Identifiable {
    var id:String{latest.event.id}
    var latest:ActivityEntry{events[0]}
    var events:[ActivityEntry]
    var evidence:[String]{var seen=Set<String>();return events.map{$0.event.evidenceUrl}.filter{!$0.isEmpty && seen.insert($0).inserted}}
    var verification:String{latest.status=="verified" ? (latest.event.evidenceUrl.isEmpty ? "Reported verified · no evidence link":"Reported verified · evidence supplied"):"No verification claimed for this event"}
}
enum ActivityProjection {
    static let workTypes=Set(["workstream.create","workstream.update","agent.progress"])
    static let statuses=Set(["queued","running","waiting","blocked","verified","paused","created","pending","decided","acknowledged","handled","reported","captured","stale","unavailable","verification_pending"])
    static let palette:[Color]=[
        Color(red:0.66,green:0.73,blue:0.96),Color(red:0.89,green:0.65,blue:0.75),Color(red:0.51,green:0.79,blue:0.81),Color(red:0.72,green:0.64,blue:0.91),
        Color(red:0.85,green:0.77,blue:0.63),Color(red:0.56,green:0.76,blue:0.66),Color(red:0.68,green:0.72,blue:0.80),Color(red:0.83,green:0.66,blue:0.62)]
    static func paletteIndex(_ id:String?)->Int{var h:UInt32=2166136261;for byte in (id ?? "").utf8{h=(h ^ UInt32(byte)) &* 16777619};return Int(h % UInt32(palette.count))}
    static func tint(_ status:String)->Color{switch status{
    case "verified","decided","acknowledged","handled":return P.green
    case "running":return Color(red:0.62,green:0.74,blue:0.97)
    case "queued","waiting","pending","stale":return P.amber
    case "blocked":return P.red
    case "paused":return P.accentText
    default:return P.muted
    }}
    static func entry(_ e:Event,_ state:WorkbenchState)->ActivityEntry{
        let work=workTypes.contains(e.type)
        var title=e.title ?? "",status=e.status ?? "",entity=e.entityId ?? ""
        if entity.isEmpty && work {
            var label:String?=nil,legacyStatus:String?=nil
            if e.type=="workstream.create" && e.summary.hasPrefix("Queued: "){label=String(e.summary.dropFirst(8));legacyStatus="queued"}
            else if e.type=="workstream.update"{for s in ["queued","running","waiting","blocked","verified","paused"]{if e.summary.hasSuffix(": "+s){label=String(e.summary.dropLast(s.count+2));legacyStatus=s;break}}}
            if let label=label,let legacyStatus=legacyStatus{
                let matches=state.workstreams.filter{$0.projectId==e.projectId && $0.title==label}
                if matches.count==1{entity=matches[0].id;title=label;status=legacyStatus}
            }
        }
        if status.isEmpty{switch e.type{
        case "project.create":status="created"
        case "review.create","agent.review.request":status="pending"
        case "review.decide":status="decided"
        case "capture.create":status="captured"
        default:status="reported"
        }}
        if !statuses.contains(status){status="reported"}
        let current=work && !entity.isEmpty ? state.workstreams.first{$0.id==entity && $0.projectId==e.projectId}:nil
        let prefix=work ? "work:" : (e.type.hasPrefix("review.") || (e.type=="agent.review.request" || e.type=="agent.decision.receipt") ? "review:":"project:")
        let key=entity.isEmpty ? "":prefix+(e.projectId ?? "")+":"+entity
        return ActivityEntry(event:e,title:title.isEmpty ? e.summary:title,status:status,entityKey:key,nextStep:e.nextStep ?? "",currentStep:e.nextStep==nil ? current?.nextStep ?? "":"",project:state.projects.first{$0.id==e.projectId}?.name ?? "Unassigned",palette:paletteIndex(e.projectId))
    }
    static func groups(_ state:WorkbenchState,raw:Bool=false)->[ActivityMilestone]{
        let ordered=state.events.enumerated().sorted{a,b in let da=Stamp.parse(a.element.createdAt) ?? .distantPast,db=Stamp.parse(b.element.createdAt) ?? .distantPast;return da==db ? a.offset>b.offset:da>db}.map{entry($0.element,state)}
        var result:[ActivityMilestone]=[],last:[String:Int]=[:]
        for e in ordered {
            if !raw && !e.entityKey.isEmpty,let index=last[e.entityKey],let a=Stamp.parse(result[index].latest.event.createdAt),let b=Stamp.parse(e.event.createdAt),a.timeIntervalSince(b)<=3600{result[index].events.append(e);continue}
            if !raw && !e.entityKey.isEmpty{last[e.entityKey]=result.count}
            result.append(ActivityMilestone(events:[e]))
        }
        return result
    }
}
