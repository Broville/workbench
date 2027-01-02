import Cocoa
import SwiftUI
import UniformTypeIdentifiers

@MainActor func verify(_ result:@autoclosure()->Bool,_ label:String){
    guard result() else{fputs("FAIL: \(label)\n",stderr);exit(1)};print("PASS: \(label)")
}
@MainActor func writeProof(_ data:Data,_ name:String){
    let directory=URL(fileURLWithPath:"proofs",isDirectory:true)
    let path=directory.appendingPathComponent(name+".png")
    do{
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        try data.write(to:path,options:.atomic)
        let saved=try Data(contentsOf:path)
        verify(saved==data && NSBitmapImageRep(data:saved) != nil,"Native proof raster written and decoded: "+name)
    }catch{fatalError("Unable to save native proof "+name+": "+error.localizedDescription)}
}
@MainActor func render<V:View>(_ v:V,_ name:String,_ w:CGFloat,_ h:CGFloat){
    let renderer=ImageRenderer(content:v.frame(width:w,height:h).environment(\.proofRender,true).environment(\.colorScheme,.dark));renderer.scale=1.5
    guard let im=renderer.nsImage,let tiff=im.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let data=rep.representation(using:.png,properties:[:]) else{fatalError("render failed")}
    writeProof(data,name)
    print("Rendered \(name) • \(rep.pixelsWide)×\(rep.pixelsHigh)")
}
// Capture the actual AppKit-hosted SwiftUI controls and ScrollView, not ImageRenderer placeholders.
@MainActor func renderHosted<V:View>(_ v:V,_ name:String,_ w:CGFloat,_ h:CGFloat)async{
    let app=NSApplication.shared;app.setActivationPolicy(.accessory)
    let bounds=NSRect(x:0,y:0,width:w,height:h)
    let window=NSWindow(contentRect:bounds,styleMask:[.borderless],backing:.buffered,defer:false)
    window.isReleasedWhenClosed=false
    let hosting=NSHostingView(rootView:v.frame(width:w,height:h).environment(\.colorScheme,.dark))
    window.contentView=hosting;window.setContentSize(bounds.size);window.orderFrontRegardless()
    hosting.layoutSubtreeIfNeeded();window.displayIfNeeded()
    try? await Task.sleep(nanoseconds:400_000_000)
    hosting.layoutSubtreeIfNeeded();hosting.displayIfNeeded()
    guard let rep=hosting.bitmapImageRepForCachingDisplay(in:hosting.bounds) else{fatalError("Native hosting view bitmap unavailable")}
    hosting.cacheDisplay(in:hosting.bounds,to:rep)
    guard let data=rep.representation(using:.png,properties:[:]),rep.pixelsWide>=Int(w),rep.pixelsHigh>=Int(h) else{fatalError("Native hosting proof raster invalid")}
    var sampled=Set<String>()
    // Sparse, text-first sheets may have no foreground pixels on a coarse
    // 30x30 lattice. Sample dense pixels of the actual hosted raster; retain
    // the same color-diversity threshold rather than accept a blank image.
    for y in stride(from:0,to:rep.pixelsHigh,by:max(1,rep.pixelsHigh/160)){
        for x in stride(from:0,to:rep.pixelsWide,by:max(1,rep.pixelsWide/160)){
            if let c=rep.colorAt(x:x,y:y)?.usingColorSpace(.deviceRGB){sampled.insert("\(Int(c.redComponent*31)),\(Int(c.greenComponent*31)),\(Int(c.blueComponent*31))")}
        }
    }
    verify(sampled.count>12,"Native HostingView capture is not a blank or uniform raster: \(name) (\(sampled.count) color buckets)")
    writeProof(data,name)
    print("Rendered actual NSHostingView \(name) • \(rep.pixelsWide)×\(rep.pixelsHigh)")
    window.orderOut(nil);window.contentView=nil;window.close()
}
@MainActor func proofs(){
    let m=WorkbenchStore(fixture:true)
    render(RootView(m:m),"01-Reviews-Comparison-FIXTURE",1360,900)
    m.changeSection(.today);render(RootView(m:m),"02-Today-FIXTURE",1360,930)
    m.changeSection(.projects);render(RootView(m:m),"03-Projects-FIXTURE",1360,900);if let id=m.selected{m.selectProject(id);render(RootView(m:m),"03b-Project-Details-FIXTURE",1360,900)}
    m.changeSection(.activity);render(RootView(m:m),"04-Activity-FIXTURE",1360,790);m.activityProjectColor=false;m.activityStatusColor=false;render(RootView(m:m),"07-Activity-Monochrome-FIXTURE",1360,790);m.activityRaw=true;render(RootView(m:m),"08-Activity-Raw-FIXTURE",1360,790);m.activityRaw=false;m.activityProjectColor=true;m.activityStatusColor=true
    m.changeSection(.capture);verify(m.captureOpen && m.section == .activity,"legacy capture route opens only the global overlay");render(CapturePanel(m:m),"05-Capture-FIXTURE",640,700);m.captureOpen=false
    m.changeSection(.reviews);if let id=m.selected{m.selectReview(id)};render(RootView(m:m),"06-Compact-Review-FIXTURE",1050,900)
    print("Generic fixture views only; no live source, write or visible native window.")
}
@MainActor func coreTests(){
    nativeUpdateCoreTests()
    let evidenceLiteral="<script>alert(1)</script>\n# Markdown"
    let evidenceBytes=Data(evidenceLiteral.utf8)
    let evidenceMeta=PrivateArtifactBinding(id:"fictional-pm-text",name:"proof.md",mime:"text/markdown",size:evidenceBytes.count,sha256:nativeHash(evidenceBytes),width:nil,height:nil,verified:true)
    verify((try? nativeEvidenceText(evidenceMeta,evidenceBytes))==evidenceLiteral,"Native PM text evidence remains exact literal content")
    verify((try? nativeEvidenceText(evidenceMeta,evidenceBytes+Data([0])))==nil,"Native PM text rejects mismatched bytes")
    verify(nativePMExternalURL("https://github.com/Broville/workbench/issues/1") && nativePMExternalURL("https://github.com/Broville/workbench/pull/2") && !nativePMExternalURL("https://github.com/Broville/workbench/actions/runs/1") && !nativePMExternalURL("https://github.com.evil.test/Broville/workbench/pull/2"),"Native PM only genuine issue and PR references leave Workbench")
    verify(nativePMExternalURL("https://qa.example.test",destination:true) && !nativePMExternalURL("https://qa.example.test"),"Native PM direct testing destination remains available")
    verify(Section.allCases == [.today,.projects,.issues,.reviews,.workshops,.activity],"Capture is absent from the exact six native navigation destinations")
    verify(Section.workshops.rawValue=="Workshop","Native singular Workshop navigation")
    for name in Section.allCases.map(\.navAsset)+["action-save","action-edit","action-archive","action-restore","action-request-issue","action-delete","action-notes","action-download","action-paperclip"]{
        guard let url=Bundle.main.url(forResource:name,withExtension:"png"),let data=try? Data(contentsOf:url),let bitmap=NSBitmapImageRep(data:data),let mark=NavigationRaster.asset(name) else{fatalError("Missing native navigation raster "+name)}
        verify(!mark.isTemplate,"Native navigation raster is not accent-tinted: "+name)
        var transparent=false,solidWhite=false,visibleWhite=true
        for y in 0..<bitmap.pixelsHigh{for x in 0..<bitmap.pixelsWide{
            if let color=bitmap.colorAt(x:x,y:y)?.usingColorSpace(.deviceRGB){
                if color.alphaComponent<0.01{transparent=true}else{
                    if color.alphaComponent>0.95 && color.redComponent>0.95 && color.greenComponent>0.95 && color.blueComponent>0.95{solidWhite=true}
                    if min(color.redComponent,min(color.greenComponent,color.blueComponent))<0.94{visibleWhite=false}
                }
            }
        }}
        verify(transparent && solidWhite && visibleWhite,"Native navigation raster has opaque white shapes and genuine alpha cutouts: "+name)
    }
    let legacyNote=Fixtures.state.captures[0]
    verify(legacyNote.effectiveRevision==0 && legacyNote.effectiveStatus=="active","Legacy native notes decode as active and revision zero")
    let captureFixture=WorkbenchStore(fixture:true);captureFixture.changeSection(.projects);let captureSelection=captureFixture.selected;captureFixture.changeSection(.capture)
    verify(captureFixture.captureOpen && captureFixture.section == .projects && captureFixture.selected==captureSelection,"Native capture alias preserves selected route and opens global overlay")

    verify(WorkbenchBrandMark.asset("workbench-icon-accent") != nil && WorkbenchBrandMark.asset("workbench-icon-neutral") != nil,"Approved D4 native raster masks bundled and decoded")
    let ep=try! APIEndpoint("http://127.0.0.1:8765")
    verify(ep.endpoint("state").absoluteString=="http://127.0.0.1:8765/api/state","loopback API route")
    verify((try? APIEndpoint("http://example.com"))==nil,"unencrypted remote not accepted")
    verify((try? APIEndpoint("https://person:secret@example.com"))==nil,"credentials in URL rejected")
    let c=APIClient(base:ep,token:"test-token")
    verify(c.request(ep.endpoint("state")).value(forHTTPHeaderField:"Authorization")=="Bearer test-token","token on configured origin")
    verify(c.request(URL(string:"https://example.com/image.png")!).value(forHTTPHeaderField:"Authorization")==nil,"no bearer on other origin")
    let jwtClient=APIClient(base:ep,token:"dummy.header.signature")
    let jwtRequest=jwtClient.request(ep.endpoint("state"))
    verify(jwtRequest.value(forHTTPHeaderField:"Cf-Access-Token")=="dummy.header.signature" && jwtRequest.value(forHTTPHeaderField:"Authorization")==nil,"JWT uses Cloudflare Access header, not bearer")
    verify(jwtClient.request(URL(string:"https://example.com/image.png")!).value(forHTTPHeaderField:"Cf-Access-Token")==nil,"Access token never crosses origin")
    verify(ep.media("/assets/map.png")?.absoluteString=="http://127.0.0.1:8765/assets/map.png","same-origin media")
    verify(ep.media("file:///private/file")==nil && ep.media("javascript:alert(1)")==nil,"unsafe media blocked")
    let managed=try! APIEndpoint("https://fictional-workbench.example.chatgpt.site")
    verify(managed.isManagedChatGPTSite && managed.managedSiteBrowserOrigin?.absoluteString=="https://fictional-workbench.example.chatgpt.site","known managed Sites offer only exact HTTPS browser origin")
    verify((try? APIEndpoint("https://fictional-workbench.example.chatgpt.site:9443").managedSiteBrowserOrigin)==nil,"nonstandard managed port never opened")
    verify((try! APIEndpoint("https://chatgpt.site.example.test")).isManagedChatGPTSite==false,"managed domain boundary is not a substring match")
    let managedClient=APIClient(base:managed,token:"dummy.header.signature"),managedRequest=managedClient.request(managed.endpoint("state"))
    verify(managedRequest.value(forHTTPHeaderField:"Cf-Access-Token")==nil && managedRequest.value(forHTTPHeaderField:"Authorization")==nil && managedRequest.value(forHTTPHeaderField:"OAI-Sites-Authorization")==nil,"no credential sent to managed Site")
    verify((try? AccessJWT.origin(managed.url.absoluteString))==nil,"managed Sites never invoke Cloudflare sign-in")
    let encoded=try! JSONEncoder().encode(Fixtures.state)
    verify(try! JSONDecoder().decode(WorkbenchState.self,from:encoded)==Fixtures.state,"contract roundtrip")
    let m=WorkbenchStore(fixture:true)
    verify(m.pending.count==2 && m.running.count==0 && m.stale.count==1,"stale derived — old running not live")
    let projected=Workstream(id:"w",projectId:"p",title:"Fixture",status:"running",nextStep:"Check",updatedAt:"2026-12-28T17:00:00Z",evidenceUrl:"",observation:WorkObservation(effectiveStatus:"running",observedAt:"2026-12-28T17:00:00Z",expiresAt:"2026-12-29T17:00:00Z",source:"agent-report",reporterId:"r",reporterLabel:"Fixture Reporter",independentVerification:false))
    verify(projected.effectiveStatus(at:Stamp.parse("2026-12-29T16:59:59Z")!)=="running" && projected.effectiveStatus(at:Stamp.parse("2026-12-29T17:00:00Z")!)=="stale","server expiry boundary and explicit attribution")
    verify(try! JSONDecoder().decode(Workstream.self,from:JSONEncoder().encode(projected))==projected,"observation and provenance roundtrip")
    verify(!m.writable,"fixture cannot write")
    let groups=ActivityProjection.groups(m.state)
    verify(groups.count==3 && groups.first?.events.count==2,"same workstream within one hour groups into single milestone")
    verify(groups.first?.latest.nextStep=="Verify phone viewport","event snapshot keeps next step")
    verify(ActivityProjection.groups(m.state,raw:true).count==4,"raw mode preserves every event")
    m.changeSection(.activity);verify(m.selected==groups.first?.id,"activity selects most recent milestone");m.activityRaw=true;verify(m.activityMilestones.count==4,"raw history toggle");m.activityRaw=false;verify(m.activityMilestones.count==3,"milestone toggle restores grouping")

    m.changeSection(.projects);verify(m.selected=="p1" && !m.detailPresented,"default project selection preserves list")
    m.selectProject("p1");verify(m.currentDetail == .project("p1") && m.selected=="p1" && m.section == .projects,"open project layer on exact current tab")
    m.selectReview("r2");verify(m.detailStack == [.project("p1"),.review("r2")] && m.section == .projects && m.selected=="p1","nested review preserves project overlay and original tab")
    m.closeDetail();verify(m.currentDetail == .project("p1") && m.focusReturnOrigin=="project:p1" && m.focusReturnDetail == .review("r2"),"Back closes only top and identifies its original launcher")
    m.closeDetail();verify(!m.detailPresented && m.section == .projects && m.selected=="p1" && m.focusReturnOrigin=="tab:"+Section.projects.rawValue,"close project layer restores original tab selection")
    for origin in Section.allCases{
        m.changeSection(origin);let selected=m.selected
        m.selectReview("r2")
        verify(m.section==origin && m.selected==selected && m.currentDetail == .review("r2"),"review details preserve "+origin.rawValue)
        m.closeDetail();verify(!m.detailPresented && m.section==origin && m.selected==selected,"close restores "+origin.rawValue)
    }
    m.changeSection(.today)
    verify(m.openInternalDetailURL(URL(string:"http://127.0.0.1:8765/#reviews/r2")!) && m.currentDetail == .review("r2") && m.section == .today,"legacy same-service deep link opens local overlay")
    m.closeDetail();verify(m.openInternalDetailURL(URL(string:"http://127.0.0.1:8765/#projects/detail/reviews/r2")!) && m.currentDetail == .review("r2") && m.section == .today,"origin-bearing detail URL still preserves native current tab")
    m.closeDetail();verify(!m.openInternalDetailURL(URL(string:"https://github.com/Broville/workbench/#reviews/r2")!), "external provider links remain external")
    m.changeSection(.activity);m.activityQuery="Map"
    if let g=m.activityMilestones.first{m.selectMilestone(g.id);verify(m.currentDetail == .milestone(g.id) && m.activityQuery=="Map" && m.section == .activity,"activity detail preserves search and tab");m.closeDetail()}
    m.activityQuery="";m.changeSection(.today);m.selectReview("r2");m.changeSection(.reviews)
    verify(m.section == .reviews && !m.detailPresented,"only explicit navigation changes the tab and dismisses current details")
    let real=WorkbenchStore();verify(real.link == .disconnected && !real.writable && real.state.projects.isEmpty,"production starts empty and disconnected")
    print("No network, secret storage, or writes in core test.")
}
@MainActor func accessTests()async {
    let dir=FileManager.default.temporaryDirectory.appendingPathComponent("workbench-access-fixture-"+UUID().uuidString)
    do{try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])}catch{fatalError("fixture directory failed")}
    defer{try? FileManager.default.removeItem(at:dir)}
    func program(_ name:String,_ content:String)->URL{
        let url=dir.appendingPathComponent(name)
        do{try ("#!/bin/sh\n"+content+"\n").write(to:url,atomically:true,encoding:.utf8);try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:url.path)}catch{fatalError("fixture executable failed")}
        return url
    }
    let base="https://example.com/branch"
    let origin=try! AccessJWT.origin(base)
    verify(origin.absoluteString=="https://example.com","sign-in targets HTTPS origin only")
    verify((try? AccessJWT.origin("http://127.0.0.1:8765"))==nil,"HTTP sign-in rejected")
    verify(AccessLogin.arguments(origin:origin)==["access","login","--no-verbose","https://example.com"],"official CLI invocation passes structured arguments")
    let marker=dir.appendingPathComponent("private-home-marker")
    let success=program("success",#"[ "$1" = access ] && [ "$2" = login ] && [ "$3" = --no-verbose ] && [ "$4" = https://example.com ] || exit 2; mkdir -p "$HOME/.cloudflared"; printf 'synthetic-cache' > "$HOME/.cloudflared/test-token"; printf '%s' "$HOME" > "# + "'" + marker.path + "'" + #"; printf 'dummy.header.signature\n'"#)
    do{let t=try await AccessLogin().signIn(base:base,executable:success,timeout:2);verify(t=="dummy.header.signature" && AccessJWT.looksValid(t),"fake executable returns validated JWT")}
    catch{fatalError("successful synthetic login failed")}
    let temporaryHome=(try? String(contentsOf:marker,encoding:.utf8)) ?? ""
    verify(!temporaryHome.isEmpty && temporaryHome != FileManager.default.homeDirectoryForCurrentUser.path && !FileManager.default.fileExists(atPath:temporaryHome),"isolated CLI cache cleaned without touching regular home")
    let failed=program("failure","printf 'SENSITIVE_STDERR_SENTINEL\\n' >&2; printf 'SENSITIVE_STDOUT_SENTINEL\\n'; exit 1")
    do{_ = try await AccessLogin().signIn(base:base,executable:failed,timeout:2);verify(false,"nonzero exit must fail")}
    catch{verify((error as? AccessLoginError) == .failed && !error.localizedDescription.contains("SENSITIVE"),"nonzero exit reports sanitized error")}
    let invalid=program("invalid","printf 'not-a-token\\n'")
    do{_ = try await AccessLogin().signIn(base:base,executable:invalid,timeout:2);verify(false,"invalid output must fail")}
    catch{verify((error as? AccessLoginError) == .invalidToken,"invalid output rejected")}
    let sleeper=program("sleep","exec /bin/sleep 5")
    let start=ProcessInfo.processInfo.systemUptime
    do{_ = try await AccessLogin().signIn(base:base,executable:sleeper,timeout:0.12);verify(false,"slow process must time out")}
    catch{verify((error as? AccessLoginError) == .timeout && ProcessInfo.processInfo.systemUptime-start<2.5,"timeout terminates helper")}
    let helper=AccessLogin()
    let task=Task{try await helper.signIn(base:base,executable:sleeper,timeout:5)}
    try? await Task.sleep(nanoseconds:100_000_000);task.cancel()
    do{_ = try await task.value;verify(false,"cancelled process must fail")}
    catch{verify((error as? AccessLoginError) == .cancelled,"task cancellation ends helper")}
    do{_ = try await AccessLogin().signIn(base:base,executable:dir.appendingPathComponent("notfound"),timeout:2);verify(false,"missing executable must fail")}
    catch{verify((error as? AccessLoginError) == .startFailed,"process launch failure sanitized")}
    let normalQuit=AccessLogin()
    let quitting=Task{try await normalQuit.signIn(base:base,executable:sleeper,timeout:5)}
    try? await Task.sleep(nanoseconds:100_000_000);AccessLogin.cancelAllAndWait()
    do{_ = try await quitting.value;verify(false,"normal quit must end pending sign-in")}
    catch{verify((error as? AccessLoginError) == .cancelled,"normal app quit cancels active helper")}
    print("Cloudflare auth tests used only temporary synthetic local executables; no real login, browser, network, credentials, or token logs.")
}
@MainActor func nativeFixtureStep(_ mode:String,project:String,issue:String?=nil) {
    guard let file=ProcessInfo.processInfo.environment["WORKBENCH_NATIVE_FIXTURE_DATA"],file.contains(".tmp/") else{fatalError("Explicit synthetic fixture data path required")}
    let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/bin/env");process.arguments=["node","scripts/native-fixture-step.mjs",mode,file,project]+(issue.map{[$0]} ?? [])
    do{try process.run();process.waitUntilExit();verify(process.terminationStatus==0,"Actual scoped fictional adapter follow-up "+mode)}catch{fatalError("Fixture adapter: "+error.localizedDescription)}
}
@MainActor func liveProofs(_ base:String)async {
    render(VStack(spacing:16){ForEach(["violet","blue","sage","amber"],id:\.self){name in HStack(spacing:16){Text(name.capitalized).frame(width:80,alignment:.leading);ForEach([CGFloat(24),31,38],id:\.self){size in WorkbenchBrandMark(accent:P.accentColor(name),size:size)}}}}.padding(20).frame(maxWidth:.infinity,maxHeight:.infinity).background(P.bg).foregroundStyle(P.text),"Approved-D4-Native-Accent-Fixture",440,270)
    let app=NSApplication.shared;app.setActivationPolicy(.prohibited);let m=WorkbenchStore();await m.configure(base,"")
    verify(m.link == .connected && m.state.commandDeck != nil,"Native proof views use actual isolated shared service")
    m.changeSection(.today);render(RootView(m:m),"Phase7-Native-Command-Deck",1360,930)
    if let p=m.state.projects.first(where:{m.projectLane($0)=="needs_review"}){m.changeSection(.projects);m.selectProject(p.id);render(RootView(m:m),"Phase7-Native-Project",1360,900)}
    if let r=m.reviewAttention.first(where:{$0.kind=="pm_testing"}){m.changeSection(.reviews);m.selectReview(r.targetId);render(RootView(m:m),"Phase7-Native-Review-Desk",1360,900);m.changeSection(.today);m.selectReview(r.targetId);await renderHosted(RootView(m:m),"Native-Command-Deck-Local-Review-Detail",1360,900)}
    if let q=m.reviewAttention.first(where:{$0.kind=="question"}){m.changeSection(.reviews);m.selectReview(q.targetId);render(RootView(m:m),"Phase7-Native-Question",1050,900)}

    if let p=m.state.projects.first(where:{$0.identity != nil}){render(CISettingsSheet(m:m,p:p,back:{}),"CI-Native-Settings",500,640);render(WorkbenchSettingsSheet(m:m,initialProjectId:p.id),"Field-Guide-Settings",500,640)}
    let managedFixture=WorkbenchStore();managedFixture.baseURL="https://fictional-workbench.example.chatgpt.site";await renderHosted(ConnectionSheet(m:managedFixture,base:managedFixture.baseURL),"Managed-Site-Browser-Only-Native",640,390)
    await renderHosted(NativeUpdatePanel(updater:NativeUpdater()),"Native-Update-Panel-Unconfigured-Trust",560,420)
    await renderHosted(CapturePanel(m:m),"Native-Global-Capture-Notes",640,700)
    await renderHosted(CapturePanel(m:m,showArchive:true),"Native-Notes-Archive",640,700)
    if let note=m.state.captures.first(where:{note in note.effectiveStatus=="active" && (note.artifactIds ?? []).isEmpty && !(m.state.intakes ?? []).contains(where:{$0.source.channel=="capture" && $0.source.sourceId==note.id})}),let token=m.guardFor("capture.delete",["id":note.id]){
        await renderHosted(NoteActionSheet(m:m,operation:NoteOperation(note:note,mode:"delete",guardToken:token)),"Native-Exact-Note-Deletion-Confirmation",540,470)
    }


    if let batch=m.state.projects.first(where:{$0.name=="Fictional Native Batch Choice"}){
        await renderHosted(BatchManageSheet(m:m,p:batch,all:(m.state.issues ?? []).filter{$0.projectId==batch.id}),"Native-Explicit-Batch-Choice",680,620)
        await renderHosted(IssueLibraryDetail(m:m,p:batch),"Native-Unified-Batch-And-Import",1000,800)
        await renderHosted(AdoptIssueSheet(m:m,p:batch),"Native-Import-Issue",680,620)
    }
    m.changeSection(.reviews);render(RootView(m:m),"Native-Review-Inbox-No-Draft-History",1360,900)
    if let w=m.state.workshopSessions?.first(where:{$0.id=="fixture-chat-one"}){m.changeSection(.workshops);m.selectWorkshop(w.id);render(RootView(m:m),"Native-Project-Workshop-Conversation",1360,900)}
    m.changeSection(.activity);render(RootView(m:m),"Phase7-Native-Activity",1360,900)
    #if WORKBENCH_CAPTURE_QUALIFICATION
    // Real AppKit-hosted RootView against the existing isolated synthetic service.
    // Each proof initializes the exact same screen state as its user-facing tab.
    await m.refresh();m.changeSection(.today)
    verify(m.link == .connected && m.lastSynced != nil && m.state.commandDeck?.schemaVersion == 1,"Manager Office proof requires current fictional service")
    for pane in ["Today","Roadmap","Decisions","Completed"]{
        await renderHosted(RootView(m:m,managerProofView:pane),"Native-Manager-"+pane,1360,930)
    }
    guard let decision=m.reviewAttention.first(where:{$0.kind=="pm_testing"}) else{fatalError("Manager Office fictional PM decision missing")}
    m.openAttention(decision);verify(m.currentDetail == .review(decision.targetId),"Manager Office exact current PM detail route")
    await renderHosted(RootView(m:m,managerProofView:"Decisions"),"Native-Manager-Existing-Review-Detail",1360,930)
    m.closeDetail();verify(!m.detailPresented,"Manager Office close returns to same pane without decision")
    await renderHosted(RootView(m:m,managerProofView:"Decisions"),"Native-Manager-Decision-Return",1360,930)
    await renderHosted(RootView(m:m,managerProofView:"Today",managerProofClock:Date().addingTimeInterval(121)),"Native-Manager-Stale-Snapshot",1360,930)
    await renderHosted(RootView(m:m),"Native-Manager-Advanced-Return",1360,930)
    #endif
}
@MainActor func guideNativeTest(_ base:String)async {
    let m=WorkbenchStore();await m.configure(base,"")
    guard let p=m.state.projects.first(where:{$0.guide != nil}) else{fatalError("Expected isolated guide capture fixture")}
    do{
        let c=try m.client(),g=try await c.guide(p.id)
        verify(g.mode=="current" && g.archives.filter{$0.complete}.count==2 && g.index?.currentSets.count==1,"Native exact complete current and archived guide")
        guard let index=g.index,let r=index.sets.first(where:{index.currentSets.contains($0.id)}),let screen=r.captures.keys.first else{fatalError("Missing guide inventory")}
        for (mode,orientation) in [("Full","landscape"),("Tablet","landscape"),("Tablet","portrait"),("Mobile","landscape"),("Mobile","portrait")] {
            let pages=r.pages(screen:screen,mode:mode,orientation:orientation);verify(pages.count==2,"Native ordered pages "+mode+" "+orientation)
            for page in pages{
                guard let capture=index.captures[page.id],let assetID=g.assets?[capture.asset.file],let binding=m.state.artifactBindings?.first(where:{$0.id==assetID}) else{fatalError("Missing private capture binding")}
                let bytes=try await c.privateArtifact(binding)
                verify(NSImage(data:bytes) != nil && binding.sha256==capture.asset.sha256,"Native exact private capture decode "+page.id)
            }
        }
        if let capId=r.pages(screen:screen,mode:"Full",orientation:"landscape").first?.id,let capture=index.captures[capId],let assetID=g.assets?[capture.asset.file],let binding=m.state.artifactBindings?.first(where:{$0.id==assetID}),let image=NSImage(data:try await c.privateArtifact(binding)){
                    await renderHosted(FieldGuideSheet(m:m,p:p,initialProjection:g,initialImage:image,initialScreen:screen),"Phase7-Native-Guide",1000,850)
        }
        guard let old=g.archives.first(where:{$0.complete && $0.id != r.id}) else{fatalError("Missing archived release")}
        let saved=try await c.guide(p.id,archive:old.id);verify(saved.mode=="historical" && saved.selectedArchive==old.id,"Native historical archive distinct from current")
        guard let preview=g.archives.first(where:{!$0.complete}) else{fatalError("Missing limited preview")}
        let limited=try await c.guide(p.id,archive:preview.id);verify(limited.mode=="preview" && limited.selectedArchive==preview.id && limited.index?.currentSets.contains(preview.id)==false,"Native limited preview remains distinct from current")
        verify(p.reconciliation?.contains(where:{$0.kind=="field_guide" && $0.status=="verified"})==true,"Native verified source receipt projection")
        let rollback=await m.write("guide.rollback",["projectId":p.id,"archiveId":old.id,"expectedRevision":g.guideRevision,"reason":"Synthetic native archive pointer"])
        verify(rollback,"Native archive pointer rollback")
        verify(m.state.projects.first(where:{$0.id==p.id})?.reconciliation?.contains(where:{$0.kind=="field_guide" && $0.effectiveStatus=="verification_pending"})==true,"Native source pointer invalidates previous verified observation immediately")
        let unavailable=try await c.guide(p.id);verify(unavailable.mode=="unavailable" && unavailable.availability["Production"]?.status=="historical" && unavailable.archives.filter{$0.complete}.count==2,"Native unavailable current preserves archives")
        nativeFixtureStep("guide-recovery",project:p.id);await m.refresh();let recovered=try await c.guide(p.id);verify(recovered.mode=="current" && recovered.index?.guideVersion=="0.1.2" && recovered.archives.filter{$0.complete}.count==3,"Native actual recovered complete Guide and historical continuity")
        verify(m.state.projects.first(where:{$0.id==p.id})?.reconciliation?.contains(where:{$0.kind=="field_guide" && $0.effectiveStatus=="verified"})==true,"Fresh exact native evidence restores Verified")
        nativeFixtureStep("guide-multi",project:p.id);await m.refresh();let multi=try await c.guide(p.id)
        verify(multi.mode=="current" && multi.index?.currentSets.count==2 && multi.archives.filter{$0.complete}.count==4,"Native one Guide contains both current environments and immutable history")
        if let x=multi.index,let rr=x.sets.first(where:{x.currentSets.contains($0.id)}),let sid=rr.captures.keys.first,let id=rr.captures[sid],let cap=x.captures[id],let assetID=multi.assets?[cap.asset.file],let binding=m.state.artifactBindings?.first(where:{$0.id==assetID}),let image=NSImage(data:try await c.privateArtifact(binding)){
            await renderHosted(FieldGuideSheet(m:m,p:p,initialProjection:multi,initialImage:image,initialScreen:sid),"Field-Guide-Multi-Environment",1000,850)
        }else{fatalError("Missing native multi-environment Guide proof")}

    }catch{fatalError("Native guide integration failed: "+String(describing:error))}
}
@MainActor func liveTest(_ base:String)async{
    let m=WorkbenchStore()
    await m.configure(base,"")
    verify(m.writable && !m.state.projects.isEmpty,"actual service state GET")
    let safe=WorkbenchStore();await safe.configure("https://fictional-workbench.example.chatgpt.site","fictional-secret-never-sent")
    verify(!safe.writable && safe.link == .failed && safe.token.isEmpty && safe.state.projects.isEmpty && safe.message.contains("browser sign-in"),"native managed Site connection fails closed without stale data or credentials")
    let managedClient=APIClient(base:try! APIEndpoint("https://fictional-workbench.example.chatgpt.site"),token:"fictional-secret-never-sent")
    do{_ = try await managedClient.fetch();verify(false,"managed Site transport must reject before network")}catch{verify(error.localizedDescription.contains("browser sign-in"),"managed Site transport reports supported boundary")}
    await safe.configure(base,"");verify(safe.writable && safe.state.projects.map(\.id)==m.state.projects.map(\.id),"native reconnect to supported local shared API remains functional")

    let ciProject=m.state.projects.first(where:{$0.identity != nil})!
    let originalCI=ciProject.ciPolicy ?? CIProjectPolicy()
    var ci=originalCI;ci.standardLinux.priority="local";ci.compatibility.macos.required=true;ci.compatibility.macos.local=false;ci.compatibility.windows.required=true;ci.compatibility.windows.github=false;ci.compatibility.windows.local=false
    let ciPayload:[String:Any]=["projectId":ciProject.id,"policyRevision":ci.revision,"standardLinux":ci.standardLinux.payload,"compatibility":ci.compatibility.payload]
    let ciSaved=await m.write("ci.configure",ciPayload)
    let gotCI=m.state.projects.first(where:{$0.id==ciProject.id})?.ciPolicy
    verify(ciSaved && gotCI?.revision==originalCI.revision+1 && gotCI?.standardLinux.priority=="local" && gotCI?.compatibility.macos.required==true && gotCI?.compatibility.macos.local==false && gotCI?.compatibility.windows.github==false && gotCI?.compatibility.windows.local==false,"Native exact independent CI policy persistence and required no-runner configuration")
    verify(m.state.projects.filter{$0.id != ciProject.id}.allSatisfy{$0.ciPolicy?.revision==0},"Native unrelated per-project CI defaults preserved")

    verify(m.state.commandDeck?.schemaVersion==1 && m.attention.contains{$0.kind=="issue_draft"} && m.attention.contains{$0.kind=="pm_testing"} && m.attention.contains{$0.kind=="question"},"Native authoritative shared attention projection with distinct gate kinds")
    let visibleStatusKeys=["queued","working","verifying","deploying","blocked","on_hold"]
    verify(m.state.commandDeck?.statusItems != nil && Set(m.statusUnits.map{$0.id}).count==m.statusUnits.count && visibleStatusKeys.allSatisfy{m.statusCount($0)==m.state.commandDeck?.statusCounts?[$0]},"Native exact status membership agrees with shared header counts")
    verify(m.workInProgress.allSatisfy{m.activeProgress($0)} && m.waitingStatusUnits.allSatisfy{unit in !m.workInProgress.contains(where:{$0.id==unit.id})},"Native genuine active work is disjoint from queued or waiting items")
    if let rp=m.state.projects.first(where:{$0.name=="Fictional Release Provenance"}),let release=m.state.pmReviews?.first(where:{$0.projectId==rp.id}),let plan=release.releasePlan{
        verify(plan.site?.priorSiteSourceSha != plan.site?.priorCanonicalSha && plan.candidateTree==String(repeating:"2",count:40),"Native exact typed release plan distinguishes canonical and private Site source")
        verify(m.state.commandDeck?.progress?.first(where:{$0.projectId==rp.id})?.releaseLabel=="Release Blocked" && rp.lane()=="releasing" && rp.lifecycle?.releaseLabel=="Release Blocked" && rp.ciMonitoring?.alerts.first?.status=="failed" && m.state.commandDeck?.progress?.first(where:{$0.projectId==rp.id})?.ciLabel=="CI Remediation Pending" && release.decision?.productionAuthorized==true && release.recordedScope.contains("normal Production promotion approved") && !m.attention.contains{$0.projectId==rp.id},"Native truthful exact release and CI remediation without extra Workbench gate")
        await renderHosted(PMReviewDetail(m:m,r:release),"Release-Plan-Native",1000,850)
    }else{fatalError("Missing isolated release provenance fixture")}
    if let q=m.state.questions?.first(where:{$0.id=="question:owner-ci-choice"}),let scope=q.scope{
        verify(m.state.commandDeck?.progress?.first(where:{$0.id==scope.issueId})?.working==false && m.attention.contains{$0.targetId==q.id},"Native selected owner-input root is Pending with exact linked review")
        nativeFixtureStep("owner-ci-ready",project:q.projectId,issue:scope.issueId);await m.refresh()
        verify(m.state.questions?.first(where:{$0.id==q.id})?.status=="obsolete" && m.state.questions?.first(where:{$0.id==q.id})?.response==nil && !m.attention.contains{$0.targetId==q.id},"Native actual CI ready clears only linked question without fake response")
        verify(m.attention.contains{$0.targetId=="question:fictional-scope"},"Native unrelated project question remains pending")
    }
    if let batch=m.state.projects.first(where:{$0.name=="Fictional Native Batch Choice"}),let available=batch.batchAvailability{
        let ids=available.eligibleIssueIds,items=(m.state.issues ?? []).filter{$0.projectId==batch.id}
        verify(available.available && ids.count==3 && ids.first==batch.queueControl?.activeIssueId && available.groupEligibleIssueIds==ids && canGroupBatch(batch,all:items),"Native unified control exposes authoritative exact eligible batch choice")
        verify(!canGroupBatch(batch,all:Array(items.prefix(1))),"Native batch control disables if fewer than two actual eligible local rows")
        if let long=items.first(where:{$0.external?.number==2}){let label=replacementIssueLabel(long);verify(label.short.hasPrefix("#2 — ") && label.short.hasSuffix("…") && label.full.hasSuffix("Dropdown"),"Native replacement number prefix, ellipsis and full accessible title")}
        if let short=items.first(where:{$0.external?.number==3}){verify(replacementIssueLabel(short).short=="#3 — "+short.title,"Native replacement short label unchanged")}
        let later=Array(ids.dropFirst())
        let didPlan=await m.write("queue.batch_group",["projectId":batch.id,"queueRevision":available.queueRevision,"issueIds":later,"reason":"Synthetic future related scope"])
        let planned=m.state.projects.first{$0.id==batch.id}
        verify(didPlan && planned?.queueControl?.activeIssueId==ids[0] && planned?.queueControl?.activeBatch==nil && planned?.batchAvailability?.plannedBatches?.first?.issueIds==later,"Native unified batch queues exactly selected companions without changing current selection")
        guard let plan=planned?.batchAvailability?.plannedBatches?.first,let pq=planned?.queueControl else{fatalError("Missing native planned batch fixture")}
        verify(m.statusUnits.filter{$0.id==plan.id}.count==1 && m.statusUnits.first(where:{$0.id==plan.id})?.issueIds==later && !m.statusUnits.contains{later.contains($0.id)},"Native planned batch is counted once with exact member identities")
        let didPlanSplit=await m.write("queue.plan_split",["projectId":batch.id,"queueRevision":pq.revision,"planId":plan.id])
        guard let refreshed=m.state.projects.first(where:{$0.id==batch.id}),let refreshedQueue=refreshed.queueControl else{fatalError("Missing native queue after plan split")}
        verify(didPlanSplit && (refreshed.batchAvailability?.plannedBatches ?? []).isEmpty,"Native planned batch split remains independently available")
        let selected=Array(ids.prefix(2))
        let didGroup=await m.write("queue.batch_group",["projectId":batch.id,"queueRevision":refreshedQueue.revision,"issueIds":selected,"reason":"Synthetic exact current related scope"])
        let grouped=m.state.projects.first{$0.id==batch.id}
        verify(didGroup && grouped?.queueControl?.activeBatch?.issueIds==selected && grouped?.queueControl?.activeIssueId==ids[0] && m.state.issues?.first(where:{$0.id==ids[2]})?.queued==true,"Native unified batch includes selected current root immediately and no unselected member")
        if let q=grouped?.queueControl{let didSplit=await m.write("queue.batch_split",["projectId":batch.id,"queueRevision":q.revision,"issueIds":[selected[1]]]);verify(didSplit && m.state.projects.first{$0.id==batch.id}?.queueControl?.activeBatch==nil,"Native valid split requeues only explicit companion")}
        if let releasing=m.state.projects.first(where:{$0.name=="Fictional Release Provenance"}){verify(releasing.batchAvailability?.available==false && !canGroupBatch(releasing,all:m.state.issues ?? []),"Native approved releasing issue without eligible companions disables unified batch control")}
    }else{fatalError("Missing native batch choice fixture")}
    let before=m.state.revision
    let saved=await m.write("capture.create",["text":"Native integration fixture only","projectId":NSNull()])
    verify(saved && m.state.revision==before+1 && m.state.captures.contains{$0.text=="Native integration fixture only"},"actual revisioned capture POST")
    guard let r=m.state.reviews.first(where:{$0.status=="pending" && $0.mode != "workshop"}),let option=r.options.first else{fatalError("pending fixture required")}
    let second=WorkbenchStore();await second.configure(base,"")
    m.changeSection(.reviews);m.selectReview(r.id);second.changeSection(.today);second.selectReview(r.id)
    verify(m.currentDetail == .review(r.id) && second.currentDetail == .review(r.id),"actual pending review opens locally from Review Studio and Command Deck")
    let decided=await m.write("review.decide",["id":r.id,"optionId":option.id,"grade":"A-","notes":"Native integration fixture only"])
    verify(decided && m.state.reviews.first{$0.id==r.id}?.decision?.grade=="A-","actual decision POST")
    verify(m.section == .reviews && !m.detailPresented && !m.reviewAttention.contains(where:{$0.targetId==r.id}) && m.historicalReference(r.id) != nil,"actual review approval refreshes pending inbox in place without Activity redirect")
    let conflict=await second.write("review.decide",["id":r.id,"optionId":option.id,"grade":"F","notes":"Stale choice"])
    verify(!conflict && second.showConflict && second.state.reviews.first{$0.id==r.id}?.decision?.grade=="A-","Changed exact target fails without overwrite")
    verify(second.section == .today && !second.detailPresented,"failed stale approval refresh preserves Command Deck rather than redirecting")
    await second.quietRefresh()
    // Once scoped polling omits the resolved review, an absent guard must
    // never turn that stale decision into an unguarded mutation.
    let omittedConflict=await second.write("review.decide",["id":r.id,"optionId":option.id,"grade":"F","notes":"Stale choice without scoped guard"])
    verify(!omittedConflict && second.showConflict && second.state.reviews.first{$0.id==r.id}?.decision?.grade=="A-","Scoped stale review without guard recovers exact settled decision")


    let third=WorkbenchStore();await third.configure(base,"")
    let later=await m.write("capture.create",["text":"Native unrelated update","projectId":NSNull()])
    let independent=await third.write("capture.create",["text":"Native independently unchanged target","projectId":NSNull()])
    verify(later && independent && third.state.captures.contains{$0.text=="Native independently unchanged target"},"Unrelated revisions reconcile unchanged exact action")
    await m.refresh()
    guard let original=m.state.captures.first(where:{$0.text=="Native integration fixture only"}),let exact=m.guardFor("capture.edit",["id":original.id]) else{fatalError("Missing native revisioned note")}
    let staleNoteClient=WorkbenchStore();await staleNoteClient.configure(base,"")
    guard let staleNoteGuard=staleNoteClient.guardFor("capture.edit",["id":original.id]) else{fatalError("Missing stale native note guard")}
    let editedNote=await m.write("capture.edit",["id":original.id,"noteRevision":original.effectiveRevision,"text":"Native updated note fixture"],precondition:exact)
    guard let edited=m.state.captures.first(where:{$0.id==original.id}) else{fatalError("Edited note identity lost")}
    verify(editedNote && edited.text=="Native updated note fixture" && edited.effectiveRevision==original.effectiveRevision+1 && edited.createdAt==original.createdAt && edited.projectId==original.projectId && edited.channel==original.channel && edited.sourceId==original.sourceId && edited.artifactIds==original.artifactIds,"Native note edit preserves exact original provenance")
    let staleEdit=await staleNoteClient.write("capture.edit",["id":original.id,"noteRevision":original.effectiveRevision,"text":"Stale native note overwrite"],precondition:staleNoteGuard)
    verify(!staleEdit && staleNoteClient.showConflict && staleNoteClient.state.captures.first(where:{$0.id==original.id})?.text==edited.text,"Native stale note edit fails without overwriting current revision")
    let archivedNote=await m.write("capture.archive",["id":edited.id,"noteRevision":edited.effectiveRevision])
    guard let archived=m.state.captures.first(where:{$0.id==original.id}) else{fatalError("Archived note lost")}
    verify(archivedNote && archived.effectiveStatus=="archived" && archived.text==edited.text,"Native note archive retains original note")
    let restoredNote=await m.write("capture.restore",["id":archived.id,"noteRevision":archived.effectiveRevision])
    guard let active=m.state.captures.first(where:{$0.id==original.id}) else{fatalError("Restored note lost")}
    verify(restoredNote && active.effectiveStatus=="active" && active.effectiveRevision==archived.effectiveRevision+1,"Native note restore increments exact revision")
    let refusedDelete=await m.write("capture.delete",["id":active.id,"noteRevision":active.effectiveRevision,"confirmDelete":false])
    verify(!refusedDelete && m.state.captures.first(where:{$0.id==original.id})?.text==edited.text,"Native note deletion without explicit confirmation is not applied");m.showConflict=false
    let deletedNote=await m.write("capture.delete",["id":active.id,"noteRevision":active.effectiveRevision,"confirmDelete":true])
    verify(deletedNote && m.state.captures.first(where:{$0.id==original.id})?.effectiveStatus=="deleted" && m.state.captures.first(where:{$0.id==original.id})?.text=="" && m.state.captures.contains(where:{$0.text=="Native independently unchanged target"}),"Native exact confirmed deletion keeps audit tombstone and unrelated note")

    let project=await m.write("project.create",["name":"Native fixture project","description":"Test","objective":"Test","sourceUrl":""])
    verify(project && m.state.projects.contains{$0.name=="Native fixture project"},"project create POST")
    guard let p=m.state.projects.first(where:{$0.name=="Native fixture project"}) else{fatalError("expected project")}
    let work=await m.write("workstream.create",["projectId":p.id,"title":"Native fixture workstream","nextStep":"Verify"])
    verify(!work && !m.state.workstreams.contains{$0.title=="Native fixture workstream"},"manual workstream create rejected")
    if let w=m.state.workstreams.first(where:{$0.orphanRemovalEligible==true}){
        let removed=await m.write("workstream.remove_orphan",["id":w.id,"projectId":w.projectId,"title":w.title,"updatedAt":w.updatedAt,"confirmRemoval":true])
        verify(removed && !m.state.workstreams.contains{$0.id==w.id},"exact manual orphan removed from native listing")
    }else{fatalError("eligible synthetic orphan required")}
    let createReview=await m.write("review.create",["projectId":p.id,"title":"Native review fixture","description":"Test","options":[["id":"a","label":"A","description":"First","mediaUrl":""],["id":"b","label":"B","description":"Second","mediaUrl":""]]])
    verify(createReview && m.state.reviews.contains{$0.title=="Native review fixture" && $0.options.count==2},"review create POST")
    if let held=m.state.projects.first(where:{$0.id=="held-fixture"}){
        verify(held.lane()=="on_hold" && !held.activeWorker() && held.worker?.hold?.reason=="Required fixture resource unavailable" && held.worker?.hold?.resumeCondition != nil,"native checkpointed On Hold reason and resume condition")
        verify(m.state.projects.first{$0.id=="old-fixture"}?.lane()=="verification_pending","native stale lease distinct from known hold")
    }
    if let fixtureWorker=m.state.projects.first(where:{$0.id=="forge" && $0.worker != nil}),let expiry=(fixtureWorker.worker?.leaseExpiresAt).flatMap(Stamp.parse){
        verify(fixtureWorker.activeWorker(at:expiry.addingTimeInterval(-1)) && !fixtureWorker.activeWorker(at:expiry),"shared native server lease boundary")
        let shelfRequested=await m.write("project.shelf",["id":fixtureWorker.id])
        verify(shelfRequested && m.state.projects.first{$0.id==fixtureWorker.id}?.shelfRequested==true && m.state.projects.first{$0.id==fixtureWorker.id}?.status != "shelved","native shelf retains active worker pending acknowledgement")
    }
    let registry=await m.write("project.create",["name":"Native Registry Fixture","description":"Fictional","objective":"Verify","sourceUrl":"","identity":["provider":"local","externalId":"native-fixture"]])
    verify(registry && m.state.projects.first{$0.name=="Native Registry Fixture"}?.identity?.externalId=="native-fixture","native registry identity create")
    guard let reg=m.state.projects.first(where:{$0.name=="Native Registry Fixture"}) else{fatalError("registered fixture missing")}
    let renamed=await m.write("project.update",["id":reg.id,"name":"Renamed Native Fixture","description":"Fictional","objective":"Verify","sourceUrl":"","identity":["provider":"local","externalId":"native-fixture"]])
    verify(renamed && m.state.projects.first{$0.id==reg.id}?.name=="Renamed Native Fixture","native edit retains canonical identity")
    let shelved=await m.write("project.shelf",["id":reg.id])
    verify(shelved && m.state.projects.first{$0.id==reg.id}?.lane()=="shelved","native registry shelf acknowledged with no worker")
    let restored=await m.write("project.unshelf",["id":reg.id])
    verify(restored && m.state.projects.first{$0.id==reg.id}?.lane()=="waiting","native unshelf does not invent running work")
    let linkedSource=UUID().uuidString
    let linkedNote=await m.write("capture.create",["projectId":reg.id,"sourceId":linkedSource,"text":"Native linked note evidence"])
    let linkedId="note:"+linkedSource
    verify(linkedNote,"Native private project note created")
    let linkedRequest=await m.write("intake.request",["projectId":reg.id,"channel":"capture","sourceId":linkedId,"text":"Native linked note evidence","artifactIds":[String]()])
    verify(linkedRequest && (m.state.intakes ?? []).contains(where:{$0.source.sourceId==linkedId}),"Native saved note creates retained issue request")
    let protectedDelete=await m.write("capture.delete",["id":linkedId,"noteRevision":0,"confirmDelete":true])
    verify(!protectedDelete && m.state.captures.first(where:{$0.id==linkedId})?.text=="Native linked note evidence" && (m.state.intakes ?? []).contains(where:{$0.source.sourceId==linkedId}),"Native referenced note deletion fails closed and preserves issue source");m.showConflict=false
    let protectedArchive=await m.write("capture.archive",["id":linkedId,"noteRevision":0])
    verify(protectedArchive && m.state.captures.first(where:{$0.id==linkedId})?.effectiveStatus=="archived","Native referenced note can be archived without erasing issue source")

    if let project=m.state.projects.first(where:{$0.name=="Trellis"}){
        let pi=project.id,initial=(m.state.issues ?? []).filter{$0.projectId==pi}
        verify(initial.count==3 && initial.filter{$0.queued}.count==2 && initial.contains{$0.status=="draft"},"native issue library decodes queue and draft")
        verify((m.state.intakes ?? []).contains{$0.projectId==pi && $0.source.channel=="voice"},"native source receipt retains owner voice provenance")
        let source=UUID().uuidString
        let requested=await m.write("intake.request",["projectId":pi,"channel":"workbench","sourceId":source,"text":"Native fictional request","artifactIds":[String]()])
        verify(requested && (m.state.intakes ?? []).contains{$0.source.sourceId==source},"native owner request prepares durable issue draft")
        guard let i=(m.state.issues ?? []).first(where:{$0.requestId=="workbench:"+source}) else{fatalError("missing prepared draft")}
        m.changeSection(.reviews);m.selectReview(i.id)
        let feedback=await m.write("issue.feedback",["projectId":pi,"issueId":i.id,"draftRevision":1,"feedback":"Fictional revision"])
        verify(feedback && (m.state.issues ?? []).first{$0.id==i.id}?.status=="changes_requested","native actionable draft feedback")
        verify(m.section == .reviews && !m.detailPresented,"native request changes refreshes Review Studio without redirect")
        m.changeSection(.issues);m.selected=pi;m.selectHistory(i.id)
        guard let history=m.historicalReference(i.id) else{fatalError("Native changes-requested history missing")}
        verify(m.section == .issues && m.currentDetail == .history(history.id) && history.revision==1,"native feedback snapshot opens read-only over Issue Library")
        m.closeDetail()
        guard let guardToken=m.guardFor("issue.revise",["projectId":pi,"issueId":i.id]) else{fatalError("Native Issue Library exact revise guard missing")}
        let revised=await m.write("issue.revise",["projectId":pi,"issueId":i.id,"draftRevision":1,"title":"Native Revised Scope","body":"Native fictional exact revised body"],precondition:guardToken)
        verify(revised && (m.state.issues ?? []).first{$0.id==i.id}?.draftRevision==2,"native revision fence")
        m.reopenCurrentDraft(i.id,previousRevision:1)
        verify(m.section == .issues && m.selected==pi && m.currentDetail == .review(i.id) && m.reviewAttention.contains(where:{$0.targetId==i.id}),"native Issue Library revision opens fresh pending approval locally")
        m.selectHistory(history.id)
        verify(m.section == .issues && m.currentDetail == .history(history.id) && m.historicalReference(history.id)?.revision==1,"native old draft history remains immutable in nested read-only detail")
        m.closeDetail();verify(m.currentDetail == .review(i.id),"Back restores pending revision layer")
        let approved=await m.write("issue.approve",["projectId":pi,"issueId":i.id,"draftRevision":2,"title":"Native Revised Scope","body":"Native fictional exact revised body"])
        verify(approved && (m.state.issues ?? []).first{$0.id==i.id}?.queued==true && (m.state.issues ?? []).first{$0.id==i.id}?.external?.number==nil,"native exact PM draft approval and local materialization")
        verify(m.section == .issues && m.selected==pi && !m.detailPresented,"native draft approval preserves originating Issue Library")
        let qrev=m.state.projects.first{$0.id==pi}!.queueControl!.revision
        let ids=(m.state.issues ?? []).filter{$0.projectId==pi && $0.queued}.sorted{($0.position ?? 0)<($1.position ?? 0)}.map(\.id).reversed()
        let sorted=await m.write("queue.order",["projectId":pi,"queueRevision":qrev,"issueIds":Array(ids)])
        verify(sorted && (m.state.issues ?? []).first{$0.id==ids.first}?.position==1,"native queue order change")
        let flags=await m.write("queue.settings",["projectId":pi,"queueRevision":m.state.projects.first{$0.id==pi}!.queueControl!.revision,"autoImplementation":false,"autoOrder":true])
        verify(flags && m.state.projects.first{$0.id==pi}?.queueControl?.autoOrder==true && m.state.projects.first{$0.id==pi}?.queueControl?.autoImplementation==false,"native independent automation toggles")
        let select=await m.write("queue.start",["projectId":pi,"issueId":i.id,"queueRevision":m.state.projects.first{$0.id==pi}!.queueControl!.revision])
        verify(select && m.state.projects.first{$0.id==pi}?.queueControl?.activeIssueId==i.id && m.state.projects.first{$0.id==pi}?.activeWorker()==false,"native Start reserves root without inventing worker")
        verify((m.state.issues ?? []).contains{$0.status=="verification_pending"},"native unknown adapter outcome remains Verification Pending")
    }
    if let p=m.state.projects.first(where:{$0.name=="Workshop Fixture"}),let review=m.state.reviews.first(where:{$0.mode=="workshop"}),let option=review.options.first,let meta=m.state.artifactBindings?.first(where:{$0.id==option.artifactId}){
        do{
            let initialWorkshopRows=m.workshopRows
            let linked=initialWorkshopRows.first(where:{$0.id=="fixture-chat-one"})
            verify(linked?.projectId==p.id && linked?.reviewIds.contains(review.id)==true && linked?.status.contains("Awaiting Visual Direction")==true && !initialWorkshopRows.contains(where:{$0.id==review.id}),"Native workshop list deduplicates exact linked visual review and retains owner attention")
            verify(initialWorkshopRows.filter{$0.projectId==p.id}.count==2,"Native single list retains both project conversations")
            m.changeSection(.workshops);m.selectWorkshop("fixture-chat-one")
            verify(m.currentDetail == .workshop("fixture-chat-one"),"Native unified conversation row opens current tab detail")
            m.selectWorkshop(review.id)
            verify(m.currentDetail == .workshop(review.id),"Native linked exact visual review remains accessible from conversation")
            m.closeAllDetails()
            let client=try m.client(),bytes=try await client.privateArtifact(meta,download:true)
            verify(nativeHash(bytes)==meta.sha256 && NSImage(data:bytes) != nil && bytes.suffix(64).allSatisfy{$0==255},"native sealed padded private image exact download")
            let scratch=FileManager.default.temporaryDirectory.appendingPathComponent("fictional-picker-"+UUID().uuidString,isDirectory:true)
            try FileManager.default.createDirectory(at:scratch,withIntermediateDirectories:false);defer{try? FileManager.default.removeItem(at:scratch)}
            let url=scratch.appendingPathComponent("FictionalPicker.jpg");try bytes.write(to:url,options:.atomic)
            let file=try nativeFileURL(url,imagesOnly:true)
            verify(file.image != nil && file.digest==meta.sha256,"native file-picker selected URL actual raster decode")
            let board=NSPasteboard(name:.init("fictional-workbench-"+UUID().uuidString));board.clearContents();board.setData(bytes,forType:.init("public.jpeg"))
            let paste=try nativePasteFiles(board,imagesOnly:true);verify(paste.count==1 && paste[0].digest==meta.sha256,"native isolated pasteboard JPEG")
            let provider=NSItemProvider(item:bytes as NSData,typeIdentifier:UTType.jpeg.identifier),drop=try await nativeDropFile(provider,imagesOnly:true)
            verify(drop.digest==meta.sha256,"native image drop provider bytes")
            let d=NativeAttachmentDraft();d.add([file,drop]);d.remove(drop.id);verify(d.files.count==1,"native remove before upload")
            let key="native-private-"+UUID().uuidString
            guard let uploaded=await m.upload(d,scope:UploadScope(projectId:p.id,kind:"request",sourceId:"workbench:"+key)),let item=uploaded.first else{fatalError("native upload")}
            verify(item.verified && item.sha256==meta.sha256,"native padded JPEG scoped chunk finish and seal")
            guard let sealedBinding=m.state.artifactBindings?.first(where:{$0.id==item.id && $0.verified && $0.sha256==item.sha256}) else{fatalError("Native verified sealed binding missing")};let sealedBytes=try await client.privateArtifact(sealedBinding,download:true);verify(sealedBytes==bytes,"native sealed padded JPEG original byte-exact download")
            // Synthetic capture image uses its own exact sealed scope rather
            // than reusing an issue or workshop attachment binding.
            let noteDraft=NativeAttachmentDraft();noteDraft.add([file]);let noteSource=UUID().uuidString
            guard let noteFiles=await m.upload(noteDraft,scope:UploadScope(projectId:p.id,kind:"capture",sourceId:noteSource)),let noteFile=noteFiles.first else{fatalError("Native private note attachment seal failed")}
            let imageNote=await m.write("capture.create",["projectId":p.id,"sourceId":noteSource,"text":"Native image note fixture","artifactIds":[noteFile.id]])
            let imageNoteID="note:"+noteSource
            verify(imageNote && m.state.captures.first(where:{$0.id==imageNoteID})?.artifactIds==[noteFile.id],"Native capture retains private raster upload")
            let imageNoteEdit=await m.write("capture.edit",["id":imageNoteID,"noteRevision":0,"text":"Native edited image note"])
            verify(imageNoteEdit && m.state.captures.first(where:{$0.id==imageNoteID})?.artifactIds==[noteFile.id],"Native note edit preserves exact private attachment")
            let imageNoteDelete=await m.write("capture.delete",["id":imageNoteID,"noteRevision":1,"confirmDelete":true])
            verify(!imageNoteDelete && m.state.captures.first(where:{$0.id==imageNoteID})?.artifactIds==[noteFile.id],"Native note attached evidence cannot be deleted");m.showConflict=false
            let attached=await m.write("intake.request",["projectId":p.id,"channel":"workbench","sourceId":key,"text":"Fictional native attachment request","artifactIds":[item.id]])
            verify(attached && m.state.intakes?.first(where:{$0.source.sourceId==key})?.input.artifactIds==[item.id],"native issue attachment binding")
            let choice=review.options.last!.id,grades=[["optionId":option.id,"grade":"A++","notes":"Fictional highest score"],["optionId":choice,"grade":"F","notes":"Fictional independent direction"]]
            let rated=await m.write("review.workshop_rate",["id":review.id,"draftRevision":review.draftRevision ?? 0,"ratingRevision":0,"optionId":choice,"notes":"Fictional draft","ratings":grades])
            await m.refresh();verify(rated && m.state.reviews.first(where:{$0.id==review.id})?.ratingDraft?.optionId==choice,"native persisted ratings draft")
            let selected=await m.write("review.workshop_decide",["id":review.id,"draftRevision":review.draftRevision ?? 0,"ratingRevision":1,"optionId":choice,"notes":"Fictional direction","ratings":grades])
            verify(selected && m.state.reviews.first(where:{$0.id==review.id})?.decision?.grade=="F","native direction independent of grade")
            verify(nativeZoom(1.25)==1.25 && nativeZoom(0)==0.25 && nativeZoom(4)==3,"native preview zoom bounds")
            let nextId="native-iteration-"+UUID().uuidString,opts=review.options.compactMap{o in o.artifactId.map{["label":o.label,"description":o.description,"artifactId":$0]}}
            var next:[String:Any]=["projectId":p.id,"draftId":nextId,"draftRevision":0,"previousReviewId":review.id,"title":"Fictional native iteration","description":"Review history retained","options":opts,"artifactIds":[String]()]
            let created=await m.write("review.workshop_save",next)
            guard let n=m.state.reviews.first(where:{$0.draftId==nextId}) else{fatalError("native workshop iteration")}
            verify(created && n.iteration==2 && n.status=="draft" && Set(n.options.map(\.id)).isDisjoint(with:Set(review.options.map(\.id))),"native iteration retains unique visual identities")
            next["draftRevision"]=n.draftRevision ?? 1;next["title"]="Fictional native revised iteration"
            let revised=await m.write("review.workshop_save",next);await m.refresh()
            verify(revised && m.state.reviews.first(where:{$0.id==n.id})?.draftRevision==2 && m.state.reviews.first(where:{$0.id==review.id})?.decision?.optionId==choice,"native saved exact revision and previous decision")
            let published=await m.write("review.workshop_publish",["id":n.id,"draftRevision":2])
            verify(published && m.state.reviews.first(where:{$0.id==n.id})?.status=="pending","native exact saved iteration publish")
            let standalone=m.workshopRows.first(where:{$0.id==n.id})
            verify(standalone?.projectId==p.id && standalone?.status=="Awaiting Visual Direction" && standalone?.isConversation==false && m.workshopRows.first?.id==n.id,"Native unified workshop list retains newest legitimate standalone visual session")
            verify(p.guideAccess?.state=="external" && p.guideAccess?.coverage?.first?.status=="historical","native exact canonical existing Guide with historic coverage")
            verify((m.state.workshopSessions ?? []).filter{$0.projectId==p.id}.count==2,"native distinct persistent workshops decoded")
            verify(m.state.workshopProvider?.configured == false && m.state.workshopProvider?.liveAvailable == false,"native unconfigured Workshop provider has no Live mode")
            if let req=try? m.client().workshopRequest(["live"],payload:["requestId":"fictional"]){verify(req.value(forHTTPHeaderField:"Origin")==m.baseURL.trimmingCharacters(in:CharacterSet(charactersIn:"/")),"native Live request binds exact owner origin")}else{verify(false,"native Live request origin")}
            verify(m.state.workshopMessages?.contains(where:{$0.sessionId=="fixture-chat-one" && $0.role=="agent" && $0.reviewId==review.id})==true,"native real synthetic response and existing visual history")
            m.changeSection(.workshops);m.selectReview(review.id)
            if let h=m.historicalReference(review.id),let historic=try? await m.client().history(h.id){verify(m.section == .workshops && m.currentDetail == .history(h.id) && historic.entry.id==h.id && historic.options.contains(where:{$0.selected}),"native decided visual history opens exact read-only detail over Workshops")}else{verify(false,"native historical detail available")}
            m.closeDetail();m.selectReview(n.id);verify(m.section == .workshops && m.currentDetail == .workshop(n.id),"native pending visual workshop stays in current tab")
            let sid=UUID().uuidString,mid=UUID().uuidString
            let chatCreated=await m.write("workshop.create",["projectId":p.id,"sessionId":sid,"title":"Fictional Native Conversation"])
            verify(chatCreated && m.state.workshopSessions?.contains(where:{$0.id==sid})==true,"native workshop creation")
            m.selectWorkshop(sid);verify(m.section == .workshops && m.detailStack == [.workshop(n.id),.workshop(sid)],"native nested workshop conversation preserves prior visual layer")
            let sent=await m.write("workshop.message",["projectId":p.id,"sessionId":sid,"expectedRevision":1,"messageId":mid,"text":"Agree fictional native direction","artifactIds":[String]()])
            verify(sent && m.state.workshopMessages?.contains(where:{$0.sessionId==sid && $0.agreed==nil})==true,"native natural owner message without manual classification")
            nativeFixtureStep("workshop-reply",project:p.id,issue:sid);await m.refresh()
            guard let ws=m.state.workshopSessions?.first(where:{$0.id==sid}) else{fatalError("Native Workshop missing")}
            verify(ws.responseStatus=="Agent Replied" && m.state.workshopMessages?.filter({$0.sessionId==sid}).count==2,"native scoped actual reply and reload")
            let gen=await m.write("workshop.generate",["projectId":p.id,"sessionId":sid,"expectedRevision":ws.revision,"generationId":UUID().uuidString,"scope":"conversation"])
            verify(gen,"native explicit Generate Issues")
            nativeFixtureStep("workshop-generate",project:p.id,issue:sid);await m.refresh()
            guard let finished=m.state.workshopSessions?.first(where:{$0.id==sid}),let link=finished.generated.first else{fatalError("Native generated workshop draft missing")}
            verify(finished.newDiscussion==0 && (m.state.issues ?? []).contains(where:{$0.id==link.issueId && $0.status=="draft" && $0.external==nil}),"native exact draft generated with no provider write or approval")


        }catch{fatalError("native attachments: "+error.localizedDescription)}
    }else{fatalError("native workshop fixture missing")}
    if let r=m.state.pmReviews?.first(where:{$0.source.provider=="github" && !$0.evidenceOnly}),let blank=m.state.pmReviews?.first(where:{$0.source.provider=="local"}),let q=m.state.questions?.first(where:{$0.responseType=="choice"}),let textQuestion=m.state.questions?.first(where:{$0.responseType=="text"}){
        verify(r.status=="pending" && r.source.issueNumber==42 && r.source.prUrl.hasSuffix("/pull/43") && r.candidate.count==40,"native exact synthetic PM and designated PR decoded")
        verify(r.changes.count>0 && r.whatToTest.count>0 && r.checks.count>0 && !r.appUrl.isEmpty,"native structured Showcase sections")
        do{
            guard let meta=m.state.artifactBindings?.first(where:{r.artifactIds.contains($0.id) && nativeRaster($0.mime)}),let note=m.state.artifactBindings?.first(where:{r.artifactIds.contains($0.id) && nativeTextEvidence($0.mime)}) else{fatalError("PM fixture attachment")}
            let bytes=try await m.client().privateArtifact(meta,download:true);verify(nativeHash(bytes)==meta.sha256 && NSImage(data:bytes) != nil,"native PM original verified preview")
            let noteBytes=try await m.client().privateArtifact(note)
            verify((try? nativeEvidenceText(note,noteBytes))=="Fictional exact evidence text; no external action.","Native PM authenticated same-origin text attachment preview")
            let d=NativeAttachmentDraft();d.add([try nativeFile("Fictional-PM-Feedback.jpg",bytes)])
            guard let files=await m.upload(d,scope:UploadScope(projectId:r.projectId,kind:"pm_feedback",sourceId:r.issueId+":"+String(r.revision))) else{fatalError("native PM feedback upload")}
            m.changeSection(.reviews);m.selectReview(r.id)
            let feedback=await m.write("pm.decide",["projectId":r.projectId,"issueId":r.issueId,"id":r.id,"revision":r.revision,"candidate":r.candidate,"outcome":"changes_requested","grade":"A++","notes":"Fictional exact feedback","artifactIds":files.map(\.id)])
            verify(feedback && m.state.pmReviews?.first(where:{$0.id==r.id})?.decision?.mergeAuthorized==false,"native A++ request changes never approves")
            verify(m.section == .reviews && !m.detailPresented,"native actual PM feedback returns to Review Studio in place")
            nativeFixtureStep("pm-revision",project:r.projectId,issue:r.issueId);await m.refresh()
            guard let next=m.state.pmReviews?.first(where:{$0.issueId==r.issueId && $0.revision==2}) else{fatalError("native PM revision")}
            verify(next.previousId==r.id && next.source.prUrl==r.source.prUrl && next.candidate != r.candidate && next.candidate==String(repeating:"2",count:40),"native same issue and designated PR new exact head revision")
            m.changeSection(.today);m.selectReview(next.id)
            let approved=await m.write("pm.decide",["projectId":next.projectId,"issueId":next.issueId,"id":next.id,"revision":next.revision,"candidate":next.candidate,"outcome":"approved","grade":"B+","notes":"Fictional approval","artifactIds":[String]()])
            await m.refresh();verify(approved && m.state.pmReviews?.first(where:{$0.id==next.id})?.decision?.grade=="B+" && m.state.pmReviews?.first(where:{$0.id==next.id})?.decision?.productionAuthorized==false && m.state.pmReviews?.first(where:{$0.id==r.id})?.decision?.grade=="A++","native B+ approves exact PM and retains prior grade")
            verify(m.section == .today && !m.detailPresented,"native actual PM approval closes only the Command Deck detail")
            let ungraded=await m.write("pm.decide",["projectId":blank.projectId,"issueId":blank.issueId,"id":blank.id,"revision":blank.revision,"candidate":blank.candidate,"outcome":"approved","grade":"","notes":"","artifactIds":[String]()])
            verify(ungraded && m.state.pmReviews?.first(where:{$0.id==blank.id})?.decision?.grade=="" && m.state.pmReviews?.first(where:{$0.id==blank.id})?.decision?.mergeAuthorized==false,"native optional blank grade and local source has no merge authority")
            guard let audit=m.state.pmReviews?.first(where:{$0.evidenceOnly}),let manifest=audit.evidenceManifest else{fatalError("native evidence-only fixture missing")}
            verify(audit.candidate.hasPrefix("evidence:") && audit.source.prUrl.isEmpty && audit.source.checksUrl.isEmpty && audit.checks.isEmpty && manifest.worker.terminal.outcome=="succeeded" && audit.markdown.contains("No Repository Changes"),"native evidence-only candidate, source, terminal and copyable content")
            verify(PMReviewDetail(m:m,r:audit).actionable,"native evidence-only exact candidate actionable")
            verify(m.attention.first(where:{$0.targetId==audit.id})?.actionLabel=="Open Showcase","native evidence-only attention does not mislabel current candidate as stale")
            let auditAccepted=await m.write("pm.decide",["projectId":audit.projectId,"issueId":audit.issueId,"id":audit.id,"revision":audit.revision,"candidate":audit.candidate,"outcome":"approved","grade":"A","notes":"Fictional findings accepted","artifactIds":[String]()])
            await m.refresh()
            let acceptedAudit=m.state.pmReviews?.first(where:{$0.id==audit.id})
            verify(auditAccepted && acceptedAudit?.decision?.closureAuthorized==true && acceptedAudit?.decision?.mergeAuthorized==false && acceptedAudit?.decision?.productionAuthorized==false && m.state.issues?.first(where:{$0.id==audit.issueId})?.status=="open","native evidence-only approval retains open issue without merge or release")
            let answer=await m.write("question.respond",["projectId":q.projectId,"id":q.id,"optionId":q.options.first!.id,"response":"Fictional answer"])
            let free=await m.write("question.respond",["projectId":textQuestion.projectId,"id":textQuestion.id,"optionId":"","response":"Fictional text"])
            verify(answer && free && m.state.questions?.first(where:{$0.id==q.id})?.status=="answered" && m.state.questions?.first(where:{$0.id==textQuestion.id})?.response?.text=="Fictional text","native explicit choice and free-text responses")
        }catch{fatalError("native PM qualification: "+error.localizedDescription)}
    }else{fatalError("native structured review fixture missing")}
    guard let retirementProject=m.state.projects.first(where:{$0.name=="Fictional Retirement"}),let old=m.state.issues?.first(where:{$0.id==retirementProject.queueControl?.activeIssueId}),let replacement=m.state.issues?.first(where:{$0.projectId==retirementProject.id && $0.queued}),let held=retirementProject.worker,let ext=old.external else{fatalError("native retirement fixture missing")}
    verify(held.phase=="paused" && held.checkpoint?.id=="fixture-retirement-checkpoint" && old.retirement==nil,"native exact paused root and replacement decoded")
    let retirementPayload:[String:Any]=["projectId":retirementProject.id,"issueId":old.id,"draftRevision":old.draftRevision,"queueRevision":retirementProject.queueControl?.revision ?? 0,"externalId":ext.externalId,"worker":["taskId":held.taskId,"runId":held.runId,"generation":held.generation,"phase":held.phase,"checkpointId":held.checkpoint?.id ?? ""] as [String:Any],"reason":"Native fictional owner changed direction","replacementIssueId":replacement.id,"confirmRetirement":true]
    guard let retirementGuard=m.guardFor("issue.retire",retirementPayload) else{fatalError("native exact retirement action guard missing")}
    let retirementApproved=await m.write("issue.retire",retirementPayload,precondition:retirementGuard)
    verify(retirementApproved && m.state.projects.first(where:{$0.id==retirementProject.id})?.worker?.phase=="cancel_requested" && m.state.projects.first(where:{$0.id==retirementProject.id})?.queueControl?.activeIssueId==old.id,"native owner approval fences selected root until stop")
    nativeFixtureStep("retirement-complete",project:retirementProject.id,issue:old.id);await m.refresh()
    let afterRetirement=m.state.projects.first(where:{$0.id==retirementProject.id})
    verify(afterRetirement?.worker?.phase=="cancelled" && afterRetirement?.queueControl?.activeIssueId==replacement.id && m.state.issues?.first(where:{$0.id==replacement.id})?.status=="open","native scoped view selects next exact root after retirement")
    // A routine scoped view deliberately omits retired issues; explicitly read
    // owner history to verify the immutable retirement and exact replacement.
    let historyState=try! await m.client().fetchView("detail")
    let retired=historyState.issues?.first(where:{$0.id==old.id})
    verify(retired?.status=="retired" && retired?.retirement?.reason=="Native fictional owner changed direction" && retired?.retirement?.replacement?.issueId==replacement.id && historyState.projects.first(where:{$0.id==retirementProject.id})?.queueControl?.activeIssueId==replacement.id,"native retired Not Planned history and next exact root")
    print("Actual shared-contract integration verified against isolated generic fixture service.")
}
@MainActor func hiddenSmoke(_ base:String)async{
    let app=NSApplication.shared;app.setActivationPolicy(.prohibited)
    let m=WorkbenchStore();await m.configure(base,"")
    verify(m.link == .connected && !m.state.projects.isEmpty,"native hidden window connected to isolated real service")
    m.changeSection(.reviews)
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1360,height:900),styleMask:[.titled,.resizable],backing:.buffered,defer:false)
    let hosting=NSHostingView(rootView:RootView(m:m));window.contentView=hosting;hosting.layoutSubtreeIfNeeded()
    verify(!window.isVisible && hosting.bounds.width>0,"actual native hosting view layout without showing window")
    if let o=m.state.reviews.first?.options.first, !o.mediaUrl.isEmpty {
        do{let data=try await m.client().image(o.mediaUrl)
            verify(NSImage(data:data) != nil,"native API candidate image fetched and decoded")
        }catch{fatalError("media preview check: "+error.localizedDescription)}
    }
    if let fixtureWorker=m.state.projects.first(where:{$0.id=="forge" && $0.worker != nil}){
        m.changeSection(.today);m.selectProject(fixtureWorker.id);hosting.layoutSubtreeIfNeeded()
        verify(!window.isVisible && hosting.bounds.width>0 && m.section == .today && m.currentDetail == .project(fixtureWorker.id),"actual native hidden project detail over Command Deck")
        m.closeDetail()
    }
    if let p=m.state.projects.first(where:{$0.name=="Trellis"}){
        m.changeSection(.projects);m.selectProject(p.id);m.selectIssues(p.id);hosting.layoutSubtreeIfNeeded()
        verify(!window.isVisible && hosting.bounds.width>0 && m.section == .projects && m.detailStack == [.project(p.id),.issueLibrary(p.id)],"actual native hidden nested Issue Library over Projects")
        m.closeDetail();verify(m.currentDetail == .project(p.id),"actual native nested Back restores project")
    }
    if let r=m.state.reviews.first(where:{$0.mode=="workshop" && ["draft","pending"].contains($0.status)}){m.changeSection(.workshops);m.selectReview(r.id);hosting.layoutSubtreeIfNeeded();verify(!window.isVisible && hosting.bounds.width>0 && m.currentDetail == .workshop(r.id) && m.section == .workshops,"actual native hidden workshop detail")}
    if let r=m.reviewAttention.first(where:{$0.kind=="pm_testing"}){m.changeSection(.issues);m.selectReview(r.targetId);hosting.layoutSubtreeIfNeeded();verify(!window.isVisible && hosting.bounds.width>0 && m.currentDetail == .review(r.targetId) && m.section == .issues,"actual native PM Showcase over Issue Library")}
    if let q=m.reviewAttention.first(where:{$0.kind=="question"}){m.changeSection(.today);m.selectReview(q.targetId);hosting.layoutSubtreeIfNeeded();verify(!window.isVisible && hosting.bounds.width>0 && m.currentDetail == .review(q.targetId) && m.section == .today,"actual native question over Command Deck")}
    if let h=m.state.reviewHistory?.first{m.changeSection(.activity);m.selectReview(h.id);hosting.layoutSubtreeIfNeeded();verify(!window.isVisible && hosting.bounds.width>0 && m.section == .activity && m.currentDetail == .history(h.id),"actual native historical Activity detail")}
    window.contentView=nil;window.close()
}
@MainActor final class Delegate:NSObject,NSApplicationDelegate,NSWindowDelegate{
    let m=WorkbenchStore(persist:true)
    var window:NSWindow!
    var item:NSStatusItem?
    func applicationDidFinishLaunching(_ note:Notification){
        window=NSWindow(contentRect:NSRect(x:0,y:0,width:1360,height:900),styleMask:[.titled,.resizable,.closable,.miniaturizable],backing:.buffered,defer:false)
        window.title="Workbench";window.minSize=NSSize(width:1050,height:700);window.isReleasedWhenClosed=false;window.center()
        window.contentView=NSHostingView(rootView:RootView(m:m));window.delegate=self
        let status=NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        if let b=status.button{let image=NSImage(systemSymbolName:"wrench.adjustable.fill",accessibilityDescription:"Open Workbench");image?.isTemplate=true;b.image=image;b.imagePosition = .imageOnly;b.toolTip="Open Workbench";b.target=self;b.action=#selector(show)}
        item=status
        let menu=NSMenu();let app=NSMenuItem();menu.addItem(app);let sub=NSMenu();sub.addItem(withTitle:"Open Workbench",action:#selector(show),keyEquivalent:"");sub.addItem(withTitle:"Quit Workbench",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q");app.submenu=sub;NSApp.mainMenu=menu
        show();Task{await m.refresh()}
    }
    @objc func show(){window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true)}
    func applicationWillTerminate(_ note:Notification){AccessLogin.cancelAllAndWait();if let item{NSStatusBar.system.removeStatusItem(item)}}
}
@main struct Entry {
    @MainActor static func main()async{
        let args=CommandLine.arguments
        if args.contains("--self-test"){coreTests();return}
        if args.contains("--access-test"){await accessTests();return}
        if let i=args.firstIndex(of:"--render-live-proofs"),args.count>i+1{await liveProofs(args[i+1]);return}
        if let i=args.firstIndex(of:"--guide-test"),args.count>i+1{await guideNativeTest(args[i+1]);return}
        if let i=args.firstIndex(of:"--live-test"),args.count>i+1{await liveTest(args[i+1]);return}
        if let i=args.firstIndex(of:"--hidden-smoke"),args.count>i+1{await hiddenSmoke(args[i+1]);return}
        if args.contains("--render-proofs"){let a=NSApplication.shared;a.setActivationPolicy(.prohibited);proofs();return}
        let a=NSApplication.shared;let delegate=Delegate();a.delegate=delegate;a.setActivationPolicy(.regular);a.run()
    }
}
