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

    private struct PlannedRow:Identifiable{
        let project:Project
        let plan:PlannedBatch
        var id:String{project.id+":"+plan.id}
    }

    var issues:[ManagedIssue]{
        let label=m.statusLabel(key)
        return (m.state.issues ?? []).filter{issue in
            issue.batchRootId==nil && issue.plannedBatchId==nil && m.issueLabel(issue)==label
        }
    }

    private var plannedRows:[PlannedRow]{
        var result:[PlannedRow]=[]
        for project in m.state.projects{
            for plan in project.batchAvailability?.plannedBatches ?? []{
                let status=plan.blockedReason==nil ? "queued":"blocked"
                if status==key{result.append(PlannedRow(project:project,plan:plan))}
            }
        }
        return result
    }

    var body:some View{
        FlowScroll{content}
    }

    private var content:some View{
        VStack(alignment:.leading,spacing:12){
            Text(m.statusLabel(key)).font(.headline)
            ForEach(issues){issue in issueRow(issue)}
            ForEach(plannedRows){row in plannedRow(row)}
            if issues.isEmpty && plannedRows.isEmpty{Text("No Current Issue Records").small()}
        }.padding(24)
    }

    private func issueRow(_ issue:ManagedIssue)->some View{
        let projectName=m.projectName(issue.projectId)
        return Card{
            HStack{
                VStack(alignment:.leading,spacing:4){
                    Text(issue.title).font(.headline)
                    Text(projectName).small()
                }
                Spacer()
                ButtonP(title:"Open Issue"){m.selectIssue(issue.id,projectId:issue.projectId)}
                    .restoreDetailFocus(m,issue.id)
            }
        }
    }

    private func plannedRow(_ row:PlannedRow)->some View{
        let project=row.project
        let title="Planned Batch · "+String(row.plan.issueIds.count)+" Issues"
        return Card{
            HStack{
                VStack(alignment:.leading,spacing:4){
                    Text(title).font(.headline)
                    Text(project.name).small()
                }
                Spacer()
                ButtonP(title:"Issue Library"){m.selectIssues(project.id)}
                    .restoreDetailFocus(m,project.id)
            }
        }
    }
}
