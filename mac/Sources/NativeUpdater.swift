import AppKit
import SwiftUI
import CryptoKit
import Darwin

/// Native client releases are independent of workspace/Site revisions. Only the
/// official repository can supply a signed manifest and its exact approved ZIP.
struct NativeRelease: Codable, Equatable {
    let schema: Int
    let version: String
    let build: Int
    let sourceCommit: String
    let pmReview: String
    let architecture: String
    let minimumOS: String
    let artifactURL: String
    let sha256: String
    let byteCount: Int
    let notes: String

    var label: String { "\(version) (\(build))" }
    static let manifestURL = URL(string:"https://github.com/Broville/workbench/releases/latest/download/workbench-native.json")!
    static let maxArtifactBytes = 256 * 1024 * 1024
    static func isHex(_ value:String,length:Int)->Bool {value.count == length && value.allSatisfy {"0123456789abcdef".contains($0)}}
    static func isVersion(_ value:String)->Bool {
        value.count <= 30 && value.split(separator:".",omittingEmptySubsequences:false).count == 3 && value.split(separator:".",omittingEmptySubsequences:false).allSatisfy{!$0.isEmpty && $0.allSatisfy{$0.isASCII && $0.isNumber}}
    }
    var expectedArtifactURL:String {"https://github.com/Broville/workbench/releases/download/native-v\(version)-\(build)/Workbench-\(architecture).zip"}
    func validate() throws {
        guard schema==1,build>0,Self.isVersion(version),Self.isHex(sourceCommit,length:40),pmReview.range(of:"^[A-Z]{3}-[0-9]{4}$",options:.regularExpression) != nil,
              ["arm64","x86_64","universal"].contains(architecture),Self.isVersion(minimumOS),Self.isHex(sha256,length:64),byteCount>0,byteCount<=Self.maxArtifactBytes,
              artifactURL==expectedArtifactURL,notes.count<=12000 else {throw NativeUpdateError.invalidManifest}
    }
    func compatible(architecture nativeArchitecture:String,os:OperatingSystemVersion)->Bool {
        let required=minimumOS.split(separator:".").compactMap{Int($0)}
        guard required.count==3,["arm64","x86_64"].contains(nativeArchitecture),architecture==nativeArchitecture || architecture=="universal" else{return false}
        return (os.majorVersion,os.minorVersion,os.patchVersion) >= (required[0],required[1],required[2])
    }
}
struct SignedNativeRelease: Codable {let payload:String;let signature:String}
struct NativeReleaseIdentity:Codable,Equatable {let build:Int;let payloadDigest:String}
struct NativeTrust {
    let key:Curve25519.Signing.PublicKey
    let team:String
    init(publicKey:String,team:String)throws {
        guard team.range(of:"^[A-Z0-9]{10}$",options:.regularExpression) != nil,let bytes=Data(base64Encoded:publicKey),bytes.count==32 else{throw NativeUpdateError.noTrust}
        self.key=try Curve25519.Signing.PublicKey(rawRepresentation:bytes);self.team=team
    }
    static func configured(bundle:Bundle = .main)->NativeTrust? {
        guard let key=bundle.object(forInfoDictionaryKey:"WorkbenchNativeReleasePublicKey") as? String,let team=bundle.object(forInfoDictionaryKey:"WorkbenchNativeReleaseTeamID") as? String else{return nil}
        return try? NativeTrust(publicKey:key,team:team)
    }
    func open(_ data:Data)throws -> (NativeRelease,NativeReleaseIdentity) {
        guard data.count<=65536,let envelope=try? JSONDecoder().decode(SignedNativeRelease.self,from:data),let payload=Data(base64Encoded:envelope.payload),let signature=Data(base64Encoded:envelope.signature),signature.count==64,key.isValidSignature(signature,for:payload) else{throw NativeUpdateError.untrustedManifest}
        let release=try JSONDecoder().decode(NativeRelease.self,from:payload);try release.validate()
        return (release,NativeReleaseIdentity(build:release.build,payloadDigest:Self.digest(payload)))
    }
    static func digest(_ bytes:Data)->String {SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()}
    static func digestFile(_ url:URL)throws ->String {
        let handle=try FileHandle(forReadingFrom:url);defer{try? handle.close()}
        var hash=SHA256()
        while let data=try handle.read(upToCount:1_048_576),!data.isEmpty {hash.update(data:data)}
        return hash.finalize().map{String(format:"%02x",$0)}.joined()
    }
    static func verifyArchive(_ file:URL,release:NativeRelease)throws {
        let count=try file.resourceValues(forKeys:[.fileSizeKey]).fileSize
        guard count==release.byteCount,try digestFile(file)==release.sha256 else{throw NativeUpdateError.badArtifact}
    }
}
enum NativeUpdateError:LocalizedError, Equatable {
    case noTrust,invalidManifest,untrustedManifest,identityConflict,unsupported,releaseUnavailable,download,downloadSize,badArtifact,invalidBundle,notWritable,noBackup,swapFailed,relaunchFailed
    var errorDescription:String? {switch self {
    case .noTrust:return "Trusted native updates are not configured for this build. No executable will be downloaded."
    case .invalidManifest:return "The native release manifest has invalid or unsupported fields."
    case .untrustedManifest:return "The native release could not be authenticated. No update will be installed."
    case .identityConflict:return "Release identity conflict: the same build number has different signed content."
    case .unsupported:return "The release does not support this Mac architecture or macOS version."
    case .releaseUnavailable:return "No official signed native release is published."
    case .download:return "The release could not be downloaded. Your installed app has not been changed."
    case .downloadSize:return "The download exceeds its verified size limit."
    case .badArtifact:return "The downloaded artifact does not match the signed release."
    case .invalidBundle:return "The app failed its trusted signature, version, architecture or macOS security checks."
    case .notWritable:return "This app cannot be safely updated in its current location without additional permissions."
    case .noBackup:return "A recoverable prior app could not be retained. Installation stopped."
    case .swapFailed:return "Atomic installation failed. The prior app has not been overwritten."
    case .relaunchFailed:return "The new app did not relaunch. The prior app was restored."
    }}
}
struct InstalledNativeRelease {
    let version:String;let build:Int;let sourceCommit:String?
    init(bundle:Bundle = .main){
        version=bundle.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "Unknown"
        build=Int(bundle.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "") ?? 0
        sourceCommit=bundle.object(forInfoDictionaryKey:"WorkbenchNativeSourceCommit") as? String
    }
    var label:String{"\(version) (\(build))"}
    static var architecture:String {
        #if arch(arm64)
        return "arm64"
        #elseif arch(x86_64)
        return "x86_64"
        #else
        return "unsupported"
        #endif
    }
    static func eligibility(release:NativeRelease,identity:NativeReleaseIdentity,currentBuild:Int,known:NativeReleaseIdentity?,architecture:String,os:OperatingSystemVersion)throws->Bool {
        // Signed identity is immutable at a given build even if a newer version
        // string, replacement binary, or an older signed replay is presented.
        if let known,known.build==identity.build,known != identity{throw NativeUpdateError.identityConflict}
        guard currentBuild>0,release.build>currentBuild else{return false}
        guard release.compatible(architecture:architecture,os:os) else{throw NativeUpdateError.unsupported}
        return true
    }
}
/// Redirects are limited to official repository downloads and the GitHub release
/// asset CDN, with no auth, cookies or workspace URL/token attached.
final class NativeReleaseRedirect:NSObject,URLSessionTaskDelegate {
    static func allowed(_ url:URL)->Bool {
        guard let c=URLComponents(url:url,resolvingAgainstBaseURL:false),c.scheme=="https",c.user==nil,c.password==nil,c.port==nil else{return false}
        if c.host=="github.com"{return c.path.hasPrefix("/Broville/workbench/releases/download/") || c.path.hasPrefix("/Broville/workbench/releases/latest/download/")}
        // GitHub can redirect from its official release download to this CDN.
        return c.host=="release-assets.githubusercontent.com"
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping(URLRequest?)->Void){
        guard let url=request.url,Self.allowed(url) else{completionHandler(nil);return}
        var clean=URLRequest(url:url);clean.timeoutInterval=30;clean.cachePolicy = .reloadIgnoringLocalCacheData;completionHandler(clean)
    }
}
struct NativeReleaseClient {
    let session:URLSession
    init(){let config=URLSessionConfiguration.ephemeral;config.timeoutIntervalForRequest=30;config.timeoutIntervalForResource=300;config.httpShouldSetCookies=false;config.httpCookieStorage=nil;config.urlCredentialStorage=nil;config.urlCache=nil;session=URLSession(configuration:config,delegate:NativeReleaseRedirect(),delegateQueue:nil)}
    private func bytes(_ url:URL,max:Int)async throws -> URLSession.AsyncBytes {
        guard NativeReleaseRedirect.allowed(url) else{throw NativeUpdateError.download}
        var request=URLRequest(url:url);request.cachePolicy = .reloadIgnoringLocalCacheData
        let (stream,response)=try await session.bytes(for:request)
        guard let http=response as? HTTPURLResponse,let final=http.url,NativeReleaseRedirect.allowed(final) else{throw NativeUpdateError.download}
        if http.statusCode==404 && url==NativeRelease.manifestURL{throw NativeUpdateError.releaseUnavailable}
        guard http.statusCode==200 else{throw NativeUpdateError.download}
        guard http.expectedContentLength<0 || http.expectedContentLength<=Int64(max) else{throw NativeUpdateError.downloadSize}
        return stream
    }
    func manifest()async throws -> Data {
        let max=65536;let stream=try await bytes(NativeRelease.manifestURL,max:max);var data=Data()
        for try await byte in stream {guard data.count<max else{throw NativeUpdateError.downloadSize};data.append(byte)}
        return data
    }
    func archive(_ release:NativeRelease,to path:URL)async throws {
        guard let url=URL(string:release.artifactURL),FileManager.default.createFile(atPath:path.path,contents:nil,attributes:[.posixPermissions:0o600]) else{throw NativeUpdateError.download}
        let stream=try await bytes(url,max:release.byteCount);let file=try FileHandle(forWritingTo:path);defer{try? file.close()}
        var count=0,buffer=Data();buffer.reserveCapacity(64*1024)
        for try await byte in stream {guard count<release.byteCount else{throw NativeUpdateError.downloadSize};count+=1;buffer.append(byte);if buffer.count>=64*1024 {try file.write(contentsOf:buffer);buffer.removeAll(keepingCapacity:true)}}
        if !buffer.isEmpty{try file.write(contentsOf:buffer)}
        guard count==release.byteCount else{throw NativeUpdateError.badArtifact}
    }
}
struct NativeInstall {
    static let fm=FileManager.default
    static func process(_ executable:String,_ args:[String],timeout:TimeInterval=45)throws {
        let p=Process(),done=DispatchSemaphore(value:0)
        p.executableURL=URL(fileURLWithPath:executable);p.arguments=args;p.standardOutput=FileHandle.nullDevice;p.standardError=FileHandle.nullDevice
        p.terminationHandler={_ in done.signal()};try p.run()
        if done.wait(timeout:.now()+timeout) == .timedOut {
            if p.isRunning {p.terminate()}
            if done.wait(timeout:.now()+1) == .timedOut,p.isRunning {Darwin.kill(p.processIdentifier,SIGKILL)}
            throw NativeUpdateError.invalidBundle
        }
        guard p.terminationStatus==0 else{throw NativeUpdateError.invalidBundle}
    }
    static func signedApp(_ app:URL,trust:NativeTrust)throws {
        let requirement="anchor apple generic and identifier \"org.workbench.native\" and certificate leaf[subject.OU] = \"\(trust.team)\""
        try process("/usr/bin/codesign",["--verify","--deep","--strict","-R",requirement,app.path])
        try process("/usr/sbin/spctl",["--assess","--type","execute",app.path])
    }
    static func candidate(_ app:URL,release:NativeRelease,trust:NativeTrust)throws {
        // Read the plist from disk: Bundle may cache the running app's old
        // metadata at the same path after an atomic swap.
        let contents=app.appendingPathComponent("Contents",isDirectory:true)
        let plist=try Data(contentsOf:contents.appendingPathComponent("Info.plist"))
        guard let info=try PropertyListSerialization.propertyList(from:plist,options:[],format:nil) as? [String:Any],info["CFBundleIdentifier"] as? String=="org.workbench.native",info["CFBundleShortVersionString"] as? String==release.version,
              info["CFBundleVersion"] as? String==String(release.build),info["WorkbenchNativeSourceCommit"] as? String==release.sourceCommit,
              info["WorkbenchNativeReleaseTeamID"] as? String==trust.team,
              let key=info["WorkbenchNativeReleasePublicKey"] as? String,let config=try? NativeTrust(publicKey:key,team:trust.team),config.key.rawRepresentation==trust.key.rawRepresentation,
              info["CFBundleExecutable"] as? String=="Workbench",let minimum=info["LSMinimumSystemVersion"] as? String else{throw NativeUpdateError.invalidBundle}
        var minimumParts=minimum.split(separator:".",omittingEmptySubsequences:false).map(String.init)
        guard minimumParts.count>=2,minimumParts.count<=3 else{throw NativeUpdateError.invalidBundle}
        while minimumParts.count<3{minimumParts.append("0")}
        guard minimumParts.joined(separator:".")==release.minimumOS else{throw NativeUpdateError.invalidBundle}
        let bin=contents.appendingPathComponent("MacOS/Workbench")
        guard release.compatible(architecture:InstalledNativeRelease.architecture,os:ProcessInfo.processInfo.operatingSystemVersion) else{throw NativeUpdateError.unsupported}
        let architectures=release.architecture=="universal" ? ["arm64","x86_64"]:[release.architecture]
        for arch in architectures {try process("/usr/bin/lipo",[bin.path,"-verify_arch",arch])}
        try signedApp(app,trust:trust)
    }
    /// Swap two sibling-volume directories atomically, never delete the prior
    /// app. The previous app is retained in the protected staging directory.
    static func atomicSwap(_ installed:URL,_ candidate:URL)throws {
        let result=installed.path.withCString{a in candidate.path.withCString{b in renameatx_np(AT_FDCWD,a,AT_FDCWD,b,UInt32(RENAME_SWAP))}}
        guard result==0 else{throw NativeUpdateError.swapFailed}
    }
    static func staging(for installed:URL)throws ->URL {
        let parent=installed.deletingLastPathComponent();let info=try installed.resourceValues(forKeys:[.isDirectoryKey,.isSymbolicLinkKey]);guard installed.pathExtension=="app",info.isDirectory==true,info.isSymbolicLink != true,fm.isWritableFile(atPath:parent.path),installed.resolvingSymlinksInPath()==installed.standardizedFileURL else{throw NativeUpdateError.notWritable}
        let path=parent.appendingPathComponent(".Workbench-update-"+UUID().uuidString,isDirectory:true)
        try fm.createDirectory(at:path,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700]);return path
    }
    static func extract(_ archive:URL,to stage:URL,release:NativeRelease,trust:NativeTrust)throws ->URL {
        // The archive is opened only AFTER the independently signed exact digest
        // has been verified. The trusted publisher must package a single app.
        try NativeTrust.verifyArchive(archive,release:release)
        let unpack=stage.appendingPathComponent("unpack",isDirectory:true);try fm.createDirectory(at:unpack,withIntermediateDirectories:false)
        try process("/usr/bin/ditto",["-x","-k",archive.path,unpack.path],timeout:120)
        let app=unpack.appendingPathComponent("Workbench.app",isDirectory:true)
        let children=try fm.contentsOfDirectory(at:unpack,includingPropertiesForKeys:[.isSymbolicLinkKey],options:[])
        guard children.contains(where:{$0.lastPathComponent=="Workbench.app"}),children.allSatisfy({["Workbench.app","__MACOSX"].contains($0.lastPathComponent)}),try app.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true else{throw NativeUpdateError.invalidBundle}
        try candidate(app,release:release,trust:trust);return app
    }
}
@MainActor final class NativeUpdater:ObservableObject {
    enum State:Equatable {case unavailable,checking,current,offline,failed,available,downloading,verifying,installing}
    @Published private(set) var state:State = .unavailable
    @Published private(set) var detail="Trusted native releases are not configured for this build."
    @Published private(set) var release:NativeRelease?
    let installed=InstalledNativeRelease()
    private var identity:NativeReleaseIdentity?
    private var lastCheck:Date?
    private let trust=NativeTrust.configured()
    private let client=NativeReleaseClient()
    private let identityKey="Workbench.NativeRelease.Identities.v1"
    private let backupKey="Workbench.NativeRelease.Rollback.v1"
    var backupPath:String?{UserDefaults.standard.string(forKey:backupKey)}
    var busy:Bool{[.checking,.downloading,.verifying,.installing].contains(state)}
    var available:Bool{state == .available && release != nil}
    var label:String {"v"+installed.label+(available ? " · Update Available":"")}
    private func retained()->[String:NativeReleaseIdentity] {guard let data=UserDefaults.standard.data(forKey:identityKey) else{return [:]};return (try? JSONDecoder().decode([String:NativeReleaseIdentity].self,from:data)) ?? [:]}
    private func retain(_ value:NativeReleaseIdentity){var known=retained();known[String(value.build)]=value;if let data=try? JSONEncoder().encode(known){UserDefaults.standard.set(data,forKey:identityKey)}}
    func check(force:Bool=false)async {
        guard !busy,force || lastCheck.map({Date().timeIntervalSince($0)>1800}) != false else{return}
        lastCheck=Date();release=nil;identity=nil
        guard let trust else{state = .unavailable;detail=NativeUpdateError.noTrust.localizedDescription;return}
        state = .checking;detail="Checking The Official Native Release"
        do {
            // An ad-hoc/local build cannot turn update checking into an
            // arbitrary signed-binary installer by modifying its own plist.
            let installedURL=Bundle.main.bundleURL
            try await Task.detached{try NativeInstall.signedApp(installedURL,trust:trust)}.value
            let (r,i)=try trust.open(await client.manifest())
            let known=retained()
            let eligible=try InstalledNativeRelease.eligibility(release:r,identity:i,currentBuild:installed.build,known:known[String(i.build)],architecture:InstalledNativeRelease.architecture,os:ProcessInfo.processInfo.operatingSystemVersion)
            if r.build < (known.values.map(\.build).max() ?? 0) {throw NativeUpdateError.identityConflict}
            if r.build==installed.build,let source=installed.sourceCommit,r.sourceCommit != source{throw NativeUpdateError.identityConflict}
            if r.build>=installed.build {retain(i)}
            if eligible {release=r;identity=i;state = .available;detail="Verified release available. Nothing has been downloaded."}
            else {state = .current;detail="No newer eligible native release is available."}
        } catch let e as URLError {state = .offline;detail=e.code == .notConnectedToInternet ? "Offline. Your installed app is unchanged.":"The official release is unavailable. Try again later."}
        catch let e as NativeUpdateError {state = [.releaseUnavailable,.unsupported].contains(e) ? .unavailable:.failed;detail=e.localizedDescription}
        catch {state = .failed;detail="The release could not be verified. No update installed."}
    }
    func update()async {
        guard available,let release,let identity,let trust else{return}
        let app=Bundle.main.bundleURL;var stage:URL?;var swapped=false;var prior:URL?;let originalBackup=backupPath
        do {
            state = .downloading;detail="Downloading Verified Release"
            // Recheck the exact offered signed identity; no silent substitution
            // if the publisher changed the offer after the owner's click.
            let (fresh,freshIdentity)=try trust.open(await client.manifest());guard fresh==release,freshIdentity==identity else{throw NativeUpdateError.identityConflict}
            try await Task.detached{try NativeInstall.signedApp(app,trust:trust)}.value
            let staging=try NativeInstall.staging(for:app);stage=staging
            let archive=staging.appendingPathComponent("Workbench.zip");try await client.archive(release,to:archive)
            state = .verifying;detail="Verifying Signature And Integrity"
            let candidate=try await Task.detached{try NativeInstall.extract(archive,to:staging,release:release,trust:trust)}.value
            // Prior app becomes the retained rollback at this exact path.
            // Do not remove the stage after a swap or a crash.
            prior=candidate;state = .installing;detail="Installing And Retaining Last Good App"
            try NativeInstall.atomicSwap(app,candidate);swapped=true
            do {
                try await Task.detached{try NativeInstall.candidate(app,release:release,trust:trust);try NativeInstall.signedApp(candidate,trust:trust)}.value
                UserDefaults.standard.set(candidate.path,forKey:backupKey)
                let config=NSWorkspace.OpenConfiguration();config.createsNewApplicationInstance=true;config.activates=true
                try await withCheckedThrowingContinuation{(continuation:CheckedContinuation<Void,Error>) in NSWorkspace.shared.openApplication(at:app,configuration:config){running,error in if let error {continuation.resume(throwing:error)}else if running != nil{continuation.resume()}else{continuation.resume(throwing:NativeUpdateError.relaunchFailed)}}}
                retain(identity);detail="Installed. Prior app retained at \(candidate.path).";NSApp.terminate(nil)
            }catch {
                do{try NativeInstall.atomicSwap(app,candidate);swapped=false;UserDefaults.standard.set(originalBackup,forKey:backupKey);throw NativeUpdateError.relaunchFailed}catch let e as NativeUpdateError where e == .relaunchFailed {throw e}catch{state = .failed;detail="Relaunch failed and automatic restore could not complete. Your prior verified app remains at \(candidate.path).";return}
            }
        }catch {
            // Only discard our own staging directory before any swap. After
            // successful rollback, retaining the isolated files is harmless.
            if !swapped,prior==nil,let stage{try? FileManager.default.removeItem(at:stage)}
            state = .failed;detail=(error as? NativeUpdateError)?.localizedDescription ?? "Update interrupted. The installed app and workspace data are unchanged."
        }
    }
}
@MainActor struct NativeUpdateControl:View {
    let enabled:Bool
    @Environment(\.proofRender) private var proof
    @StateObject private var updater=NativeUpdater()
    @State private var open=false
    var body:some View {
        Button{open=true}label:{Text(updater.label).font(.system(size:11,weight:updater.available ? .semibold:.regular)).foregroundStyle(updater.available ? P.accentText:P.muted)}.buttonStyle(.plain).accessibilityLabel(updater.label).accessibilityHint("Open Native Update Details")
            .sheet(isPresented:$open){NativeUpdatePanel(updater:updater)}
            .task{guard enabled && !proof else{return};await updater.check();while !Task.isCancelled{do{try await Task.sleep(nanoseconds:1_800_000_000_000)}catch{return};await updater.check()}}
    }
}
@MainActor struct NativeUpdatePanel:View {
    @ObservedObject var updater:NativeUpdater
    @Environment(\.dismiss) private var dismiss
    var body:some View {SheetShell(title:"Native Client Update",help:"") {
        Text("Installed: \(updater.installed.label)").font(.headline)
        if let release=updater.release {Text("Available: \(release.label)").font(.headline);Text(release.notes).small().textSelection(.enabled)}
        if updater.busy{ProgressView().controlSize(.small)}
        Text(updater.detail).small().textSelection(.enabled)
        if let backup=updater.backupPath {Text("Prior Verified App: "+backup).caption().textSelection(.enabled)}
        HStack {ButtonP(title:"Close"){dismiss()}.keyboardShortcut(.cancelAction);Spacer();ButtonP(title:"Check Again",disabled:updater.busy){Task{await updater.check(force:true)}};if updater.available{ButtonP(title:"Update",prominent:true){Task{await updater.update()}}}}
    }}
}

