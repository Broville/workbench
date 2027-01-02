import Foundation
import CryptoKit
import AppKit
import ImageIO

struct ProjectIdentity:Codable,Equatable {let provider:String;let externalId:String}
struct SourceReceipt:Codable,Equatable {let sourceUrl:String;let identity:ProjectIdentity;let evidenceUrl:String;let observedAt:String;let provenance:String}
struct ProjectLifecycle:Codable,Equatable {let lane:String;let reason:String;let needsOwner:Bool;let activeWorker:Bool;let leaseExpired:Bool;let shelfPending:Bool;let observedAt:String;var releaseLabel:String?=nil}
struct WorkerCheckpoint:Codable,Equatable {let id:String;let evidenceUrl:String;let observedAt:String;let recordedAt:String}
struct WorkerTerminal:Codable,Equatable {let outcome:String;let evidenceUrl:String;let summary:String;let observedAt:String;let recordedAt:String;let seq:Int}
struct WorkerHold:Codable,Equatable {let reason:String;let resumeCondition:String;let checkpointId:String;let observedAt:String;let recordedAt:String;let source:String;let requiresOwnerResume:Bool?}
struct WorkerRecord:Codable,Equatable {let taskId:String;let runId:String;let generation:Int;let workstreamId:String;let reporterId:String;let reporterLabel:String;let phase:String;let startedAt:String;let lastSeq:Int;let lastObservedAt:String;let lastSummary:String;let leaseExpiresAt:String?;let lastHeartbeatAt:String?;let checkpoint:WorkerCheckpoint?;let terminal:WorkerTerminal?;let evidenceUrl:String?;let hold:WorkerHold?}
struct WorkerStreamBinding:Codable,Equatable {let taskId:String;let runId:String;let generation:Int;let retained:Bool;let phase:String;let leaseExpiresAt:String?}
struct OwnerSummary:Codable,Equatable{let summary:String;let whatToTest:[String];let limitations:[String];var draftRevision:Int?=nil;var revision:Int?=nil;var candidate:String?=nil}
struct PresentationStatus:Codable,Equatable {let key:String;let label:String;let tone:String;var reason:String?=nil}
enum ProjectLanes {
    static let order=["needs_review","working","verifying","queued","deploying","blocked","on_hold","idle","shelved"]
    static let legacy=["needs_me":"needs_review","actively_working":"working","verification_pending":"verifying","waiting":"queued","releasing":"deploying","completed":"idle","on_hold":"on_hold","shelved":"shelved"]
    static let fallback=["needs_review":"Needs Review","working":"Working","verifying":"Verifying","queued":"Queued","deploying":"Deploying","blocked":"Blocked","on_hold":"On Hold","idle":"Idle","shelved":"Shelved","closed":"Closed","canceled":"Canceled"]
    static func label(_ lane:String)->String{fallback[legacy[lane] ?? lane] ?? "Verifying"}
}
struct QueueRecommendation:Codable,Equatable {let issueIds:[String];let reason:String;let queueRevision:Int}
struct RelatedBatch:Codable,Equatable {let id:String;let rootIssueId:String;let issueIds:[String];let reason:String;var autoBatchEvidence:AutoBatchEvidence?=nil}
struct AutoBatchSource:Codable,Equatable {let repositoryId:String;let commit:String;let tree:String;let evidenceUrl:String}
struct AutoBatchExcluded:Codable,Equatable {let issueId:String;let reason:String}
struct AutoBatchEvidence:Codable,Equatable {let source:AutoBatchSource;let releasePath:String;let integratedTests:[String];let excluded:[AutoBatchExcluded];let observedAt:String}
struct PlannedBatch:Codable,Identifiable,Equatable {let id:String;let issueIds:[String];let reason:String;var eligibleIssueIds:[String]?=nil;var blockedReason:String?=nil;var autoBatchEvidence:AutoBatchEvidence?=nil}
struct BatchAvailability:Codable,Equatable {let queueRevision:Int;let eligibleIssueIds:[String];let available:Bool;let splitAvailable:Bool;let reason:String;var plannedEligibleIssueIds:[String]?=nil;var plannedAvailable:Bool?=nil;var plannedBatches:[PlannedBatch]?=nil;var groupEligibleIssueIds:[String]?=nil;var groupAvailable:Bool?=nil}
struct QueueControl:Codable,Equatable {let revision:Int;let autoImplementation:Bool;let autoOrder:Bool;let activeIssueId:String?;let activeWorkstreamId:String?;let pendingDrafts:Int?;let verificationPending:Bool?;let queuedCount:Int?;let recommendation:QueueRecommendation?;var activeBatch:RelatedBatch?=nil;var retiringIssueId:String?=nil;var plannedBatches:[PlannedBatch]?=nil;var autoBatch:Bool?=nil}
struct IntakeSource:Codable,Equatable {let channel:String;let sourceId:String;let authority:String;let receivedAt:String}
struct IntakeInput:Codable,Equatable {let text:String;let artifactIds:[String]}
struct IntakeAgreement:Codable,Equatable {let status:String;let authority:String;let agreedAt:String;var refinedAt:String?=nil}
struct IntakeRecord:Codable,Equatable,Identifiable {let id:String;let projectId:String;let source:IntakeSource;let input:IntakeInput;let createdAt:String;var agreement:IntakeAgreement?=nil}
struct IssueApproval:Codable,Equatable {let draftRevision:Int;let approvedAt:String}
struct IssueReceipt:Codable,Equatable {let observedAt:String;let source:String;let evidenceUrl:String?}
struct NoCodeSource:Codable,Equatable {let startRevision:String;let sourceRevision:String;let sourceUrl:String;let noSourceChanges:Bool}
struct ExternalIssue:Codable,Equatable {let provider:String;let externalId:String;let number:Int?;let url:String?;let state:String;let prUrl:String?;let checksUrl:String?;let receipt:IssueReceipt;var prHead:String?=nil;var noCode:NoCodeSource?=nil}
struct ManagedIssueTarget:Codable,Equatable{let identity:ProjectIdentity;let sourceUrl:String}
struct AdoptionEvidence:Codable,Equatable {let number:Int;let handoffUrl:String;let handoffNote:String;let external:ExternalIssue?;let observedAt:String?;let priorWork:AdoptionPriorWork?;let priorReview:AdoptionPriorReview?;let priorChecks:[AdoptionPriorCheck]?}
struct AdoptionPriorCheck:Codable,Equatable {let label:String;let candidate:String;let status:String;let required:Bool;let evidenceUrl:String}
struct AdoptionPriorWork:Codable,Equatable {let status:String;let candidate:String?;let summary:String;let evidenceUrl:String}
struct AdoptionPriorReview:Codable,Equatable {let title:String;let candidate:String;let summary:String;let evidenceUrl:String}
struct RetirementReplacement:Codable,Equatable {let issueId:String;let title:String;let externalId:String?;let url:String?}
struct IssueRetirement:Codable,Equatable {let id:String;let status:String;let reason:String;let approvedAt:String;let replacement:RetirementReplacement?}
struct ManualRecoveryApproval:Codable,Equatable {let channel:String;let sourceId:String;let approvedAt:String;let quote:String}
struct ManualRecoveryFacts:Codable,Equatable {let mergeSha:String;let deploymentId:String;let qualificationUrl:String;let releaseUrl:String;let priorApproval:ManualRecoveryApproval}
struct ManualRecoveryBinding:Codable,Equatable {let candidate:String}
struct ManualRecoveryProof:Codable,Equatable {let binding:ManualRecoveryBinding;let facts:ManualRecoveryFacts}
struct ManualRecovery:Codable,Equatable {let status:String;let proof:ManualRecoveryProof}
struct DuplicateCandidate:Codable,Equatable {let number:Int;let title:String;let url:String;let relation:String}
struct DuplicateObservation:Codable,Equatable {let outcome:String;let reason:String;let candidates:[DuplicateCandidate];let linkedIssueId:String?}
struct DuplicatePreflight:Codable,Equatable {let draft:DuplicateObservation?;let create:DuplicateObservation?}
struct ManagedIssue:Codable,Equatable,Identifiable {let id:String;let projectId:String;let requestId:String;let draftRevision:Int;let title:String;let body:String;let status:String;let queued:Bool;let position:Int?;let queuePending:Bool?;let feedback:String?;let external:ExternalIssue?;let approval:IssueApproval?;let createdAt:String;let updatedAt:String;var feedbackArtifacts:[String]?=nil;var draftArtifacts:[String]?=nil;var pmRequired:Bool?=nil;var pm:PMPointer?=nil;var target:ManagedIssueTarget?=nil;var adoption:AdoptionEvidence?=nil;var batchRootId:String?=nil;var displayId:String?=nil;var retirement:IssueRetirement?=nil;var presentationStatus:PresentationStatus?=nil;var plannedBatchId:String?=nil;var ownerSummary:OwnerSummary?=nil;var manualRecovery:ManualRecovery?=nil;var draftDeleteEligible:Bool?=nil;var duplicatePreflight:DuplicatePreflight?=nil}
struct CIRunnerRoute:Codable,Equatable {
    var github:Bool=true;var local:Bool=true;var priority:String="github";var required:Bool?=nil
    var payload:[String:Any]{var result:[String:Any]=["github":github,"local":local,"priority":priority];if let required{result["required"]=required};return result}
}
struct CICompatibility:Codable,Equatable {
    var linux=CIRunnerRoute(required:false);var macos=CIRunnerRoute(required:false);var windows=CIRunnerRoute(required:false)
    var payload:[String:Any]{["linux":linux.payload,"macos":macos.payload,"windows":windows.payload]}
}
struct CIProjectPolicy:Codable,Equatable {var revision:Int=0;var standardLinux=CIRunnerRoute();var compatibility=CICompatibility()}
struct CIAlert:Codable,Equatable{let jobKey:String;let status:String;let evidenceUrl:String}
struct CIMonitoring:Codable,Equatable{let health:String;let reason:String;let alerts:[CIAlert]}
struct ExternalGuideCoverage:Codable,Equatable {let environment:String;let release:String;let source:String;let status:String;let evidenceUrl:String}
struct ProjectGuideMigration:Codable,Equatable {let priorUrl:String;let url:String;let reportId:String;let expectedRevision:Int;let evidenceUrl:String;let reason:String}
struct ProjectGuideAccess:Codable,Equatable {let state:String;let url:String?;let reason:String;let coverage:[ExternalGuideCoverage]?;var migration:ProjectGuideMigration?=nil;var formerArchiveUrl:String?=nil}
struct Project:Codable,Identifiable,Equatable {
    let id:String;let name:String;let description:String;let status:String;let objective:String;let sourceUrl:String
    var identity:ProjectIdentity?=nil;var sourceReceipt:SourceReceipt?=nil;var lifecycle:ProjectLifecycle?=nil;var worker:WorkerRecord?=nil;var shelfRequested:Bool?=nil;var queueControl:QueueControl?=nil;var guide:GuideSummary?=nil;var guideAccess:ProjectGuideAccess?=nil;var reconciliation:[NativeAdapterObservation]?=nil;var ciPolicy:CIProjectPolicy?=nil;var batchAvailability:BatchAvailability?=nil;var ciMonitoring:CIMonitoring?=nil;var presentationStatus:PresentationStatus?=nil
    func activeWorker(at now:Date=Date(),connected:Bool=true)->Bool {
        guard connected,lifecycle?.activeWorker==true,let expiry=(worker?.leaseExpiresAt).flatMap(Stamp.parse) else{return false};return now<expiry
    }
    func lane(at now:Date=Date(),connected:Bool=true)->String {
        guard let observed=lifecycle?.lane,ProjectLanes.legacy.keys.contains(observed) else{return status=="shelved" ? "shelved":"waiting"}
        return observed=="actively_working" && !activeWorker(at:now,connected:connected) ? "verification_pending":observed
    }
    var laneLabel:String{ProjectLanes.label(lane())}
    var laneReason:String{if lane()=="verification_pending" && lifecycle?.lane=="actively_working"{return "Worker lease expired; retained ownership needs reconciliation"};return lifecycle?.reason ?? "No verified worker lease"}
}
struct WorkObservation:Codable,Equatable {let effectiveStatus:String;let observedAt:String?;let expiresAt:String?;let source:String;let reporterId:String?;let reporterLabel:String?;let independentVerification:Bool}
struct Workstream:Codable,Identifiable,Equatable {let id:String;let projectId:String;let title:String;let status:String;let nextStep:String;let updatedAt:String;let evidenceUrl:String;var observation:WorkObservation?=nil;var reporterId:String?=nil;var reporterLabel:String?=nil;var workerRun:WorkerStreamBinding?=nil;var orphanRemovalEligible:Bool?=nil;var presentationStatus:PresentationStatus?=nil
    func effectiveStatus(at now:Date)->String {
        guard status=="running" else{return status}
        guard observation?.effectiveStatus=="running", let expiry=(observation?.expiresAt).flatMap(Stamp.parse), now<expiry else{return "stale"}
        return "running"
    }
    var stale:Bool {effectiveStatus(at:Date())=="stale"}
    var displayStatus:String {let s=effectiveStatus(at:Date());return s=="stale" ? "Verifying":(presentationStatus?.label ?? ProjectLanes.label(["running":"verifying","verified":"verifying","waiting":"queued","paused":"on_hold"][s] ?? s))}
}
struct ReviewOption:Codable,Identifiable,Equatable {let id:String;let label:String;let description:String;let mediaUrl:String;var visualId:String?=nil;var artifactId:String?=nil;var width:Int?=nil;var height:Int?=nil}
struct VisualRating:Codable,Equatable {let optionId:String;var grade:String;var notes:String}
struct RatingDraft:Codable,Equatable {let ratings:[VisualRating];let optionId:String;let notes:String;let savedAt:String}
struct PrivateArtifactBinding:Codable,Equatable,Identifiable {let id:String;let name:String;let mime:String;let size:Int;let sha256:String;let width:Int?;let height:Int?;let verified:Bool}
struct Decision:Codable,Equatable {let optionId:String;let grade:String;let notes:String;let createdAt:String;var ratings:[VisualRating]?=nil}
struct Review:Codable,Identifiable,Equatable {let id:String;let projectId:String;let title:String;let description:String;let status:String;let options:[ReviewOption];let decision:Decision?;var reporterLabel:String?=nil;var mode:String?=nil;var draftId:String?=nil;var draftRevision:Int?=nil;var ratingRevision:Int?=nil;var iteration:Int?=nil;var rootReviewId:String?=nil;var previousReviewId:String?=nil;var nextReviewId:String?=nil;var artifactIds:[String]?=nil;var ratingDraft:RatingDraft?=nil;var displayId:String?=nil;var updatedAt:String?=nil;var createdAt:String?=nil}
struct Capture:Codable,Identifiable,Equatable {
    let id:String;let projectId:String?;let text:String;let createdAt:String;var channel:String?=nil;var sourceId:String?=nil;var artifactIds:[String]?=nil
    var noteRevision:Int?=nil;var noteStatus:String?=nil;var updatedAt:String?=nil;var deletedAt:String?=nil
    var effectiveRevision:Int{noteRevision ?? 0}
    var effectiveStatus:String{noteStatus ?? "active"}
}
struct Event:Codable,Identifiable,Equatable {let id:String;let projectId:String?;let type:String;let summary:String;let createdAt:String;let evidenceUrl:String;var title:String?=nil;var entityId:String?=nil;var status:String?=nil;var nextStep:String?=nil;var reporterLabel:String?=nil;var presentationStatus:PresentationStatus?=nil}
struct CommandAttention:Codable,Equatable,Identifiable{let id:String;let targetId:String;let projectId:String;let title:String;let kind:String;let actionLabel:String;let createdAt:String;var displayId:String?=nil
    var gate:String{switch kind{case "issue_draft":return "Issue Draft Approval";case "pm_testing":return "PM Testing Approval";case "question":return "Response Required";default:return "Visual Preference"}}
}
struct CommandProjectAction:Codable,Equatable{let projectId:String;let attentionCount:Int;let nextAction:CommandAttention?;let activeIssueId:String?;let activeIssueTitle:String?;let queuedCount:Int;let sourceIssue:String?;let sourcePR:String?;let sourceChecks:String?}
struct CommandProgress:Codable,Equatable,Identifiable{let id:String;let projectId:String;let projectName:String;let title:String;let working:Bool;let reason:String;let summary:String;let batchCount:Int;let sourceIssue:String?;let sourcePR:String?;let sourceChecks:String?;let reviewId:String?;var releaseLabel:String?=nil;var releaseEvidenceUrl:String?=nil;var ciLabel:String?=nil;var ciEvidenceUrl:String?=nil;var presentationStatus:PresentationStatus?=nil;var activeEvidence:Bool?=nil}
struct CommandStatusUnit:Codable,Equatable,Identifiable{let id:String;let kind:String;let projectId:String;let title:String;let issueIds:[String];let presentationStatus:PresentationStatus}
struct CommandDeckProjection:Codable,Equatable{let schemaVersion:Int;let attention:[CommandAttention];let projectActions:[CommandProjectAction];var progress:[CommandProgress]?=nil;var statusCounts:[String:Int]?=nil;var statusItems:[CommandStatusUnit]?=nil}
struct WorkshopGenerated:Codable,Equatable,Identifiable {let issueId:String;let draftRevision:Int;let decisionIds:[String];let generationId:String;let priorIssueId:String?;var id:String{generationId+":"+issueId}}
struct WorkshopGeneration:Codable,Equatable {let id:String;let status:String;let clarification:String?}
struct WorkshopProviderStatus:Codable,Equatable {let configured:Bool;let provider:String?;let model:String?;let liveAvailable:Bool;let reason:String;let codex:WorkshopCodexStatus;let disposable:Bool}
struct WorkshopCodexStatus:Codable,Equatable {let available:Bool;let reason:String}
struct WorkshopLiveResponse:Codable,Equatable {let requestId:String;let ownerMessageId:String;let status:String;let reason:String?;let messageId:String?}
struct WorkshopLiveEvent:Decodable {let type:String;let requestId:String;let text:String?;let message:String?}
struct WorkshopSession:Codable,Equatable,Identifiable {let id:String;let projectId:String;let title:String;let revision:Int;let sequence:Int;let updatedAt:String;let available:Bool;let responseStatus:String;let newDecisions:Int;let generated:[WorkshopGenerated];let generation:WorkshopGeneration?;let generationHistory:[WorkshopGeneration];var mode:String?=nil;var liveResponse:WorkshopLiveResponse?=nil;var repliedThrough:Int?=nil;var newDiscussion:Int?=nil}
struct WorkshopMessage:Codable,Equatable,Identifiable {let id:String;let projectId:String;let sessionId:String;let sequence:Int;let role:String;let text:String;let artifactIds:[String];let agreed:Bool?;let reporterLabel:String?;let createdAt:String;let reviewId:String?}
struct WorkbenchState:Codable,Equatable {
    let schemaVersion:Int;let revision:Int;let projects:[Project];let workstreams:[Workstream];let reviews:[Review];let captures:[Capture];let events:[Event];var intakes:[IntakeRecord]?=nil;var issues:[ManagedIssue]?=nil;var artifactBindings:[PrivateArtifactBinding]?=nil;var pmReviews:[PMReview]?=nil;var questions:[StructuredQuestion]?=nil;var commandDeck:CommandDeckProjection?=nil;var actionGuards:[String:String]?=nil;var statusCatalog:[String:PresentationStatus]?=nil;var workshopSessions:[WorkshopSession]?=nil;var workshopMessages:[WorkshopMessage]?=nil;var workshopProvider:WorkshopProviderStatus?=nil;var reviewHistory:[ReviewHistoryEntry]?=nil;var githubConnectionAvailable:Bool?=nil;var approvalReceiptVersion:Int?=nil;var workspaceViewVersion:Int?=nil;var view:String?=nil;var observedAt:String?=nil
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
    case invalidURL,invalidResponse,conflict(Int?,String?),http(Int,String),unsupported,tooLarge,siteBrowserOnly
    var errorDescription:String? {switch self {
        case .invalidURL:return "Use an HTTPS base URL or an HTTP loopback address. No credentials, query, or fragment in the URL."
        case .invalidResponse:return "The Workbench service returned an invalid response."
        case .conflict(let r,let detail):return (detail ?? "Revision conflict") + (r.map{" (server revision \($0))"} ?? "") + ". Refresh and review changes before retrying."
        case .http(let code,let message):return "HTTP \(code): \(message)"
        case .unsupported:return "This server schema is not supported by this app."
        case .tooLarge:return "Response exceeds the local safety limit."
        case .siteBrowserOnly:return "ChatGPT Sites currently require browser sign-in. Native owner authentication to this Site is not available. Open the existing Workbench in your browser; no native connection has been made."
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
    var isManagedChatGPTSite:Bool{url.host?.lowercased().hasSuffix(".chatgpt.site")==true || url.host?.lowercased()=="chatgpt.site"}
    var managedSiteBrowserOrigin:URL?{
        guard isManagedChatGPTSite,url.scheme?.lowercased()=="https",url.port == nil || url.port==443,
              var c=URLComponents(url:url,resolvingAgainstBaseURL:false) else{return nil}
        c.path="";c.query=nil;c.fragment=nil;return c.url
    }
    func requireNativeSupport()throws{if isManagedChatGPTSite{throw APIError.siteBrowserOnly}}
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
struct ApprovalReceipt:Codable,Equatable {
    let schemaVersion:Int;let actionId:String;let digest:String;let outcome:String;let revision:Int;let committedRevision:Int?
    func confirms(_ id:String,_ expected:String)->Bool{schemaVersion==3 && actionId==id.lowercased() && digest==expected && outcome=="committed" && (committedRevision.map{$0<=revision} ?? true)}
}
struct PendingApprovalIdentity:Equatable {let id:String;let digest:String}
func approvalReceiptDigest(type:String,payload:[String:Any],guardToken:String)throws->String {
    let bytes=try JSONSerialization.data(withJSONObject:["type":type,"payload":payload,"guardToken":guardToken],options:[.sortedKeys,.withoutEscapingSlashes]);return SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()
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
        if authenticated && !base.isManagedChatGPTSite && base.sameOrigin(url) && !token.isEmpty{
            if AccessJWT.looksValid(token){r.setValue(token,forHTTPHeaderField:"Cf-Access-Token")}
            else{r.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")}
        }
        return r
    }
    func fetch()async throws->WorkbenchState{try await decode(request(base.endpoint("state")))}
    func fetchView(_ view:String,known:WorkbenchState?=nil)async throws->WorkbenchState {
        try base.requireNativeSupport()
        var parts=URLComponents(url:base.endpoint("v3").appendingPathComponent("workspace"),resolvingAgainstBaseURL:false)
        var query=[URLQueryItem(name:"view",value:view)]
        if let known,known.view==view,let observedAt=known.observedAt{query += [URLQueryItem(name:"since",value:String(known.revision)),URLQueryItem(name:"observedAt",value:observedAt)]}
        parts?.queryItems=query;guard let url=parts?.url else{throw APIError.invalidURL}
        let (data,response)=try await session.data(for:request(url));guard let h=response as? HTTPURLResponse else{throw APIError.invalidResponse}
        if h.statusCode==404{return try await fetch()}
        guard (200...299).contains(h.statusCode) else{throw APIError.http(h.statusCode,"Workspace view unavailable")}
        guard data.count<=8*1024*1024 else{throw APIError.tooLarge}
        if let receipt=try? JSONSerialization.jsonObject(with:data) as? [String:Any],receipt["unchanged"] as? Bool==true {
            guard let known,known.view==view,receipt["schemaVersion"] as? Int==3,receipt["view"] as? String==view,receipt["revision"] as? Int==known.revision else{throw APIError.invalidResponse};return known
        }
        let state=try JSONDecoder().decode(WorkbenchState.self,from:data)
        guard state.schemaVersion==1,state.view==view else{throw APIError.unsupported};return state
    }
    func action(revision:Int,type:String,payload:[String:Any],guardToken:String?=nil,actionId:String?=nil)async throws->WorkbenchState{
        var input:[String:Any]=["revision":revision,"type":type,"payload":payload];if let guardToken,let actionId{input["guardToken"]=guardToken;input["actionId"]=actionId}
        let data=try JSONSerialization.data(withJSONObject:input)
        return try await decode(request(base.endpoint("actions"),method:"POST",body:data))
    }
    func compactApproval(revision:Int,type:String,payload:[String:Any],guardToken:String,actionId:String)async throws->ApprovalReceipt {
        let data=try JSONSerialization.data(withJSONObject:["revision":revision,"type":type,"payload":payload,"guardToken":guardToken,"actionId":actionId]);return try await decodeReceipt(request(base.endpoint("v3").appendingPathComponent("actions"),method:"POST",body:data))
    }
    func approvalReceipt(_ pending:PendingApprovalIdentity)async throws->ApprovalReceipt {
        var components=URLComponents(url:base.endpoint("v3").appendingPathComponent("action-receipts").appendingPathComponent(pending.id),resolvingAgainstBaseURL:false);components?.queryItems=[URLQueryItem(name:"digest",value:pending.digest)];guard let url=components?.url else{throw APIError.invalidURL};return try await decodeReceipt(request(url))
    }
    private func decodeReceipt(_ r:URLRequest)async throws->ApprovalReceipt {
        try base.requireNativeSupport();let (data,res)=try await session.data(for:r);guard let h=res as? HTTPURLResponse,data.count<=8192 else{throw APIError.invalidResponse};let obj=try? JSONSerialization.jsonObject(with:data) as? [String:Any];if h.statusCode==409{throw APIError.conflict(obj?["revision"] as? Int,obj?["error"] as? String)};guard (200...299).contains(h.statusCode) else{throw APIError.http(h.statusCode,"Approval receipt request unavailable")};let receipt=try JSONDecoder().decode(ApprovalReceipt.self,from:data);guard receipt.schemaVersion==3 else{throw APIError.unsupported};return receipt
    }
    func decode(_ r:URLRequest)async throws->WorkbenchState{
        try base.requireNativeSupport()
        let (data,res)=try await session.data(for:r)
        guard let h=res as? HTTPURLResponse else{throw APIError.invalidResponse}
        guard data.count<=8*1024*1024 else{throw APIError.tooLarge}
        if h.statusCode==409{let obj=try? JSONSerialization.jsonObject(with:data) as? [String:Any];throw APIError.conflict(obj?["revision"] as? Int,obj?["error"] as? String)}
        guard (200...299).contains(h.statusCode) else{
            let obj=try? JSONSerialization.jsonObject(with:data) as? [String:Any]
            throw APIError.http(h.statusCode,String((obj?["error"] as? String ?? "Service unavailable or request rejected").prefix(160)))
        }
        let state=try JSONDecoder().decode(WorkbenchState.self,from:data)
        guard state.schemaVersion==1 else{throw APIError.unsupported}
        return state
    }
    func workshopRequest(_ route:[String],payload:[String:Any])throws->URLRequest{
        try base.requireNativeSupport();var url=base.endpoint("workshop");for part in route{url.appendPathComponent(part)}
        guard var origin=URLComponents(url:base.url,resolvingAgainstBaseURL:false) else{throw APIError.invalidURL};origin.path="";origin.query=nil;origin.fragment=nil
        guard let value=origin.string else{throw APIError.invalidURL};var req=request(url,method:"POST",body:try JSONSerialization.data(withJSONObject:payload));req.setValue(value,forHTTPHeaderField:"Origin");return req
    }
    func workshopLive(_ payload:[String:Any],onEvent:@MainActor (WorkshopLiveEvent)->Void)async throws{
        var req=try workshopRequest(["live"],payload:payload);req.setValue("application/x-ndjson",forHTTPHeaderField:"Accept");req.timeoutInterval=100
        let config=URLSessionConfiguration.ephemeral;config.httpShouldSetCookies=false;config.urlCache=nil;config.timeoutIntervalForRequest=100;config.timeoutIntervalForResource=105
        let streaming=URLSession(configuration:config,delegate:NoRedirect(),delegateQueue:nil);defer{streaming.finishTasksAndInvalidate()}
        let (bytes,response)=try await streaming.bytes(for:req);guard let h=response as? HTTPURLResponse,(200...299).contains(h.statusCode) else{throw APIError.invalidResponse}
        var terminal=false,total=0;for try await line in bytes.lines{total+=line.utf8.count;guard total<=256*1024 else{throw APIError.tooLarge};if line.isEmpty{continue};let event=try JSONDecoder().decode(WorkshopLiveEvent.self,from:Data(line.utf8));guard let expected=payload["requestId"] as? String,event.requestId==expected else{throw APIError.invalidResponse};await onEvent(event);if event.type=="done" || event.type=="error"{terminal=true}}
        guard terminal else{throw APIError.invalidResponse}
    }
    func workshopCancel(_ payload:[String:Any])async throws{
        let req=try workshopRequest(["live","cancel"],payload:payload);let (_,res)=try await session.data(for:req);guard let h=res as? HTTPURLResponse,(200...299).contains(h.statusCode) else{throw APIError.invalidResponse}
    }
    func image(_ raw:String) async throws->Data {
        try base.requireNativeSupport()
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
