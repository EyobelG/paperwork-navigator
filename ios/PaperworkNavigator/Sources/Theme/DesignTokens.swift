import SwiftUI

extension Color {
    init(hex: String) {
        let hex = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: hex).scanHexInt64(&int)
        let a, r, g, b: UInt64
        switch hex.count {
        case 6: (a, r, g, b) = (255, int >> 16, int >> 8 & 0xFF, int & 0xFF)
        case 8: (a, r, g, b) = (int >> 24, int >> 16 & 0xFF, int >> 8 & 0xFF, int & 0xFF)
        default: (a, r, g, b) = (255, 0, 0, 0)
        }
        self.init(.sRGB, red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255, opacity: Double(a) / 255)
    }
}

// Brand tokens, pulled directly from the web app's src/style.css :root
// variables -- the iOS app should feel like the same product, not a
// re-skinned SwiftUI tutorial.
enum DesignTokens {
    static let bg = Color(hex: "0B0D12")
    static let surfaceDeep = Color(hex: "07090D")
    static let panel = Color(hex: "121623").opacity(0.82)
    static let border = Color(hex: "E8E0D0").opacity(0.11)

    static let textPrimary = Color(hex: "F0ECE1")
    static let textSecondary = Color(hex: "D2CEC4")
    static let muted = Color(hex: "8F96A6")

    static let accent = Color(hex: "D9A05B")
    static let accentBright = Color(hex: "E7B97D")
    static let accentSoft = Color(hex: "D9A05B").opacity(0.13)
    static let accentBorder = Color(hex: "D9A05B").opacity(0.38)

    static let danger = Color(hex: "FF7A7A")
    static let dangerSoft = Color(hex: "FF6B6B").opacity(0.09)
    static let dangerBorder = Color(hex: "FF6B6B").opacity(0.26)

    static let onDevice = Color(hex: "8BD17C")

    // Spacing, 8pt grid.
    static let spaceXS: CGFloat = 4
    static let spaceS: CGFloat = 8
    static let spaceM: CGFloat = 16
    static let spaceL: CGFloat = 24
    static let spaceXL: CGFloat = 32

    static let radiusS: CGFloat = 8
    static let radiusM: CGFloat = 12
    static let radiusL: CGFloat = 16
}

enum AppFont {
    // Display: serif, mirroring the web brand's Source Serif 4 headlines.
    static let display = Font.system(size: 28, weight: .semibold, design: .serif)
    static let displaySmall = Font.system(size: 20, weight: .semibold, design: .serif)
    // Body/UI: system sans, mirroring the web brand's Public Sans.
    static let heading = Font.system(size: 17, weight: .semibold, design: .default)
    static let body = Font.system(size: 15, weight: .regular, design: .default)
    static let caption = Font.system(size: 12, weight: .medium, design: .default)
    static let mono = Font.system(size: 11, weight: .medium, design: .monospaced)
}
