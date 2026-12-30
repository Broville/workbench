import SwiftUI
import AppKit

/// Navigation art is an original white raster with real alpha cutouts.
/// Never template/tint it or substitute a system vector glyph.
struct NavigationRaster:View{
    let name:String
    static func asset(_ name:String)->NSImage?{
        guard !name.isEmpty,let url=Bundle.main.url(forResource:name,withExtension:"png"),let image=NSImage(contentsOf:url) else{return nil}
        image.isTemplate=false;return image
    }
    var body:some View{
        Group{if let image=Self.asset(name){Image(nsImage:image).renderingMode(.original).resizable().scaledToFit()}else{Color.clear}}
            .frame(width:22,height:22).accessibilityHidden(true)
    }
}
