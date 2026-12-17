// Aksi Kayak — iOS uygulaması.
// aksi.systems/snowboard sayfasını tam ekran açar; konumu arka planda kendisi gönderir (OwnTracks gerekmez).
// Sunucu: kayak-servisi (/ot ucu, OwnTracks biçimi). Cevaptaki setConfiguration ile mod (hareket/seyrek/sessiz)
// ve "kayak-bildirim" öğeleriyle yerel bildirim gösterilir.
import SwiftUI
import WebKit
import CoreLocation
import UserNotifications
import UIKit

let SAYFA = URL(string: "https://aksi.systems/snowboard/")!

@main
struct KayakApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene {
        WindowGroup {
            WebSayfa()
                .ignoresSafeArea()
                .background(Color(red: 15 / 255, green: 20 / 255, blue: 48 / 255))
                .preferredColorScheme(.dark)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = Bildirim.shared
        // Konum nedeniyle arka planda yeniden başlatılmış olabilir: kayıtlı kimlik varsa takibi sürdür.
        Konum.shared.baslat()
        return true
    }
}

// MARK: - Web sayfası

struct WebSayfa: UIViewRepresentable {
    func makeCoordinator() -> Kopru { Kopru.shared }

    func makeUIView(context: Context) -> WKWebView {
        let ayar = WKWebViewConfiguration()
        ayar.allowsInlineMediaPlayback = true
        ayar.mediaTypesRequiringUserActionForPlayback = []
        let icerik = WKUserContentController()
        icerik.add(context.coordinator, name: "kayak")
        icerik.addUserScript(WKUserScript(source: "window.KAYAK_UYGULAMA = { surum: '1' };", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ayar.userContentController = icerik
        let w = WKWebView(frame: .zero, configuration: ayar)
        w.navigationDelegate = context.coordinator
        w.uiDelegate = context.coordinator
        w.isOpaque = false
        w.backgroundColor = UIColor(red: 15 / 255, green: 20 / 255, blue: 48 / 255, alpha: 1)
        w.scrollView.contentInsetAdjustmentBehavior = .never
        w.scrollView.bounces = false
        if #available(iOS 16.4, *) { w.isInspectable = true }
        // Sayfa her açılışta sunucudan doğrulanır (GitHub Pages 10 dk önbellek veriyor).
        w.load(URLRequest(url: SAYFA, cachePolicy: .reloadRevalidatingCacheData))
        NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak w] _ in
            // Uzun süre arka planda kaldıysa (ör. 20 dk+) güncel sürümü yükle.
            if Date().timeIntervalSince(Kopru.shared.sonYukleme) > 1200 { Kopru.shared.sonYukleme = Date(); w?.load(URLRequest(url: w?.url ?? SAYFA, cachePolicy: .reloadRevalidatingCacheData)) }
        }
        context.coordinator.web = w
        return w
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

final class Kopru: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    static let shared = Kopru()
    weak var web: WKWebView?
    var sonYukleme = Date()

    // Sayfadan gelen iletiler: window.webkit.messageHandlers.kayak.postMessage({ tur: ... })
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let g = message.body as? [String: Any], let tur = g["tur"] as? String else { return }
        switch tur {
        case "kimlik":
            if let id = g["id"] as? String, let anahtar = g["anahtar"] as? String, let sunucu = g["sunucu"] as? String {
                Konum.shared.kaydet(id: id, anahtar: anahtar, sunucu: sunucu)
            }
        case "cikis":
            Konum.shared.cikis()
        case "gizli":
            Konum.shared.gizliAyarla((g["gizli"] as? Bool) ?? false)
        case "bildirimIzni":
            Bildirim.shared.izinIste()
        case "ayarlar":
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
        case "durum":
            break
        default:
            break
        }
        durumGonder()
    }

