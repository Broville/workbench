import Foundation
import Darwin

enum AccessJWT {
    static let maxLength=16*1024
    static func looksValid(_ value:String)->Bool{
        guard value.utf8.count<=maxLength else{return false}
        let fields=value.split(separator:".",omittingEmptySubsequences:false)
        return fields.count==3 && fields.allSatisfy{!$0.isEmpty && $0.range(of:"^[A-Za-z0-9_-]+$",options:.regularExpression) != nil}
    }
    static func origin(_ base:String)throws->URL{
        let endpoint=try APIEndpoint(base)
        try endpoint.requireNativeSupport()
        guard var c=URLComponents(url:endpoint.url,resolvingAgainstBaseURL:false),c.scheme?.lowercased()=="https",let host=c.host,!host.isEmpty else{throw AccessLoginError.httpsRequired}
        c.path="";c.query=nil;c.fragment=nil
        guard let origin=c.url else{throw AccessLoginError.httpsRequired};return origin
    }
}
enum AccessLoginError:LocalizedError,Equatable{
    case httpsRequired,missingClient,startFailed,failed,invalidToken,timeout,cancelled
    var errorDescription:String?{
        switch self{
        case .httpsRequired:return "Cloudflare sign-in requires an HTTPS service URL."
        case .missingClient:return "Cloudflared was not found. Install the official client or enter an Access JWT manually."
        case .startFailed:return "Could not start cloudflared. Try the manual token field."
        case .failed:return "Cloudflare sign-in did not complete. Check the browser, then try again."
        case .invalidToken:return "Cloudflared did not return a valid session token. Try signing in again."
        case .timeout:return "Sign-in timed out. You can retry when ready."
        case .cancelled:return "Sign-in cancelled."
        }
    }
}

// Session-only token reader. Never writes stdout/stderr to disk, logs, or window text.
final class AccessLogin:@unchecked Sendable {
    private static let registryLock=NSLock()
    private static var registry:[ObjectIdentifier:AccessLogin]=[:]
    private static func register(_ helper:AccessLogin){
        registryLock.lock();registry[ObjectIdentifier(helper)]=helper;registryLock.unlock()
    }
    private static func unregister(_ helper:AccessLogin){
        registryLock.lock();registry.removeValue(forKey:ObjectIdentifier(helper));registryLock.unlock()
    }
    private static func active()->[AccessLogin]{
        registryLock.lock();defer{registryLock.unlock()};return Array(registry.values)
    }
    static func cancelAllAndWait(){
        // Called only on normal app quit. Wait for our helpers' private temp
        // cache cleanup, not any unrelated cloudflared instance or browser.
        let deadline=ProcessInfo.processInfo.systemUptime+2.0
        while ProcessInfo.processInfo.systemUptime<deadline{
            let helpers=active();if helpers.isEmpty{return}
            for helper in helpers{helper.cancel()}
            Thread.sleep(forTimeInterval:0.025)
        }
    }
    private let lock=NSLock()
    private var cancelled=false
    static let officialLocations=["/opt/homebrew/bin/cloudflared","/usr/local/bin/cloudflared"]
    static func installed()->URL? {officialLocations.first{FileManager.default.isExecutableFile(atPath:$0)}.map{URL(fileURLWithPath:$0)}}
    static func arguments(origin:URL)->[String]{["access","login","--no-verbose",origin.absoluteString]}
    func cancel(){lock.lock();cancelled=true;lock.unlock()}
    private var isCancelled:Bool{lock.lock();defer{lock.unlock()};return cancelled}
    func signIn(base:String,executable:URL?=nil,timeout:TimeInterval=180) async throws->String{
        let origin=try AccessJWT.origin(base)
        guard let executable=executable ?? Self.installed() else{throw AccessLoginError.missingClient}
        return try await withTaskCancellationHandler(operation:{
            try await withCheckedThrowingContinuation{ continuation in
                Self.register(self)
                DispatchQueue.global(qos:.userInitiated).async{
                    defer{Self.unregister(self)}
                    do{continuation.resume(returning:try self.run(executable:executable,origin:origin,timeout:timeout))}
                    catch{continuation.resume(throwing:error)}
                }
            }
        },onCancel:{self.cancel()})
    }
    private func run(executable:URL,origin:URL,timeout:TimeInterval)throws->String{
        if isCancelled{throw AccessLoginError.cancelled}
        // The official CLI caches tokens in ~/.cloudflared. Give this invocation
        // a private disposable home instead of touching any existing CLI login.
        let home=FileManager.default.temporaryDirectory.appendingPathComponent("workbench-access-"+UUID().uuidString)
        do{try FileManager.default.createDirectory(at:home,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
        catch{throw AccessLoginError.startFailed}
        defer{try? FileManager.default.removeItem(at:home)}
        let process=Process();process.executableURL=executable;process.arguments=Self.arguments(origin:origin)
        var environment=ProcessInfo.processInfo.environment
        environment["HOME"]=home.path
        for key in ["XDG_CONFIG_HOME","XDG_CACHE_HOME","XDG_DATA_HOME"]{environment[key]=home.path}
        process.environment=environment
        let pipe=Pipe()
        process.standardOutput=pipe;process.standardError=FileHandle.nullDevice;process.standardInput=FileHandle.nullDevice
        let fd=pipe.fileHandleForReading.fileDescriptor
        let flags=fcntl(fd,F_GETFL)
        guard flags>=0,fcntl(fd,F_SETFL,flags|O_NONBLOCK)>=0 else{throw AccessLoginError.startFailed}
        defer{try? pipe.fileHandleForReading.close();try? pipe.fileHandleForWriting.close()}
        do{try process.run()}catch{throw AccessLoginError.startFailed}
        try? pipe.fileHandleForWriting.close()
        var data=Data();var overflow=false
        func drain(){
            var buffer=[UInt8](repeating:0,count:4096)
            // Non-blocking drain with bounded work, including an overly chatty child.
            for _ in 0..<16{
                let n=buffer.withUnsafeMutableBytes{Darwin.read(fd,$0.baseAddress,$0.count)}
                if n<=0{break}
                if data.count+n<=AccessJWT.maxLength+16{data.append(contentsOf:buffer.prefix(n))}else{overflow=true}
            }
        }
        func endProcess(){
            guard process.isRunning else{return}
            process.terminate()
            let deadline=ProcessInfo.processInfo.systemUptime+1
            while process.isRunning && ProcessInfo.processInfo.systemUptime<deadline{Thread.sleep(forTimeInterval:0.04)}
            if process.isRunning{Darwin.kill(process.processIdentifier,SIGKILL);let killDeadline=ProcessInfo.processInfo.systemUptime+0.5;while process.isRunning && ProcessInfo.processInfo.systemUptime<killDeadline{Thread.sleep(forTimeInterval:0.025)}}
        }
        let deadline=ProcessInfo.processInfo.systemUptime+max(0.05,timeout)
        while process.isRunning{
            if isCancelled{endProcess();throw AccessLoginError.cancelled}
            if ProcessInfo.processInfo.systemUptime>=deadline{endProcess();throw AccessLoginError.timeout}
            drain()
            if overflow{endProcess();throw AccessLoginError.invalidToken}
            Thread.sleep(forTimeInterval:0.035)
        }
        drain()
        if isCancelled{throw AccessLoginError.cancelled}
        guard process.terminationStatus==0 else{throw AccessLoginError.failed}
        guard !overflow,let value=String(data:data,encoding:.utf8)?.trimmingCharacters(in:.whitespacesAndNewlines),AccessJWT.looksValid(value) else{throw AccessLoginError.invalidToken}
        return value
    }
}
