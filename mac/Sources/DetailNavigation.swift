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
    var body:some View{FlowScroll{VStack(alignment:.leading,spacing:12){
        Text(m.statusLabel(key)).font(.headline)
        ForEach(m.statusUnits(key)){item in CommandStatusRow(m:m,item:item)}
        if m.statusUnits(key).isEmpty{Text("No Current Issue Records").small()}
    }.padding(24)}}
}
struct CommandStatusRow:View{
    @ObservedObject var m:WorkbenchStore
    let item:CommandStatusUnit
    var body:some View{Card{VStack(alignment:.leading,spacing:5){
        Text(m.projectName(item.projectId)).small()
        HStack{Text(item.title).font(.headline);Spacer();Badge(value:m.statusLabel(m.unitKey(item)))}
        if !m.unitReason(item).isEmpty{Text(m.unitReason(item)).caption().fixedSize(horizontal:false,vertical:true)}
        if item.kind == "planned_batch"{
            Text(item.issueIds.map{id in m.state.issues?.first(where:{$0.id==id})?.title ?? "Retained member"}.joined(separator:" · ")).caption().fixedSize(horizontal:false,vertical:true)
            ButtonP(title:"Issue Library"){m.selectIssues(item.projectId)}.restoreDetailFocus(m,item.projectId)
        }else{ButtonP(title:"Open Issue"){m.selectIssue(item.id,projectId:item.projectId)}.restoreDetailFocus(m,item.id)}
    }.frame(maxWidth:.infinity,alignment:.leading)}}
}
