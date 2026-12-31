import SwiftUI
import AppKit
import CryptoKit
import ImageIO
import UniformTypeIdentifiers

struct NativeUploadFile:Identifiable {
    let id=UUID()
    let name:String, mime:String, bytes:Data, digest:String
    let image:NSImage?
    var manifest:[String:Any]{["name":name,"mime":mime,"size":bytes.count,"sha256":digest]}
}
struct NativeUploadError:LocalizedError{
    let message:String
    var errorDescription:String?{message}
}
func nativeHash(_ bytes:Data)->String{SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()}
func nativeMime(_ name:String)->String?{
    ["png":"image/png","jpg":"image/jpeg","jpeg":"image/jpeg","pdf":"application/pdf","txt":"text/plain","md":"text/markdown","markdown":"text/markdown","csv":"text/csv"][(name as NSString).pathExtension.lowercased()]
}
func nativeZoom(_ value:Double)->Double{min(3,max(0.25,value))}
func nativeRaster(_ mime:String)->Bool{["image/png","image/jpeg"].contains(mime)}
func nativeTextEvidence(_ mime:String)->Bool{["text/plain","text/markdown","text/csv"].contains(mime)}
func nativeEvidenceText(_ meta:PrivateArtifactBinding,_ bytes:Data)throws->String{
    guard meta.verified,nativeTextEvidence(meta.mime),meta.size>0,meta.size<=5*1024*1024,bytes.count==meta.size,nativeHash(bytes)==meta.sha256 else{throw NativeUploadError(message:"Attachment integrity check failed")}
    guard let text=String(data:bytes,encoding:.utf8) else{throw NativeUploadError(message:"Verified attachment is not valid UTF-8")}
    return text
}
func nativeFile(_ name:String,_ bytes:Data,imagesOnly:Bool=false)throws->NativeUploadFile{
    guard let mime=nativeMime(name),!name.hasPrefix("."),!name.contains("/"),!name.contains("\\"),name.count<=180,bytes.count>0,bytes.count<=5*1024*1024 else{throw NativeUploadError(message:"Unsupported file or file exceeds 5 MiB")}
    if imagesOnly && !nativeRaster(mime){throw NativeUploadError(message:"Visual options need PNG or JPEG")}
    var image:NSImage?
    if nativeRaster(mime){
        guard let source=CGImageSourceCreateWithData(bytes as CFData,nil),let properties=CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],let w=properties[kCGImagePropertyPixelWidth] as? Int,let h=properties[kCGImagePropertyPixelHeight] as? Int,w>0,h>0,w<=8192,h<=8192,w*h<=16_777_216,let cg=CGImageSourceCreateThumbnailAtIndex(source,0,[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceThumbnailMaxPixelSize:320] as CFDictionary) else{throw NativeUploadError(message:"Invalid or oversized raster")}
        image=NSImage(cgImage:cg,size:NSSize(width:cg.width,height:cg.height))
    }
    return NativeUploadFile(name:name,mime:mime,bytes:bytes,digest:nativeHash(bytes),image:image)
}
func nativeFileURL(_ url:URL,imagesOnly:Bool=false)throws->NativeUploadFile{
    guard url.isFileURL else{throw NativeUploadError(message:"Only selected local files are supported")}
    let access=url.startAccessingSecurityScopedResource();defer{if access{url.stopAccessingSecurityScopedResource()}}
    let values=try url.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey]);guard values.isRegularFile==true,let count=values.fileSize,count>0,count<=5*1024*1024 else{throw NativeUploadError(message:"Choose a regular file no larger than 5 MiB")}
    return try nativeFile(url.lastPathComponent,Data(contentsOf:url,options:.mappedIfSafe),imagesOnly:imagesOnly)
}
func nativePasteFiles(_ pasteboard:NSPasteboard,imagesOnly:Bool=false)throws->[NativeUploadFile]{
    if let urls=pasteboard.readObjects(forClasses:[NSURL.self],options:[.urlReadingFileURLsOnly:true]) as? [URL],!urls.isEmpty{return try urls.prefix(5).map{try nativeFileURL($0,imagesOnly:imagesOnly)}}
    if let data=pasteboard.data(forType:.png){return [try nativeFile("Pasted-Image.png",data,imagesOnly:imagesOnly)]}
    let jpegType=NSPasteboard.PasteboardType("public.jpeg")
    if let data=pasteboard.data(forType:jpegType){return [try nativeFile("Pasted-Image.jpg",data,imagesOnly:imagesOnly)]}
    if let data=pasteboard.data(forType:.tiff),data.count<=20*1024*1024,let source=CGImageSourceCreateWithData(data as CFData,nil),let info=CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],let w=info[kCGImagePropertyPixelWidth] as? Int,let h=info[kCGImagePropertyPixelHeight] as? Int,w>0,h>0,w<=8192,h<=8192,w*h<=16_777_216,let rep=NSBitmapImageRep(data:data),let png=rep.representation(using:.png,properties:[:]){return [try nativeFile("Pasted-Image.png",png,imagesOnly:imagesOnly)]}
    throw NativeUploadError(message:"Clipboard contains no supported image or local file")
}
func nativeDropFile(_ provider:NSItemProvider,imagesOnly:Bool=false)async throws->NativeUploadFile{
    if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier){
        let url:URL=try await withCheckedThrowingContinuation{continuation in
            provider.loadItem(forTypeIdentifier:UTType.fileURL.identifier,options:nil){item,error in
                if let error{continuation.resume(throwing:error)}
                else if let u=item as? URL{continuation.resume(returning:u)}
                else if let d=item as? Data,let u=URL(dataRepresentation:d,relativeTo:nil){continuation.resume(returning:u)}
                else{continuation.resume(throwing:NativeUploadError(message:"Unsupported dropped file"))}
            }
        };return try nativeFileURL(url,imagesOnly:imagesOnly)
    }
    for type in [UTType.png,UTType.jpeg] where provider.hasItemConformingToTypeIdentifier(type.identifier){
        let data:Data=try await withCheckedThrowingContinuation{continuation in provider.loadDataRepresentation(forTypeIdentifier:type.identifier){data,error in if let data{continuation.resume(returning:data)}else{continuation.resume(throwing:error ?? NativeUploadError(message:"Cannot read dropped image"))}}}
        return try nativeFile(type == .png ? "Dropped-Image.png":"Dropped-Image.jpg",data,imagesOnly:imagesOnly)
    }
    throw NativeUploadError(message:"Unsupported drop")
}
struct UploadScope:Codable,Equatable{
    let projectId:String,kind:String,sourceId:String
    var payload:[String:String]{["projectId":projectId,"kind":kind,"sourceId":sourceId]}
}
struct UploadFileReceipt:Codable,Equatable,Identifiable{
    let id:String,name:String,mime:String,size:Int,sha256:String,verified:Bool,chunks:Int,received:[Int]
    let width:Int?,height:Int?
}
struct UploadSetReceipt:Codable,Equatable{
    let id:String,scope:UploadScope,digest:String,state:String,files:[UploadFileReceipt]
}
extension APIClient {
    func attachment(_ op:String,_ body:[String:Any])async throws->[String:Any]{
        try base.requireNativeSupport()
        var r=request(base.endpoint("attachments").appendingPathComponent(op),method:"POST",body:try JSONSerialization.data(withJSONObject:body))
        r.timeoutInterval=30
        let (data,res)=try await session.data(for:r);guard data.count<1024*1024,let h=res as? HTTPURLResponse,let j=try JSONSerialization.jsonObject(with:data) as? [String:Any] else{throw APIError.invalidResponse}
        guard (200...299).contains(h.statusCode) else{throw APIError.http(h.statusCode,j["error"] as? String ?? "Attachment request failed")};return j
    }
    func attachmentSet(_ op:String,_ body:[String:Any])async throws->UploadSetReceipt{
        let j=try await attachment(op,body);return try JSONDecoder().decode(UploadSetReceipt.self,from:JSONSerialization.data(withJSONObject:j))
    }
    func privateArtifact(_ meta:PrivateArtifactBinding,download:Bool=false)async throws->Data{
        try base.requireNativeSupport()
        var parts=URLComponents(url:base.endpoint("attachments").appendingPathComponent("files").appendingPathComponent(meta.id),resolvingAgainstBaseURL:false)!
        if download{parts.queryItems=[URLQueryItem(name:"download",value:"1")]}
        guard let u=parts.url,base.sameOrigin(u) else{throw APIError.invalidURL}
        let (data,response)=try await session.data(for:request(u));guard let http=response as? HTTPURLResponse,(200...299).contains(http.statusCode),data.count==meta.size,data.count<=5*1024*1024,nativeHash(data)==meta.sha256 else{throw NativeUploadError(message:"Attachment download integrity check failed")}
        return data
    }
}
@MainActor final class NativeAttachmentDraft:ObservableObject{
    @Published var files:[NativeUploadFile]=[]
    @Published var message=""
    @Published var started=false
    @Published var busy=false
    private var key=UUID().uuidString
    private var scope:UploadScope?
    private var set:UploadSetReceipt?
    private var sealed:[UploadFileReceipt]?
    func add(_ values:[NativeUploadFile]){
        guard !started && !busy else{return};for f in values{guard files.count<5,files.reduce(0,{$0+$1.bytes.count})+f.bytes.count<=20*1024*1024 else{message="Maximum five files and 20 MiB total";return};files.append(f)}
        message=""
    }
    func resetAfterSave(){guard !busy else{return};files=[];message="";started=false;key=UUID().uuidString;scope=nil;set=nil;sealed=nil}
    func remove(_ id:UUID){if !started && !busy{files.removeAll{$0.id==id}}}
    func seal(_ client:APIClient,_ input:UploadScope)async throws->[UploadFileReceipt]{
        if let scope,scope != input{throw NativeUploadError(message:"Source changed; cancel staged upload first")}
        if let sealed{return sealed};if files.isEmpty{return []}
        scope=input;started=true;busy=true;defer{busy=false}
        do{
            message="Preparing private upload…";let prepared=try await client.attachmentSet("prepare",["key":key,"scope":input.payload,"files":files.map(\.manifest)]);set=prepared
            for (n,f) in prepared.files.enumerated(){let bytes=files[n].bytes
                for part in 0..<f.chunks where !f.received.contains(part){
                    let start=part*46080,end=min(start+46080,bytes.count);message="Uploading \(n+1)/\(files.count) · Chunk \(part+1)/\(f.chunks)"
                    _=try await client.attachment("chunk",["setId":prepared.id,"fileId":f.id,"index":part,"base64":bytes.subdata(in:start..<end).base64EncodedString()])
                }
                if !f.verified{_=try await client.attachment("finish",["setId":prepared.id,"fileId":f.id])}
            }
            let result=try await client.attachmentSet("seal",["setId":prepared.id,"digest":prepared.digest]);guard result.state=="sealed",result.files.allSatisfy({$0.verified}) else{throw NativeUploadError(message:"Attachment seal incomplete")};sealed=result.files;message="All attachments verified and sealed";return result.files
        }catch{message=error.localizedDescription+" · Retry same upload or cancel";throw error}
    }
    func abandon(_ client:APIClient)async{
        guard started,!busy,sealed==nil,let scope else{return};busy=true;defer{busy=false}
        do{let prepared:UploadSetReceipt;if let set{prepared=set}else{prepared=try await client.attachmentSet("prepare",["key":key,"scope":scope.payload,"files":files.map(\.manifest)])};_=try await client.attachment("abandon",["setId":prepared.id]);set=nil;self.scope=nil;key=UUID().uuidString;started=false;message="Staged upload canceled; local selections retained"}catch{message=error.localizedDescription}
    }
}
struct NativeAttachmentPicker:View{
    @ObservedObject var m:WorkbenchStore
    @ObservedObject var draft:NativeAttachmentDraft
    var imagesOnly=false
    var title="Attachments (Optional)"
    var noteRaster=false
    @State private var showing=false
    @State private var targeted=false
    var types:[UTType]{imagesOnly ? [.png,.jpeg]:[.png,.jpeg,.pdf,.plainText,.commaSeparatedText,UTType(filenameExtension:"md") ?? .plainText]}
    var body:some View{VStack(alignment:.leading,spacing:7){
        Text(title).font(.system(size:13,weight:.semibold))
        HStack{if noteRaster{NoteIconAction(title:"Choose Files",name:"paperclip",disabled:draft.started || draft.busy || !m.writable){showing=true}}else{ButtonP(title:"Choose Files",icon:"paperclip",disabled:draft.started || draft.busy || !m.writable){showing=true}}
            ButtonP(title:"Paste",disabled:draft.started || draft.busy || !m.writable){do{draft.add(try nativePasteFiles(.general,imagesOnly:imagesOnly))}catch{draft.message=error.localizedDescription}}
            Text("Drop files here").caption();Spacer()}.padding(7).overlay(RoundedRectangle(cornerRadius:6).strokeBorder(targeted ? P.accent:P.stroke,style:StrokeStyle(lineWidth:1,dash:[4,3])))
            .onDrop(of:[UTType.fileURL,UTType.png,UTType.jpeg],isTargeted:$targeted){providers in guard !draft.started,!draft.busy,m.writable else{return false};Task{for provider in providers.prefix(5){do{draft.add([try await nativeDropFile(provider,imagesOnly:imagesOnly)])}catch{draft.message=error.localizedDescription}}};return true}
        ForEach(draft.files){f in HStack{if let image=f.image{Image(nsImage:image).resizable().scaledToFit().frame(width:56,height:42)};VStack(alignment:.leading){Text(f.name).small().lineLimit(1);Text("\(max(1,f.bytes.count/1024)) KiB").caption()};Spacer();ButtonP(title:"Remove",disabled:draft.started || draft.busy){draft.remove(f.id)}}}
        if !draft.message.isEmpty{Text(draft.message).caption().fixedSize(horizontal:false,vertical:true)}
        if draft.started && !draft.message.contains("sealed"){ButtonP(title:"Cancel Staged Upload",disabled:draft.busy){Task{if let c=try? m.client(){await draft.abandon(c)}}}}
        Text("5 files · 5 MiB each · 20 MiB total · Private").caption()
    }.fileImporter(isPresented:$showing,allowedContentTypes:types,allowsMultipleSelection:true){result in do{let urls=try result.get();for url in urls.prefix(5){draft.add([try nativeFileURL(url,imagesOnly:imagesOnly)])}}catch{draft.message=error.localizedDescription}}}
}
@MainActor private func savePrivateAttachment(_ m:WorkbenchStore,_ meta:PrivateArtifactBinding)async throws ->Bool{
    let data=try await m.client().privateArtifact(meta,download:true),panel=NSSavePanel()
    panel.nameFieldStringValue=meta.name;panel.canCreateDirectories=true
    guard panel.runModal() == .OK,let url=panel.url else{return false}
    try data.write(to:url,options:.atomic);return true
}
struct AttachmentThumbnail:View{
    @ObservedObject var m:WorkbenchStore
    let meta:PrivateArtifactBinding
    var large=false
    var noteRaster=false
    @State var image:NSImage?
    @State var detail=false
    @State var message=""
    var available:Bool{!m.fixture && m.link == .connected}
    @ViewBuilder var thumbnail:some View{
        Button{detail=true}label:{
            if let image{Image(nsImage:image).resizable().scaledToFit().frame(minHeight:large ? 130:44,maxHeight:large ? 220:54).frame(maxWidth:large ? .infinity:82)}
            else if noteRaster{NavigationRaster(name:"action-paperclip").frame(width:82,height:54)}else{Image(systemName:"photo").frame(width:82,height:54)}
        }.buttonStyle(.plain).disabled(!available).accessibilityLabel("Preview "+meta.name).help("Preview "+meta.name)
    }
    var body:some View{VStack(alignment:.leading){
        if large && nativeRaster(meta.mime){thumbnail}
        HStack{if !large && nativeRaster(meta.mime){thumbnail}
            if !nativeRaster(meta.mime){
                Button{detail=true}label:{Image(systemName:"doc.text").frame(width:44,height:44)}.buttonStyle(.plain).disabled(!available).accessibilityLabel("Preview "+meta.name).help("Preview "+meta.name)
            }
            VStack(alignment:.leading){Text(meta.name).small().lineLimit(2);Text("\(max(1,meta.size/1024)) KiB").caption()};Spacer()
            Button{Task{do{if try await savePrivateAttachment(m,meta){message="Downloaded"}}catch{message=error.localizedDescription}}}label:{Group{if noteRaster{NavigationRaster(name:"action-download")}else{Image(systemName:"arrow.down.to.line")}}.frame(width:44,height:44)}.buttonStyle(.plain).disabled(!available).accessibilityLabel("Download "+meta.name).help("Download "+meta.name)
        }
        if !message.isEmpty{Text(message).caption()}
    }.task(id:meta.id){if nativeRaster(meta.mime),!m.fixture,let c=try? m.client(),let bytes=try? await c.privateArtifact(meta){image=NSImage(data:bytes)}}.sheet(isPresented:$detail){AttachmentPreviewSheet(m:m,meta:meta)}}
}
struct PrivateAttachmentList:View{
    @ObservedObject var m:WorkbenchStore
    let ids:[String]
    var body:some View{if !ids.isEmpty{VStack(alignment:.leading,spacing:7){Text("Private Attachments").font(.system(size:14,weight:.semibold));ForEach(Array(Set(ids)).sorted(),id:\.self){id in if let meta=m.state.artifactBindings?.first(where:{$0.id==id && $0.verified}){AttachmentThumbnail(m:m,meta:meta)}else{Text("Legacy metadata reference: "+id).caption()}}}}}
}
struct AttachmentPreviewSheet:View{
    @ObservedObject var m:WorkbenchStore
    let meta:PrivateArtifactBinding
    @Environment(\.dismiss) var dismiss
    @State var image:NSImage?
    @State var evidenceText:String?
    @State var zoom=1.0
    @State var message=""
    var body:some View{VStack(alignment:.leading,spacing:12){
        HStack{Text(meta.name).font(.system(size:19,weight:.semibold));Spacer();ButtonP(title:"Close"){dismiss()}}
        if let image{HStack{ButtonP(title:"Zoom Out"){zoom=nativeZoom(zoom-0.25)};Slider(value:$zoom,in:0.25...3,step:0.25).accessibilityLabel("Image Zoom");Text("\(Int(zoom*100))%").caption();ButtonP(title:"Zoom In"){zoom=nativeZoom(zoom+0.25)};ButtonP(title:"Reset"){zoom=1}}
            ScrollView([.horizontal,.vertical]){Image(nsImage:image).resizable().scaledToFit().frame(width:620*zoom).gesture(MagnificationGesture().onEnded{v in zoom=nativeZoom(zoom*Double(v))})}.frame(height:390)
        }
        if let evidenceText{
            ScrollView([.horizontal,.vertical]){Text(verbatim:evidenceText).font(.system(.body,design:.monospaced)).textSelection(.enabled).frame(maxWidth:.infinity,alignment:.leading).padding(10)}.frame(height:390)
        }else if !nativeRaster(meta.mime) && !nativeTextEvidence(meta.mime){
            Text(meta.mime=="application/pdf" ? "PDF preview is not available in this viewer. Download the verified original if needed.":"This format is not safely rendered in Workbench. Download the verified original if needed.").small()
        }
        Text(meta.mime+" · "+String(meta.size)+" Bytes · Verified Original").caption()
        Text(message).caption()
        Button{Task{await download()}}label:{Image(systemName:"arrow.down.to.line").frame(width:44,height:44)}.buttonStyle(.plain).disabled(m.link != .connected).accessibilityLabel("Download "+meta.name).help("Download "+meta.name)
    }.padding(22).frame(width:720).background(P.side).task{
        if nativeRaster(meta.mime) || nativeTextEvidence(meta.mime){
            message="Loading Verified Evidence…"
            do{
                let bytes=try await m.client().privateArtifact(meta)
                if nativeRaster(meta.mime){image=NSImage(data:bytes)}else{evidenceText=try nativeEvidenceText(meta,bytes)}
                message=""
            }catch{message=error.localizedDescription}
        }
    }}
    func download()async{do{if try await savePrivateAttachment(m,meta){message="Downloaded"}}catch{message=error.localizedDescription}}
}
