import SwiftUI
func currentEnvironmentLabel(_ environment:String,current:Bool,productionRollout:Bool=false)->String{current && environment=="Canary" && !productionRollout ? "Staging":environment}
import AppKit
struct GuideAvailability:Codable,Equatable {let status:String;let reason:String?;let archiveId:String?}
struct GuideSummary:Codable,Equatable {let revision:Int;let environments:[String];let availability:[String:GuideAvailability]}
struct GuideArchive:Codable,Identifiable {let id:String;let environment:String;let version:String;let complete:Bool;let manifestDigest:String}
struct GuideReference:Codable {let title:String;let aliases:[String]?}
struct GuideScreen:Codable {let name:String;let references:[String]}
struct GuideCatalog:Codable {let screens:[String:GuideScreen];let references:[String:GuideReference]}
struct GuideAsset:Codable {let file:String;let caption:String;let sha256:String}
struct GuidePlacement:Codable {let bounds:[Double];let verified:Bool}
struct GuideCapture:Codable {let asset:GuideAsset;let placements:[String:GuidePlacement];let order:[String]}
struct GuidePage:Codable,Identifiable {let id:String;let label:String?;let pages:[GuidePage]?}
struct GuideRelease:Codable,Identifiable {
    let id:String;let environment:String;let version:String;let label:String;let status:String?
    var productionRollout:Bool?=nil
    let captures:[String:String];let fullViews:[String:[GuidePage]]?
    let profileOrientationViews:[String:[String:[String:GuidePage]]]?
    func pages(screen:String,mode:String,orientation:String)->[GuidePage]{
        if mode=="Full"{return fullViews?[screen] ?? captures[screen].map{[GuidePage(id:$0,label:"Full",pages:nil)]} ?? []}
        guard let v=profileOrientationViews?[mode]?[orientation]?[screen] else{return []};return v.pages ?? [v]
    }
}
struct GuideIndex:Codable {let guideVersion:String;let currentSets:[String];let defaultSet:String?;let sets:[GuideRelease];let captures:[String:GuideCapture]}
struct GuideProjection:Codable {
    let projectId:String;let project:String;let mode:String;let availability:[String:GuideAvailability];let archives:[GuideArchive];let guideRevision:Int
    let selectedArchive:String?;let catalog:GuideCatalog?;let assets:[String:String]?;let index:GuideIndex?
}
struct NativeAdapterObservation:Codable,Equatable {let kind:String;let status:String;let effectiveStatus:String;let reason:String}
extension APIClient {
    func guide(_ project:String,archive:String?=nil)async throws->GuideProjection{
        try base.requireNativeSupport()
        var comps=URLComponents(url:base.endpoint("guides").appendingPathComponent(project),resolvingAgainstBaseURL:false)!
        if let archive=archive{comps.queryItems=[URLQueryItem(name:"archive",value:archive)]}
        guard let url=comps.url else{throw APIError.invalidURL}
        let (data,response)=try await session.data(for:request(url))
        guard let http=response as? HTTPURLResponse,(200...299).contains(http.statusCode) else{throw APIError.invalidResponse}
        guard data.count<=4*1024*1024 else{throw APIError.tooLarge}
        return try JSONDecoder().decode(GuideProjection.self,from:data)
    }
}
struct FieldGuideSheet:View {
    @ObservedObject var m:WorkbenchStore
    let p:Project
    @Environment(\.dismiss) var dismiss
    @State private var projection:GuideProjection?
    @State private var archive=""
    @State private var currentRelease=""
    @State private var screen=""
    @State private var mode="Full"
    @State private var orientation="landscape"
    @State private var page=0
    @State private var query=""
    @State private var selected=Set<String>()
    @State private var happened=""
    @State private var expected=""
    @State private var image:NSImage?
    @State private var message="Loading Guide…"
    @State private var rollbackReason=""
    private let preloadedProof:Bool
    init(m:WorkbenchStore,p:Project,initialProjection:GuideProjection?=nil,initialImage:NSImage?=nil,initialScreen:String?=nil){
        let preloaded=initialProjection != nil && initialImage != nil
        self.m=m;self.p=p;preloadedProof=preloaded;_message=State(initialValue:preloaded ? "" : "Loading Guide…");_projection=State(initialValue:initialProjection);_image=State(initialValue:initialImage);_screen=State(initialValue:initialScreen ?? "");_archive=State(initialValue:initialProjection?.selectedArchive ?? "");_currentRelease=State(initialValue:initialProjection?.index?.defaultSet ?? "")
    }
    var release:GuideRelease? {
        guard let x=projection?.index else{return nil}
        let id=projection?.selectedArchive ?? (x.currentSets.contains(currentRelease) ? currentRelease : (x.defaultSet ?? x.currentSets.first ?? ""))
        return x.sets.first(where:{$0.id==id})
    }
    var pages:[GuidePage]{release?.pages(screen:screen,mode:mode,orientation:orientation) ?? []}
    var active:GuidePage?{pages.indices.contains(page) ? pages[page]:nil}
    var capture:GuideCapture?{active.flatMap{projection?.index?.captures[$0.id]}}
    var terms:[String] {
        (capture?.order ?? []).filter { id in
            query.isEmpty || id.localizedCaseInsensitiveContains(query) || (projection?.catalog?.references[id]?.title ?? "").localizedCaseInsensitiveContains(query) || (projection?.catalog?.references[id]?.aliases ?? []).contains{$0.localizedCaseInsensitiveContains(query)}
        }
    }
    var feedbackText:String {
        let refs=selected.sorted().map{ id in id+" — "+(projection?.catalog?.references[id]?.title ?? "Whole Screen")+" ["+(active?.id ?? "")+"]" }.joined(separator:"; ")
        return [p.name+" · "+(release?.version ?? "")+" · "+(release?.environment ?? "")+" · Guide "+(projection?.index?.guideVersion ?? ""),projection?.catalog?.screens[screen]?.name ?? "", "Screen ID: "+screen,"References: "+refs,"What Happened: "+happened,"Expected Behavior: "+expected].joined(separator:"\n")
    }
    var body:some View{
        VStack(alignment:.leading,spacing:10){
            HStack{Text("Development Field Guide").font(.title2.bold());Spacer();ButtonP(title:"Close"){dismiss()}}
            if let pr=projection {
                Text(pr.mode=="current" ? "Verified Current Guide":pr.mode=="preview" ? "Limited QA Preview":pr.mode=="historical" ? "Historical Archive · No Deployment Change":"Current Guide Unavailable").font(.headline)
                ForEach(pr.availability.keys.sorted(),id:\.self){k in if let a=pr.availability[k]{Text(currentEnvironmentLabel(k,current:pr.mode=="current")+": "+(a.status=="verified" ? "Verified Current Guide":(a.reason ?? a.status))).caption()}}
                Picker("Release",selection:$archive){Text("Current Release").tag("");ForEach(pr.archives){a in Text(a.environment+" "+a.version+(a.complete ? " · Archive":" · Preview")).tag(a.id)}}.onChange(of:archive){_,_ in Task{await load()}}
                if let x=pr.index,pr.mode=="current",x.currentSets.count>1{Picker("Current Environment",selection:$currentRelease){ForEach(x.sets.filter{x.currentSets.contains($0.id)},id:\.id){r in Text(currentEnvironmentLabel(r.environment,current:true,productionRollout:r.productionRollout==true)+" "+r.version).tag(r.id)}}.onChange(of:currentRelease){_,_ in screen=release?.captures.keys.sorted().first ?? "";reset()}}
                if let r=release {
                    Picker("Screen",selection:$screen){ForEach(r.captures.keys.sorted(),id:\.self){k in Text(pr.catalog?.screens[k]?.name ?? k).tag(k)}}.onChange(of:screen){_,_ in reset()}
                    Picker("View",selection:$mode){ForEach(["Full","Tablet","Mobile"],id:\.self){Text($0).tag($0)}}.pickerStyle(.segmented).onChange(of:mode){_,_ in reset()}
                    if mode != "Full"{Picker("Orientation",selection:$orientation){Text("Landscape").tag("landscape");Text("Portrait").tag("portrait")}.pickerStyle(.segmented).onChange(of:orientation){_,_ in reset()}}
                    HStack{ButtonP(title:"Previous Page",disabled:page<=0){page-=1;selected.removeAll()};Text(pages.isEmpty ? "Unavailable View":"Page \(page+1) / \(pages.count)").caption();ButtonP(title:"Next Page",disabled:page+1>=pages.count){page+=1;selected.removeAll()}}
                    ScrollView {
                        VStack(alignment:.leading,spacing:9){
                            if let image=image,let c=capture{
                                GeometryReader{g in
                                    let scale=min(g.size.width/image.size.width,g.size.height/image.size.height)
                                    let w=image.size.width*scale,h=image.size.height*scale
                                    ZStack(alignment:.topLeading){
                                        Image(nsImage:image).resizable().frame(width:w,height:h)
                                        ForEach(selected.sorted(),id:\.self){id in if let b=c.placements[id]?.bounds,b.count==4{
                                            Rectangle().stroke(Color.yellow,lineWidth:2).frame(width:w*b[2]/100,height:h*b[3]/100).offset(x:w*b[0]/100,y:h*b[1]/100).allowsHitTesting(false)
                                        }}
                                    }.frame(width:g.size.width,height:g.size.height,alignment:.center)
                                }.frame(height:450)
                                Text(c.asset.caption).caption()
                            }else{Text(pages.isEmpty ? "No measured capture available for this view.":"Loading Verified Capture…").small()}
                            TextField("Find A Visual Or Term",text:$query)
                            ForEach(terms,id:\.self){id in Toggle(id+" — "+(pr.catalog?.references[id]?.title ?? id),isOn:Binding(get:{selected.contains(id)},set:{v in if v{selected.insert(id)}else{selected.remove(id)}}))}
                            Text("What Happened").small();TextEditor(text:$happened).frame(height:65)
                            Text("Expected Behavior").small();TextEditor(text:$expected).frame(height:65)
                            ButtonP(title:"Copy Feedback"){NSPasteboard.general.clearContents();NSPasteboard.general.setString(feedbackText,forType:.string);message="Feedback Copied"}
                        }
                    }
                }
                if let a=pr.archives.first(where:{$0.id==archive}),a.complete{
                    HStack {TextField("Reason To Restore Guide Archive",text:$rollbackReason);ButtonP(title:"Restore Guide Pointer",disabled:rollbackReason.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || !m.writable){Task{if await m.write("guide.rollback",["projectId":p.id,"archiveId":a.id,"reason":rollbackReason,"expectedRevision":pr.guideRevision]){archive="";await load()}}}}
                }
            }
            Text(message).caption()
        }.padding(20).frame(minWidth:750,minHeight:740).background(P.side)
        .task{if !preloadedProof{await load()}}.task(id:active?.id){if !preloadedProof{await loadImage()}}
    }
    func reset(){page=0;selected.removeAll();image=nil}
    func load()async{do{projection=try await m.client().guide(p.id,archive:archive.isEmpty ? nil:archive);if let x=projection?.index,!x.currentSets.contains(currentRelease){currentRelease=x.defaultSet ?? x.currentSets.first ?? ""};screen=release?.captures.keys.sorted().first ?? "";reset();message=""}catch{message=error.localizedDescription}}
    func loadImage()async{image=nil;guard let id=capture.flatMap({projection?.assets?[$0.asset.file]}),let a=m.state.artifactBindings?.first(where:{$0.id==id && $0.verified}) else{return};do{let bytes=try await m.client().privateArtifact(a);image=NSImage(data:bytes)}catch{message=error.localizedDescription}}
}
