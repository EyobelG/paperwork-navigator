import FirebaseAppCheck
import FirebaseCore
import SwiftUI

@main
struct PaperworkNavigatorApp: App {
    @StateObject private var aiService = HybridAIService()

    init() {
        if Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil {
            AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
            FirebaseApp.configure()
        }
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(aiService)
                .task {
                    await aiService.bootstrap()
                }
                .onOpenURL { url in
                    aiService.pendingIncomingURL = url
                }
        }
    }
}
