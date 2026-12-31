import SwiftUI

private struct NativeDetailOriginKey:EnvironmentKey{static let defaultValue:String?=nil}
extension EnvironmentValues{
    var nativeDetailOrigin:String?{get{self[NativeDetailOriginKey.self]}set{self[NativeDetailOriginKey.self]=newValue}}
}
/// Detail links retain their origin view in the stack. After Back/Close the
/// corresponding button regains keyboard focus; resolved actionable rows use
/// the current inbox fallback in MiddlePane.
private struct DetailRestoreFocus:ViewModifier{
    @ObservedObject var m:WorkbenchStore
    let recordId:String
    @Environment(\.nativeDetailOrigin) private var layerOrigin
    @FocusState private var focused:Bool
    func body(content:Content)->some View{
        content.focused($focused).onChange(of:m.focusReturnVersion){_ in
            guard m.focusReturnOrigin==(layerOrigin ?? "tab:"+m.section.rawValue),let returned=m.focusReturnDetail else{return}
            if returned.recordID==recordId || (m.historicalReference(returned.recordID)?.recordId==recordId){focused=true}
        }
    }
}
extension View{
    func restoreDetailFocus(_ m:WorkbenchStore,_ id:String)->some View{modifier(DetailRestoreFocus(m:m,recordId:id))}
}
struct CommandAttentionDetail:View{
    @ObservedObject var m:WorkbenchStore
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:12){
            if m.attention.isEmpty{Text("No Requests Need Your Attention").small()}
            ForEach(m.attention){a in Card{HStack{
                VStack(alignment:.leading,spacing:5){Text(a.title).font(.headline);Text(a.gate+" · "+m.projectName(a.projectId)).small()}
                Spacer();ButtonP(title:a.actionLabel,prominent:true){m.openAttention(a)}.restoreDetailFocus(m,a.targetId)
            }}}
        }.padding(24)
    }}
}
struct CommandStatusDetail:View{
    @ObservedObject var m:WorkbenchStore
    let key:String
    var issues:[ManagedIssue]{(m.state.issues ?? []).filter{$0.batchRootId==nil && $0.plannedBatchId==nil && m.issueLabel($0)==m.statusLabel(key)}}
    var body:some View{FlowScroll{
        VStack(alignment:.leading,spacing:12){
            Text(m.statusLabel(key)).font(.headline)
            ForEach(issues){i in Card{HStack{
                VStack(alignment:.leading,spacing:4){Text(i.title).font(.headline);Text(m.projectName(i.projectId)).small()}
                Spacer();ButtonP(title:"Open Issue"){m.selectIssue(i.id,projectId:i.projectId)}.restoreDetailFocus(m,i.id)
            }}}
            ForEach(m.state.projects){p in
                ForEach((p.batchAvailability?.plannedBatches ?? []).filter{($0.blockedReason==nil ? "queued":"blocked")==key}){plan in Card{HStack{
                    VStack(alignment:.leading,spacing:4){Text("Planned Batch · "+String(plan.issueIds.count)+" Issues").font(.headline);Text(p.name).small()}
                    Spacer();ButtonP(title:"Issue Library"){m.selectIssues(p.id)}.restoreDetailFocus(m,p.id)
                }}}
            }
            if issues.isEmpty && !m.state.projects.contains(where:{p in (p.batchAvailability?.plannedBatches ?? []).contains(where:{($0.blockedReason==nil ? "queued":"blocked")==key})}){Text("No Current Issue Records").small()}
        }.padding(24)
    }}
}