    // Uygulama durumunu sayfaya bildirir (konum izni, takip modu, bildirim izni).
    func durumGonder() {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            DispatchQueue.main.async {
                let izin: String
                switch Konum.shared.m.authorizationStatus {
                case .authorizedAlways: izin = "her-zaman"
                case .authorizedWhenInUse: izin = "kullanirken"
                case .denied, .restricted: izin = "yok"
                default: izin = "sorulmadi"
                }
                let d: [String: Any] = [
                    "konumIzni": izin,
                    "tamKonum": Konum.shared.m.accuracyAuthorization == .fullAccuracy,
                    "mod": Konum.shared.mod,
                    "kimlik": Konum.shared.kimlik != nil,
                    "bildirim": s.authorizationStatus == .authorized,
                ]
                guard let veri = try? JSONSerialization.data(withJSONObject: d), let json = String(data: veri, encoding: .utf8) else { return }
                self.web?.evaluateJavaScript("window.kayakUygulamaDurum && window.kayakUygulamaDurum(\(json))", completionHandler: nil)
            }
        }
    }

    // Yalnız aksi.systems içinde gezinilir; mağaza, harita ve diğer bağlantılar dışarıda açılır.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = navigationAction.request.url else { return decisionHandler(.allow) }
        if u.scheme == "about" || u.scheme == "blob" || u.scheme == "data" { return decisionHandler(.allow) }
        if u.host == "aksi.systems" || u.host?.hasSuffix(".workers.dev") == true {
            return decisionHandler(.allow)
        }
        if navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil || !(u.scheme ?? "").hasPrefix("http") {
            UIApplication.shared.open(u)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = navigationAction.request.url { UIApplication.shared.open(u) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { durumGonder() }

    // Sayfa kapanırsa (bellek) yeniden yükle.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // Sesli mesaj için mikrofon: uygulama izni yeterli, sayfa için ayrıca sorma.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "aksi.systems" ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Tamam", style: .default) { _ in completionHandler() })
        ust()?.present(a, animated: true) ?? completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Vazgeç", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "Tamam", style: .default) { _ in completionHandler(true) })
        ust()?.present(a, animated: true) ?? completionHandler(false)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Vazgeç", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "Tamam", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        ust()?.present(a, animated: true) ?? completionHandler(nil)
    }

    private func ust() -> UIViewController? {
        let kok = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
        var v = kok
        while let p = v?.presentedViewController { v = p }
        return v
    }
}

// MARK: - Konum (arka planda)

final class Konum: NSObject, CLLocationManagerDelegate {
    static let shared = Konum()
    let m = CLLocationManager()
    let d = UserDefaults.standard
    var mod = 2            // 2 hareket (sık), 1 seyrek (önemli değişiklik), -1 sessiz
    var aralik: Double = 30
    var mesafe: Double = 50
    private var sonGonderim = Date.distantPast
    private var gonderiliyor = false
    private var bekleyen: CLLocation?

    override init() {
        super.init()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyBest
        m.activityType = .fitness
        m.pausesLocationUpdatesAutomatically = false
        if d.object(forKey: "mod") != nil { mod = d.integer(forKey: "mod") }
        if d.double(forKey: "aralik") > 0 { aralik = d.double(forKey: "aralik") }
        if d.double(forKey: "mesafe") > 0 { mesafe = d.double(forKey: "mesafe") }
    }

    var kimlik: (id: String, anahtar: String, sunucu: String)? {
        guard let id = d.string(forKey: "id"), let a = d.string(forKey: "anahtar"), let s = d.string(forKey: "sunucu") else { return nil }
        return (id, a, s)
    }

    func kaydet(id: String, anahtar: String, sunucu: String) {
        let yeni = kimlik?.id != id || kimlik?.anahtar != anahtar
        d.set(id, forKey: "id"); d.set(anahtar, forKey: "anahtar"); d.set(sunucu, forKey: "sunucu")
        if yeni { mod = 2; d.set(2, forKey: "mod"); Bildirim.shared.izinIste() }
        baslat()
        if yeni { sonGonderim = .distantPast }
    }

    // "Gizle": GPS tamamen kapanır (pil harcanmaz); "Görün" deyince hareket moduna döner, sunucu doğru modu sonra bildirir.
    func gizliAyarla(_ gizli: Bool) {
        if gizli {
            guard mod != -1 else { return }
            mod = -1; d.set(-1, forKey: "mod"); uygula()
        } else if mod == -1 {
            mod = 2; d.set(2, forKey: "mod"); sonGonderim = .distantPast; uygula()
        }
        Kopru.shared.durumGonder()
    }

    func cikis() {
        ["id", "anahtar", "sunucu", "mod"].forEach { d.removeObject(forKey: $0) }
        m.stopUpdatingLocation(); m.stopMonitoringSignificantLocationChanges()
    }

    func baslat() {
        guard kimlik != nil else { return }
        switch m.authorizationStatus {
        case .notDetermined: m.requestWhenInUseAuthorization()
        case .authorizedWhenInUse: m.requestAlwaysAuthorization(); uygula()
        default: uygula()
        }
    }

