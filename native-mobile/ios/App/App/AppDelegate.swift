import UIKit
import Capacitor

/// Which ways the iPhone app may face. Mapping is dragging corners on a landscape picture, so the
/// Map workspace lets the phone turn sideways; everywhere else the iPhone app stays upright.
enum StudioOrientation {
    static var landscapeAllowed = false
    static var phoneMask: UIInterfaceOrientationMask { landscapeAllowed ? .allButUpsideDown : .portrait }
    /// iPad: every way. Ghost Arcade Pro narrows it while Settings has an orientation lock on.
    static var padMask: UIInterfaceOrientationMask {
        #if GHOST_PRO
        return ProOrientation.mask
        #else
        return .all
        #endif
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?
    // iPad turns every way. iPhone is portrait, and also landscape while the Map workspace asks
    // for it (StudioOrientation). This answer wins over Info.plist at run time.
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        UIDevice.current.userInterfaceIdiom == .pad ? StudioOrientation.padMask : StudioOrientation.phoneMask
    }


    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Scene-based launches deliver links through StudioSceneDelegate; this covers a launch without scenes.
        if let url = launchOptions?[.url] as? URL { PairingLinkInbox.receive(url) }
        // Nothing is in use at launch: clear camera stills and share-sheet copies left by an earlier run.
        DualCameraStills.purge()
        DispatchQueue.global(qos: .utility).async { SharedFiles.purge() }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        if PairingLinkInbox.receive(url) { return true }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        if PairingLinkInbox.receive(userActivity) { return true }
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