@MainActor func nativeUpdateCoreTests(){
    let key=Curve25519.Signing.PrivateKey(),other=Curve25519.Signing.PrivateKey()
    let trust=try! NativeTrust(publicKey:key.publicKey.rawRepresentation.base64EncodedString(),team:"FICT123456")
    let bytes=Data("synthetic signed ZIP contents".utf8),hash=NativeTrust.digest(bytes)
    let release=NativeRelease(schema:1,version:"1.0.1",build:12,sourceCommit:String(repeating:"a",count:40),pmReview:"ABC-1234",architecture:"universal",minimumOS:"14.0.0",artifactURL:"https://github.com/Broville/workbench/releases/download/native-v1.0.1-12/Workbench-universal.zip",sha256:hash,byteCount:bytes.count,notes:"Fictional release")
    let payload=try! JSONEncoder().encode(release)
    func envelope(_ privateKey:Curve25519.Signing.PrivateKey,_ data:Data)->Data {try! JSONEncoder().encode(SignedNativeRelease(payload:data.base64EncodedString(),signature:try! privateKey.signature(for:data).base64EncodedString()))}
    let verified=try! trust.open(envelope(key,payload))
    verify(verified.0==release && verified.1.build==12,"native updater authenticates exact Ed25519 manifest")
    verify((try? trust.open(envelope(other,payload)))==nil,"native updater rejects untrusted signed manifest")
    let forged=try! JSONEncoder().encode(SignedNativeRelease(payload:Data("tampered".utf8).base64EncodedString(),signature:try! key.signature(for:payload).base64EncodedString()))
    verify((try? trust.open(forged))==nil,"native updater rejects signature/payload mismatch")
    let os=OperatingSystemVersion(majorVersion:14,minorVersion:0,patchVersion:0)
    verify(try! InstalledNativeRelease.eligibility(release:release,identity:verified.1,currentBuild:11,known:nil,architecture:"arm64",os:os),"native updater recognizes newer authenticated compatible build")
    verify(!(try! InstalledNativeRelease.eligibility(release:release,identity:verified.1,currentBuild:12,known:verified.1,architecture:"arm64",os:os)),"native updater does not reinstall equal build")
    verify(!(try! InstalledNativeRelease.eligibility(release:release,identity:verified.1,currentBuild:13,known:nil,architecture:"arm64",os:os)),"native updater rejects older release")
    let differing=NativeReleaseIdentity(build:12,payloadDigest:String(repeating:"f",count:64))
    verify((try? InstalledNativeRelease.eligibility(release:release,identity:verified.1,currentBuild:11,known:differing,architecture:"arm64",os:os))==nil,"native updater rejects same build with different signed bytes")
    verify((try? InstalledNativeRelease.eligibility(release:release,identity:verified.1,currentBuild:11,known:nil,architecture:"unknown",os:os))==nil,"native updater rejects incompatible architecture")
    verify(release.compatible(architecture:"arm64",os:os) && release.compatible(architecture:"x86_64",os:os) && !release.compatible(architecture:"unsupported",os:os),"native updater universal release supports only known Mac architectures")
    let arm=NativeRelease(schema:1,version:release.version,build:release.build,sourceCommit:release.sourceCommit,pmReview:release.pmReview,architecture:"arm64",minimumOS:release.minimumOS,artifactURL:"https://github.com/Broville/workbench/releases/download/native-v1.0.1-12/Workbench-arm64.zip",sha256:release.sha256,byteCount:release.byteCount,notes:release.notes)
    verify(arm.compatible(architecture:"arm64",os:os) && !arm.compatible(architecture:"x86_64",os:os),"native updater refuses incompatible single-architecture release")
    verify((try? InstalledNativeRelease.eligibility(release:release,identity:verified.1,currentBuild:11,known:nil,architecture:"arm64",os:OperatingSystemVersion(majorVersion:13,minorVersion:0,patchVersion:0)))==nil,"native updater rejects incompatible macOS")
    verify(!NativeReleaseRedirect.allowed(URL(string:"https://github.com.evil.example/Broville/workbench/releases/download/x")!) && !NativeReleaseRedirect.allowed(URL(string:"https://github.com/other/repo/releases/download/x")!) && !NativeReleaseRedirect.allowed(URL(string:"https://user:secret@github.com/Broville/workbench/releases/download/x")!),"native updater refuses unofficial origins and credentials")
    let fixture=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent("workbench-native-update-fixture-"+UUID().uuidString,isDirectory:true)
    defer{try? FileManager.default.removeItem(at:fixture)}
    do{
        try FileManager.default.createDirectory(at:fixture,withIntermediateDirectories:false)
        let zip=fixture.appendingPathComponent("synthetic.zip");try bytes.write(to:zip)
        verify((try? NativeTrust.verifyArchive(zip,release:release)) != nil,"native updater verifies exact artifact size and digest")
        try Data(bytes.dropLast()).write(to:zip)
        verify((try? NativeTrust.verifyArchive(zip,release:release))==nil,"native updater rejects interrupted partial download")
        try Data(repeating:0,count:bytes.count).write(to:zip)
        verify((try? NativeTrust.verifyArchive(zip,release:release))==nil,"native updater rejects corrupt artifact of exact size")
        let installed=fixture.appendingPathComponent("Workbench.app",isDirectory:true);try FileManager.default.createDirectory(at:installed,withIntermediateDirectories:false)
        let stage=try NativeInstall.staging(for:installed),candidate=stage.appendingPathComponent("Workbench.app",isDirectory:true);try FileManager.default.createDirectory(at:candidate,withIntermediateDirectories:false)
        try Data("old".utf8).write(to:installed.appendingPathComponent("marker"));try Data("new".utf8).write(to:candidate.appendingPathComponent("marker"))
        verify((try? NativeInstall.signedApp(candidate,trust:trust))==nil,"native updater rejects unsigned candidate app")
        try NativeInstall.atomicSwap(installed,candidate)
        verify((try! Data(contentsOf:installed.appendingPathComponent("marker")))==Data("new".utf8) && (try! Data(contentsOf:candidate.appendingPathComponent("marker")))==Data("old".utf8),"native updater atomically replaces synthetic app and retains prior")
        try NativeInstall.atomicSwap(installed,candidate)
        verify((try! Data(contentsOf:installed.appendingPathComponent("marker")))==Data("old".utf8),"native updater rolls back synthetic swap")
    }catch{fatalError("Native updater synthetic qualification failed: "+error.localizedDescription)}
}