    func uygula() {
        guard kimlik != nil, m.authorizationStatus == .authorizedAlways || m.authorizationStatus == .authorizedWhenInUse else { return }
        m.allowsBackgroundLocationUpdates = true
        m.showsBackgroundLocationIndicator = false
        m.distanceFilter = mesafe
        switch mod {
        case -1:
            m.stopUpdatingLocation(); m.stopMonitoringSignificantLocationChanges()
        case 1:
            m.stopUpdatingLocation(); m.startMonitoringSignificantLocationChanges()
        default:
            m.startUpdatingLocation(); m.startMonitoringSignificantLocationChanges()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .authorizedWhenInUse { manager.requestAlwaysAuthorization() }
        uygula()
        Kopru.shared.durumGonder()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let son = locations.last, son.horizontalAccuracy >= 0, son.horizontalAccuracy < 150 else { return }
        bekleyen = son
        if mod != 2 || Date().timeIntervalSince(sonGonderim) >= aralik { gonder() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private func gonder() {
        guard !gonderiliyor, let loc = bekleyen, let k = kimlik, let url = URL(string: k.sunucu + "/ot") else { return }
        gonderiliyor = true; bekleyen = nil; sonGonderim = Date()
        var gorev = UIBackgroundTaskIdentifier.invalid
        gorev = UIApplication.shared.beginBackgroundTask(withName: "konum") { UIApplication.shared.endBackgroundTask(gorev) }
        var r = URLRequest(url: url, timeoutInterval: 20)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue("1", forHTTPHeaderField: "X-Kayak-Uygulama")
        r.setValue("Basic " + Data("\(k.id):\(k.anahtar)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        UIDevice.current.isBatteryMonitoringEnabled = true
        var g: [String: Any] = [
            "_type": "location",
            "lat": loc.coordinate.latitude, "lon": loc.coordinate.longitude,
            "tst": Int(loc.timestamp.timeIntervalSince1970), "acc": Int(loc.horizontalAccuracy),
        ]
        if loc.speed >= 0 { g["vel"] = Int(loc.speed * 3.6) }
        let pil = UIDevice.current.batteryLevel
        if pil >= 0 { g["batt"] = Int(pil * 100) }
        r.httpBody = try? JSONSerialization.data(withJSONObject: g)
        URLSession.shared.dataTask(with: r) { veri, _, _ in
            DispatchQueue.main.async {
                self.gonderiliyor = false
                if let veri, let liste = try? JSONSerialization.jsonObject(with: veri) as? [[String: Any]] { self.isle(liste) }
                UIApplication.shared.endBackgroundTask(gorev)
            }
        }.resume()
    }

    private func isle(_ liste: [[String: Any]]) {
        var degisti = false
        for o in liste {
            let tur = o["_type"] as? String
            if tur == "cmd", (o["action"] as? String) == "setConfiguration", let c = o["configuration"] as? [String: Any] {
                if let v = (c["monitoring"] as? NSNumber)?.intValue { mod = v; d.set(v, forKey: "mod"); degisti = true }
                if let v = (c["locatorInterval"] as? NSNumber)?.doubleValue, v > 0 { aralik = v; d.set(v, forKey: "aralik"); degisti = true }
                if let v = (c["locatorDisplacement"] as? NSNumber)?.doubleValue, v > 0 { mesafe = v; d.set(v, forKey: "mesafe"); degisti = true }
            } else if tur == "kayak-bildirim" {
                Bildirim.shared.goster(baslik: o["baslik"] as? String ?? "Aksi Kayak", metin: o["metin"] as? String ?? "", etiket: o["etiket"] as? String, acil: (o["acil"] as? Bool) ?? false)
            }
        }
        if degisti { uygula(); Kopru.shared.durumGonder() }
    }
}

// MARK: - Bildirimler (yerel; konum gönderiminin cevabıyla gelir)

final class Bildirim: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Bildirim()

    func izinIste() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
            Kopru.shared.durumGonder()
        }
    }

    func goster(baslik: String, metin: String, etiket: String?, acil: Bool) {
        let c = UNMutableNotificationContent()
        c.title = baslik
        c.body = metin
        c.sound = .default
        if #available(iOS 15.0, *), acil { c.interruptionLevel = .timeSensitive }
        c.userInfo = ["etiket": etiket ?? ""]
        // Sohbet bildirimleri aynı kimlikle: yenisi eskisinin yerini alır.
        let kimlik = etiket == "sohbet" ? "sohbet" : UUID().uuidString
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: kimlik, content: c, trigger: nil))
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let etiket = response.notification.request.content.userInfo["etiket"] as? String ?? ""
        let hash = etiket == "sohbet" ? "#sohbet" : ""
        if !hash.isEmpty {
            Kopru.shared.web?.evaluateJavaScript("location.hash = '\(hash)'", completionHandler: nil)
        }
        completionHandler()
    }
}
