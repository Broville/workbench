import Foundation
import AppKit
import ImageIO

struct Project:Codable,Identifiable,Equatable {let id:String;let name:String;let description:String;let status:String;let objective:String;let sourceUrl:String}
struct WorkObservation:Codable,Equatable {let effectiveStatus:String;let observedAt:String?;let expiresAt:String?;let source:String;let reporterId:String?;let reporterLabel:String?;let independentVerification:Bool}
struct Workstream:Codable,Identifiable,Equatable {let id:String;let projectId:String;let title:String;let status:String;let nextStep:String;let updatedAt:String;let evidenceUrl:String;var observation:WorkObservation?=nil;var reporterId:String?=nil;var reporterLabel:String?=nil
    func effectiveStatus(at now:Date)->String {
        guard status=="running" else{return status}
        guard observation?.effectiveStatus=="running", let expiry=(observation?.expiresAt).flatMap(Stamp.parse), now<expiry else{return "stale"}
        return "running"
    }
    var stale:Bool {effectiveStatus(at:Date())=="stale"}
    var displayStatus:String {let s=effectiveStatus(at:Date());return s=="running" || s=="verified" ? s+" (reported)" : s}
}
struct ReviewOption:Codable,Identifiable,Equatable {let id:String;let label:String;let description:String;let mediaUrl:String}
struct Decision:Codable,Equatable {let optionId:String;let grade:String;let notes:String;let createdAt:String}
struct Review:Codable,Identifiable,Equatable {let id:String;let projectId:String;let title:String;let description:String;let status:String;let options:[ReviewOption];let decision:Decision?;var reporterLabel:String?=nil}
struct Capture:Codable,Identifiable,Equatable {let id:String;let projectId:String?;let text:String;let createdAt:String}
struct Event:Codable,Identifiable,Equatable {let id:String;let projectId:String?;let type:String;let summary:String;let createdAt:String;let evidenceUrl:String;var title:String?=nil;var entityId:String?=nil;var status:String?=nil;var nextStep:String?=nil;var reporterLabel:String?=nil}
struct WorkbenchState:Codable,Equatable {
    let schemaVersion:Int;let revision:Int;let projects:[Project];let workstreams:[Workstream];let reviews:[Review];let captures:[Capture];let events:[Event]
    static let empty=WorkbenchState(schemaVersion:1,revision:0,projects:[],workstreams:[],reviews:[],captures:[],events:[])
}
enum Stamp {
    static func parse(_ s:String)->Date? {
        let f=ISO8601DateFormatter();f.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
        if let d=f.date(from:s){return d};f.formatOptions=[.withInternetDateTime];return f.date(from:s)
    }
    static func display(_ s:String)->String {guard let d=parse(s) else{return s};return d.formatted(date:.abbreviated,time:.shortened)}
}
enum APIError:LocalizedError {
    case invalidURL,invalidResponse,conflict(Int?),http(Int,String),unsupported,tooLarge
    var errorDescription:String? {switch self {
        case .invalidURL:return "Use an HTTPS base URL or an HTTP loopback address. No credentials, query, or fragment in the URL."
        case .invalidResponse:return "The Workbench service returned an invalid response."
        case .conflict(let r):return "Revision conflict" + (r.map{" (server revision \($0))"} ?? "") + ". Refresh and review changes before retrying."
        case .http(let code,let message):return "HTTP \(code): \(message)"
        case .unsupported:return "This server schema is not supported by this app."
        case .tooLarge:return "Response exceeds the local safety limit."
    }}
}
struct APIEndpoint:Equatable {
    let url:URL
    init(_ string:String)throws {
        guard var parts=URLComponents(string:string.trimmingCharacters(in:.whitespacesAndNewlines)),let scheme=parts.scheme?.lowercased(),let host=parts.host?.lowercased(),parts.user==nil,parts.password==nil,parts.query==nil,parts.fragment==nil,
              scheme=="https" || (scheme=="http" && ["127.0.0.1","localhost","::1","[::1]"].contains(host)) else{throw APIError.invalidURL}
        parts.path=parts.path.trimmingCharacters(in:CharacterSet(charactersIn:"/")).isEmpty ? "" : "/"+parts.path.trimmingCharacters(in:CharacterSet(charactersIn:"/"))
        guard let url=parts.url else{throw APIError.invalidURL};self.url=url
    }
    func endpoint(_ name:String)->URL{url.appendingPathComponent("api").appendingPathComponent(name)}
    func sameOrigin(_ other:URL)->Bool {
        func port(_ u:URL)->Int {u.port ?? (u.scheme=="https" ? 443:80)}
        return url.scheme?.lowercased()==other.scheme?.lowercased() && url.host?.lowercased()==other.host?.lowercased() && port(url)==port(other)
    }
    func media(_ value:String)->URL?{
        guard !value.isEmpty,let result=URL(string:value,relativeTo:url)?.absoluteURL,result.user==nil,result.password==nil,
              sameOrigin(result) || result.scheme?.lowercased()=="https" else{return nil}
        return result
    }
}
final class NoRedirect:NSObject,URLSessionTaskDelegate{
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping (URLRequest?)->Void){completionHandler(nil)}
}
struct APIClient {
    let base:APIEndpoint;let token:String;let session:URLSession
    init(base:APIEndpoint,token:String,session:URLSession?=nil){
        self.base=base;self.token=token
        let config=URLSessionConfiguration.ephemeral;config.httpShouldSetCookies=false;config.urlCache=nil;config.timeoutIntervalForRequest=10;config.timeoutIntervalForResource=20
        self.session=session ?? URLSession(configuration:config,delegate:NoRedirect(),delegateQueue:nil)
    }
    func request(_ url:URL,method:String="GET",body:Data?=nil,authenticated:Bool=true)->URLRequest{
        var r=URLRequest(url:url);r.httpMethod=method;r.setValue("application/json",forHTTPHeaderField:"Accept")
        if body != nil{r.setValue("application/json",forHTTPHeaderField:"Content-Type");r.httpBody=body}
        if authenticated && base.sameOrigin(url) && !token.isEmpty{
            if AccessJWT.looksValid(token){r.setValue(token,forHTTPHeaderField:"Cf-Access-Token")}
            else{r.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")}
        }
        return r
    }
    func fetch()async throws->WorkbenchState{try await decode(request(base.endpoint("state")))}
    func action(revision:Int,type:String,payload:[String:Any])async throws->WorkbenchState{
        let data=try JSONSerialization.data(withJSONObject:["revision":revision,"type":type,"payload":payload])
        return try await decode(request(base.endpoint("actions"),method:"POST",body:data))
    }
    func decode(_ r:URLRequest)async throws->WorkbenchState{
        let (data,res)=try await session.data(for:r)
        guard let h=res as? HTTPURLResponse else{throw APIError.invalidResponse}
        guard data.count<=8*1024*1024 else{throw APIError.tooLarge}
        if h.statusCode==409{let obj=try? JSONSerialization.jsonObject(with:data) as? [String:Any];throw APIError.conflict(obj?["revision"] as? Int)}
        guard (200...299).contains(h.statusCode) else{
            let obj=try? JSONSerialization.jsonObject(with:data) as? [String:Any]
            throw APIError.http(h.statusCode,String((obj?["error"] as? String ?? "Service unavailable or request rejected").prefix(160)))
        }
        let state=try JSONDecoder().decode(WorkbenchState.self,from:data)
        guard state.schemaVersion==1 else{throw APIError.unsupported}
        return state
    }
    func image(_ raw:String) async throws->Data {
        guard let url=base.media(raw) else{throw APIError.invalidURL}
        var r=request(url,authenticated:base.sameOrigin(url));r.setValue("image/*",forHTTPHeaderField:"Accept")
        let (data,res)=try await session.data(for:r)
        guard let h=res as? HTTPURLResponse,(200...299).contains(h.statusCode),h.mimeType?.lowercased().hasPrefix("image/")==true else{throw APIError.invalidResponse}
        guard data.count<=8*1024*1024 else{throw APIError.tooLarge}
        if h.mimeType?.lowercased()=="image/svg+xml" {
            guard let text=String(data:data,encoding:.utf8)?.lowercased(),text.contains("<svg"),
                  !["<!doctype","<!entity","<script","<foreignobject","<image","href=","url(","@import"].contains(where:text.contains) else{throw APIError.invalidResponse}
        }
        if let src=CGImageSourceCreateWithData(data as CFData,nil),let props=CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [CFString:Any],let w=props[kCGImagePropertyPixelWidth] as? Int,let h=props[kCGImagePropertyPixelHeight] as? Int{
            guard w>0,h>0,w<=8192,h<=8192,w*h<=32_000_000 else{throw APIError.tooLarge}
        }
        return data
    }
}
