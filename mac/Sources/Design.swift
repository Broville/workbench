import SwiftUI
import AppKit

enum P {
    static let bg=Color(red:0.075,green:0.08,blue:0.095)
    static let side=Color(red:0.105,green:0.11,blue:0.127)
    static let pane=Color(red:0.09,green:0.095,blue:0.113)
    static let card=Color(red:0.133,green:0.14,blue:0.16)
    static let stroke=Color(red:0.24,green:0.25,blue:0.28)
    static let text=Color(red:0.94,green:0.94,blue:0.95)
    static let muted=Color(red:0.68,green:0.70,blue:0.74)
    static let dim=Color(red:0.53,green:0.55,blue:0.59)
    static var accent:Color{accentColor(UserDefaults.standard.string(forKey:"Workbench.accent") ?? "violet")}
    static var accentText:Color{switch UserDefaults.standard.string(forKey:"Workbench.accent") ?? "violet"{case "blue":return Color(red:217/255,green:237/255,blue:1);case "sage":return Color(red:220/255,green:245/255,blue:227/255);case "amber":return Color(red:1,green:232/255,blue:196/255);default:return Color(red:235/255,green:226/255,blue:1)}}
    static func accentColor(_ value:String)->Color{switch value{case "blue":return Color(red:159/255,green:203/255,blue:1);case "sage":return Color(red:167/255,green:209/255,blue:182/255);case "amber":return Color(red:232/255,green:198/255,blue:142/255);default:return Color(red:184/255,green:160/255,blue:1)}}
    static let green=Color(red:0.50,green:0.83,blue:0.65)
    static let amber=Color(red:0.94,green:0.72,blue:0.42)
    static let red=Color(red:0.99,green:0.49,blue:0.50)
    static func status(_ value:String)->Color {
        switch value{case "active","running","verified","complete","connected","decided":return green;case "waiting","pending","stale","queued":return amber;case "blocked","failed":return red;default:return muted}
    }
}
struct LabelCaps:View {let value:String;var body:some View{Text(value.uppercased()).font(.system(size:10,weight:.semibold,design:.monospaced)).tracking(1.05).foregroundStyle(P.dim)}}
struct Badge:View {
    let value:String;var tint:Color?=nil
    var body:some View{let color=tint ?? P.status(value);Text(value.replacingOccurrences(of:"_",with:" ").capitalized).font(.system(size:10,weight:.semibold,design:.monospaced)).foregroundStyle(color).padding(.horizontal,7).padding(.vertical,4).background(color.opacity(0.09),in:RoundedRectangle(cornerRadius:4)).overlay(RoundedRectangle(cornerRadius:4).strokeBorder(color.opacity(0.34),lineWidth:1))}
}
struct ButtonP:View {
    let title:String;var icon:String?=nil;var prominent=false;var disabled=false;let action:()->Void
    var body:some View{Button(action:action){HStack(spacing:7){if let icon {Image(systemName:icon).font(.system(size:12,weight:.semibold))};Text(title).font(.system(size:12,weight:.semibold))}.padding(.vertical,9).padding(.horizontal,12).background(prominent ? P.accent.opacity(0.21):P.card,in:RoundedRectangle(cornerRadius:6)).overlay(RoundedRectangle(cornerRadius:6).strokeBorder(prominent ? P.accent:P.stroke,lineWidth:1)).foregroundStyle(P.text)}.buttonStyle(.plain).disabled(disabled).opacity(disabled ? 0.47:1).accessibilityLabel(title)}
}
/// Compact, accessible action with original raster asset, never a system/vector glyph.
struct NoteIconAction:View {
    let title:String;let name:String;var prominent=false;var disabled=false;let action:()->Void
    var body:some View{Button(action:action){NavigationRaster(name:"action-"+name)
        .frame(width:prominent ? 48:44,height:prominent ? 48:44)
        .background(prominent ? P.stroke:P.card,in:RoundedRectangle(cornerRadius:8))
        .overlay(RoundedRectangle(cornerRadius:8).strokeBorder(prominent ? P.dim:P.stroke,lineWidth:1))
        .contentShape(Rectangle())}.buttonStyle(.plain).disabled(disabled).opacity(disabled ? 0.47:1).accessibilityLabel(title).help(title)}
}
struct Card<Content:View>:View {
    @ViewBuilder var content:()->Content
    var body:some View{content().padding(15).background(P.card,in:RoundedRectangle(cornerRadius:8)).overlay(RoundedRectangle(cornerRadius:8).strokeBorder(P.stroke,lineWidth:1))}
}
struct ProofRenderKey:EnvironmentKey{static let defaultValue=false}
extension EnvironmentValues{var proofRender:Bool{get{self[ProofRenderKey.self]}set{self[ProofRenderKey.self]=newValue}}}
struct FlowScroll<Content:View>:View {
    @Environment(\.proofRender) var proof
    @ViewBuilder var content:()->Content
    var body:some View{if proof{GeometryReader{g in content().frame(width:g.size.width).fixedSize(horizontal:false,vertical:true).frame(width:g.size.width,height:g.size.height,alignment:.top).clipped()}}else{ScrollView{content()}}}
}
struct EmptyPanel:View{
    let icon:String;let title:String;let detail:String
    var body:some View{VStack(spacing:13){Image(systemName:icon).font(.system(size:35,weight:.light)).foregroundStyle(P.accentText);Text(title).font(.system(size:22,weight:.semibold));Text(detail).font(.system(size:13)).foregroundStyle(P.muted).multilineTextAlignment(.center).frame(maxWidth:430)}.frame(maxWidth:.infinity,maxHeight:.infinity)}
}
extension View{
    func small()->some View{font(.system(size:12)).foregroundStyle(P.muted)}
    func caption()->some View{font(.system(size:11)).foregroundStyle(P.dim)}
    func dividerLine()->some View{overlay(Rectangle().fill(P.stroke).frame(height:1),alignment:.bottom)}
}
struct MapProof:View{
    let dark:Bool
    var body:some View{
        Canvas{ctx,size in
            let bg=dark ? Color(red:0.09,green:0.13,blue:0.16):Color(red:0.93,green:0.91,blue:0.84)
            let terrain=dark ? Color(red:0.15,green:0.23,blue:0.22):Color(red:0.76,green:0.79,blue:0.66)
            let routes=dark ? Color(red:0.6,green:0.73,blue:0.90):Color(red:0.39,green:0.38,blue:0.27)
            let label=dark ? Color.white:Color(red:0.2,green:0.24,blue:0.19)
            ctx.fill(Path(CGRect(origin:.zero,size:size)),with:.color(bg))
            for i in 0..<12{
                let f=CGFloat(i)
                let rect=CGRect(x:size.width*(0.06+0.04*f),y:size.height*(0.08+0.025*f),width:size.width*(0.88-0.07*f),height:size.height*(0.78-0.045*f))
                let p=Path(roundedRect:rect,cornerRadius:CGFloat(21+i*3))
                ctx.stroke(p,with:.color(terrain.opacity(0.8)),lineWidth:0.9)
            }
            func path(_ points:[CGPoint],_ color:Color,_ width:CGFloat){var p=Path();p.addLines(points.map{CGPoint(x:$0.x*size.width,y:$0.y*size.height)});ctx.stroke(p,with:.color(color),style:StrokeStyle(lineWidth:width,lineCap:.round,lineJoin:.round))}
            path([CGPoint(x:0,y:0.7),CGPoint(x:0.2,y:0.58),CGPoint(x:0.34,y:0.64),CGPoint(x:0.5,y:0.4),CGPoint(x:0.7,y:0.42),CGPoint(x:0.84,y:0.25),CGPoint(x:1,y:0.3)],routes,2.5)
            path([CGPoint(x:0.28,y:0),CGPoint(x:0.36,y:0.25),CGPoint(x:0.34,y:0.64),CGPoint(x:0.63,y:0.77),CGPoint(x:0.74,y:1)],routes.opacity(0.65),1.2)
            let dot=dark ? P.accentText:Color(red:0.38,green:0.22,blue:0.12)
            for (x,y,name) in [(0.34,0.64,"West Station"),(0.7,0.42,"North Ridge"),(0.5,0.4,"Crossing")] {
                ctx.fill(Path(ellipseIn:CGRect(x:size.width*x-4,y:size.height*y-4,width:8,height:8)),with:.color(dot))
                ctx.draw(Text(name).font(.system(size:9,weight:.semibold)).foregroundStyle(label),at:CGPoint(x:size.width*x+4,y:size.height*y-12),anchor:.leading)
            }
            ctx.draw(Text("ATLAS / FIELD MAP").font(.system(size:10,weight:.semibold,design:.monospaced)).foregroundStyle(label),at:CGPoint(x:12,y:15),anchor:.leading)
        }
    }
}

struct WorkbenchBrandMark:View{
    let accent:Color
    var size:CGFloat=38
    static func asset(_ name:String)->NSImage?{guard let u=Bundle.main.url(forResource:name,withExtension:"png") else{return nil};return NSImage(contentsOf:u)}
    var body:some View{ZStack{
        if let mask=Self.asset("workbench-icon-accent"){accent.mask(Image(nsImage:mask).resizable().scaledToFit())}
        if let neutral=Self.asset("workbench-icon-neutral"){Image(nsImage:neutral).resizable().scaledToFit()}
    }.frame(width:size,height:size).accessibilityHidden(true)}
}
