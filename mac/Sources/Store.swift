import SwiftUI
import Foundation
import AppKit

enum Section:String,CaseIterable,Identifiable {case today="Today",projects="Projects",reviews="Reviews",activity="Activity",capture="Capture"
    var id:String{rawValue}
    var icon:String{switch self{case .today:return "sun.max";case .projects:return "folder";case .reviews:return "rectangle.on.rectangle";case .activity:return "waveform.path.ecg";case .capture:return "square.and.pencil"}}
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
    @Published var lastSynced:Date?
    @Published var settingsOpen=false
    @Published var showConflict=false
    let fixture:Bool
    private let persist:Bool
    private var generation=0
    private var session:URLSession?
    init(fixture:Bool=false,persist:Bool=false,session:URLSession?=nil){
        self.fixture=fixture;self.persist=persist;self.session=session
        if persist,let valid=UserDefaults.standard.string(forKey:"Workbench.baseURL"){baseURL=valid}
        if fixture{state=Fixtures.state;link = .disconnected;message="Generic design fixture · not connected";section = .reviews;selected="r1"}
    }
    var writable:Bool{!fixture && link == .connected && !busy}
    var pending:[Review]{state.reviews.filter{$0.status=="pending"}}
    var running:[Workstream]{state.workstreams.filter{$0.status=="running" && !$0.stale}}
    var stale:[Workstream]{state.workstreams.filter{$0.stale}}
    var blockers:[Workstream]{state.workstreams.filter{["blocked","waiting"].contains($0.status)}}
    func projectName(_ id:String?)->String{state.projects.first{$0.id==id}?.name ?? "Unassigned"}
    func changeSection(_ s:Section){section=s;selected=nil
        switch s{case .reviews:selected=pending.first?.id ?? state.reviews.first?.id;case .projects:selected=state.projects.first?.id;case .activity:selected=state.events.first?.id;case .capture:selected=state.captures.first?.id;case .today:break}
    }
    func selectReview(_ id:String){section = .reviews;selected=id}
    func selectProject(_ id:String){section = .projects;selected=id}
    func client()throws->APIClient{APIClient(base:try APIEndpoint(baseURL),token:token,session:session)}
    func configure(_ base:String,_ bearer:String)async {
        guard !busy else{return}
        do{_ = try APIEndpoint(base);guard bearer.utf8.count<=AccessJWT.maxLength,!bearer.contains("\n"),!bearer.contains("\r") else{throw APIError.invalidURL}}
        catch{message=error.localizedDescription;link = .failed;return}
        generation+=1;state = .empty;lastSynced=nil;baseURL=base;token=bearer;link = .disconnected;selected=nil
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
    func write(_ type:String,_ payload:[String:Any])async->Bool {
        guard writable else{message="Connect before making changes.";return false}
        busy=true;let g=generation
        defer{if generation==g{busy=false}}
        do{let updated=try await client().action(revision:state.revision,type:type,payload:payload);guard generation==g else{return false}
            state=updated;lastSynced=Date();message="Saved · revision \(updated.revision)";repairSelection();return true
        }catch APIError.conflict{
            if generation==g{
                busy=false;await refresh();showConflict=true;message="Conflict: refreshed server state. Review changes before retrying."
            }
            return false
        }catch{if generation==g{link = .failed;message="Not saved · "+error.localizedDescription};return false}
    }
    func repairSelection(){
        switch section{
            case .projects:if !state.projects.contains(where:{$0.id==selected}){selected=state.projects.first?.id}
            case .reviews:if !state.reviews.contains(where:{$0.id==selected}){selected=pending.first?.id ?? state.reviews.first?.id}
            case .activity:if !state.events.contains(where:{$0.id==selected}){selected=state.events.first?.id}
            case .capture:if !state.captures.contains(where:{$0.id==selected}){selected=state.captures.first?.id}
            case .today:break
        }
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
      events:[Event(id:"e1",projectId:"p1",type:"workstream.update",summary:"Map rendering reported running",createdAt:"2026-01-01T12:00:00Z",evidenceUrl:""),Event(id:"e2",projectId:"p1",type:"workstream.update",summary:"Legend contrast marked verified",createdAt:"2026-01-01T11:00:00Z",evidenceUrl:"https://example.com/evidence")])
}
