import SwiftUI
import WatchConnectivity

/// The watch stays read-only, as in the suite: the phone builds the list and
/// ships it over WatchConnectivity; the watch decodes and draws it.
@main
struct CalMindWatchApp: App {
    /// ONE store, created with the app rather than with the first view: a launch in the background (the phone's
    /// complication transfer) draws no view, and a delegate that only exists once a view does is a delivery nobody takes.
    @StateObject private var store = WatchStore.shared
    @Environment(\.scenePhase) private var phase

    init() {
        _ = WatchStore.shared
    }

    var body: some Scene {
        WindowGroup {
            WatchTabs().font(.custom("SourceSans3-Regular", size: 16))
                .environmentObject(store)
        }
        // Raising the wrist brings the app forward without relaunching it;
        // ask for the newest list each time rather than trusting the context.
        .onChange(of: phase) { _, now in
            if now == .active { store.requestFresh() }
        }
        // The phone's deliveries while this app is not running: the system launches it in the background and waits
        // here while WatchConnectivity hands over what is pending (a complication transfer, a context). take() writes
        // the cache and reloads the complication, so the face is fresh without the app opened.
        .backgroundTask(.watchConnectivity) {
            await WatchStore.shared.drainConnectivity()
        }
    }
}
