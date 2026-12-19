// Aksi Kayak — iOS uygulaması.
// aksi.systems/snowboard sayfasını tam ekran açar; konumu arka planda kendisi gönderir (OwnTracks gerekmez).
// Sunucu: kayak-servisi (/ot ucu, OwnTracks biçimi). Cevaptaki setConfiguration ile mod (hareket/seyrek/sessiz)
// ve "kayak-bildirim" öğeleriyle yerel bildirim gösterilir.
import SwiftUI
import WebKit
import CoreLocation
import UserNotifications
import UIKit
import CoreMotion
import HealthKit

let SAYFA = URL(string: "https://aksi.systems/snowboard/")!

@main
struct KayakApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene {
        WindowGroup {
            WebSayfa()
                // Davet linki (Universal Link): aksi.systems/snowboard… uygulamada açılır.
                .onOpenURL { u in
                    guard u.scheme == "https", u.host == "aksi.systems", u.path.hasPrefix("/snowboard") else { return }
                    Kopru.shared.sonYukleme = Date()
                    if let w = Kopru.shared.web { w.load(URLRequest(url: u)) } else { Kopru.shared.bekleyenLink = u }
                }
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
        Bildirim.shared.kategoriler()
        Konum.shared.baslat()
        Dusme.shared.guncelle()
        // Anlık bildirim (APNs): izin önceden verildiyse cihaz jetonunu yenile.
        UNUserNotificationCenter.current().getNotificationSettings { s in
            if s.authorizationStatus == .authorized { DispatchQueue.main.async { application.registerForRemoteNotifications() } }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let jeton = deviceToken.map { String(format: "%02x", $0) }.joined()
        UserDefaults.standard.set(jeton, forKey: "apns")
        Konum.shared.apnsGonder()
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}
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
        w.load(URLRequest(url: context.coordinator.bekleyenLink ?? SAYFA, cachePolicy: .reloadRevalidatingCacheData))
        context.coordinator.bekleyenLink = nil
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
    var bekleyenLink: URL?   // sayfa kurulmadan gelen davet linki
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
        case "takip":
            if let t = g["mod"] as? String { Konum.shared.takipAyarla(t) }
        case "bildirimIzni":
            Bildirim.shared.izinIste()
        case "ayarlar":
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
        case "durum":
            break
        case "dusme":
            Dusme.shared.acikAyarla((g["acik"] as? Bool) ?? true)
        case "dusmeIptal":
            Dusme.shared.iptal()
        case "dusmeYardim":
            Dusme.shared.yardimCagir()
        case "dusmeDene":
            Dusme.shared.deneme()
        case "nabiz":
            if let bas = (g["bas"] as? NSNumber)?.doubleValue, let son = (g["son"] as? NSNumber)?.doubleValue { Nabiz.shared.oku(bas: bas, son: son) }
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
                    "takip": Konum.shared.mod == -1 ? "gizli" : Konum.shared.takip,
                    "kimlik": Konum.shared.kimlik != nil,
                    "bildirim": s.authorizationStatus == .authorized,
                    "dusme": Dusme.shared.acik,
                    "nabiz": HKHealthStore.isHealthDataAvailable(),
                    "surum": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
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
        if u.host == "aksi.systems" || u.host == "aksi.aksisystems.workers.dev" {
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
    var saatDisi = false   // sunucu: lift saatleri dışı (Kayıt GPS'i ve düşme algılama kapalı, düşük doğruluk)
    var takip = "guvenli"  // "kayit": sık nokta (5 m), 15 sn'de bir toplu; "guvenli": ~50 m'de bir orta doğruluklu nokta, aralık dolunca toplu (iz kopmaz)
    private var toplu: [[String: Any]] = []
    private var sonGonderim = Date.distantPast
    private var gonderiliyor = false
    private var bekleyen: CLLocation?
    var sonKonum: CLLocation?

    override init() {
        super.init()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyBest
        m.activityType = .fitness
        m.pausesLocationUpdatesAutomatically = false
        if d.object(forKey: "mod") != nil { mod = d.integer(forKey: "mod") }
        if d.double(forKey: "aralik") > 0 { aralik = d.double(forKey: "aralik") }
        saatDisi = d.bool(forKey: "saatDisi")
        if d.double(forKey: "mesafe") > 0 { mesafe = d.double(forKey: "mesafe") }
        if let t = d.string(forKey: "takip") { takip = t }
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
        apnsGonder()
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

    // Anlık bildirim jetonu sunucuya (sohbet, buluşma, acil uygulama kapalıyken de anında gelsin).
    func apnsGonder() {
        guard let jeton = d.string(forKey: "apns"), let k = kimlik, let url = URL(string: k.sunucu + "/apns") else { return }
        var r = URLRequest(url: url, timeoutInterval: 20)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue("\(k.id):\(k.anahtar)", forHTTPHeaderField: "X-Kayak")
        r.httpBody = try? JSONSerialization.data(withJSONObject: ["jeton": jeton])
        URLSession.shared.dataTask(with: r).resume()
    }

    func cikis() {
        // Çıkılan grubun bildirimleri gelmesin: jetonu sunucudan kaldır (kimlik silinmeden önce).
        if let jeton = d.string(forKey: "apns"), let k = kimlik, let url = URL(string: k.sunucu + "/apns") {
            var r = URLRequest(url: url, timeoutInterval: 20)
            r.httpMethod = "POST"
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.setValue("\(k.id):\(k.anahtar)", forHTTPHeaderField: "X-Kayak")
            r.httpBody = try? JSONSerialization.data(withJSONObject: ["jeton": jeton, "sil": true])
            URLSession.shared.dataTask(with: r).resume()
        }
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

    var kayitAcik: Bool { takip == "kayit" && mod == 2 && !saatDisi }

    func uygula() {
        guard kimlik != nil, m.authorizationStatus == .authorizedAlways || m.authorizationStatus == .authorizedWhenInUse else { return }
        m.allowsBackgroundLocationUpdates = true
        m.showsBackgroundLocationIndicator = false
        let kayit = kayitAcik
        let guvenliSik = mod == 2 && !kayit && !saatDisi   // lift saatlerinde Güvenli: ~50 m'de bir orta doğruluk
        m.desiredAccuracy = kayit ? kCLLocationAccuracyBestForNavigation : (guvenliSik ? kCLLocationAccuracyNearestTenMeters : kCLLocationAccuracyHundredMeters)
        m.distanceFilter = kayit ? 5 : (guvenliSik ? min(mesafe, 50) : mesafe)
        switch mod {
        case -1:
            m.stopUpdatingLocation(); m.stopMonitoringSignificantLocationChanges()
        case 1:
            m.stopUpdatingLocation(); m.startMonitoringSignificantLocationChanges()
        default:
            m.startUpdatingLocation(); m.startMonitoringSignificantLocationChanges()
        }
        Dusme.shared.guncelle()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .authorizedWhenInUse { manager.requestAlwaysAuthorization() }
        uygula()
        Kopru.shared.durumGonder()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let son = locations.last, son.horizontalAccuracy >= 0, son.horizontalAccuracy < 150 else { return }
        bekleyen = son; sonKonum = son
        // Sayfa açıksa canlı hız/mesafe için konumu anında ilet (sunucuya sorulmaz).
        if UIApplication.shared.applicationState == .active, let web = Kopru.shared.web {
            var p = nokta(son); p["tst"] = son.timestamp.timeIntervalSince1970
            if son.speed >= 0 { p["vel"] = son.speed * 3.6 } else { p["vel"] = NSNull() }
            if let v = try? JSONSerialization.data(withJSONObject: p), let j = String(data: v, encoding: .utf8) {
                web.evaluateJavaScript("window.kayakKonum && window.kayakKonum(\(j))", completionHandler: nil)
            }
        }
        if mod == 2 {
            // Kayıt: hassas noktalar; Güvenli: ~50 m'de bir orta doğruluklu noktalar. İkisi de biriktirilip toplu gider.
            let sinir = kayitAcik ? 50.0 : 100.0
            for l in locations where l.horizontalAccuracy >= 0 && l.horizontalAccuracy < sinir { toplu.append(nokta(l)) }
            if toplu.count > 3000 { toplu.removeFirst(toplu.count - 3000) }
        }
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
        r.setValue("1", forHTTPHeaderField: "X-Kayak-Saat-Disi")
        r.setValue("Basic " + Data("\(k.id):\(k.anahtar)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        UIDevice.current.isBatteryMonitoringEnabled = true
        var g: [String: Any]
        if mod == 2 && !toplu.isEmpty {
            g = ["_type": "toplu", "noktalar": toplu]; toplu = []
        } else {
            g = nokta(loc); g["_type"] = "location"
        }
        let pil = UIDevice.current.batteryLevel
        if pil >= 0 { g["batt"] = Int(pil * 100) }
        r.httpBody = try? JSONSerialization.data(withJSONObject: g)
        let giden = g["noktalar"] as? [[String: Any]]
        URLSession.shared.dataTask(with: r) { veri, cevap, hata in
            DispatchQueue.main.async {
                self.gonderiliyor = false
                // Gönderilemeyen toplu noktalar bir sonraki gönderime kalır (internet yokken kayıt kaybolmaz).
                if let giden, hata != nil || ((cevap as? HTTPURLResponse)?.statusCode ?? 500) >= 300 { self.toplu = Array((giden + self.toplu).suffix(3000)) }
                if let veri, let liste = try? JSONSerialization.jsonObject(with: veri) as? [[String: Any]] { self.isle(liste) }
                UIApplication.shared.endBackgroundTask(gorev)
            }
        }.resume()
    }

    private func nokta(_ loc: CLLocation) -> [String: Any] {
        var g: [String: Any] = [
            "lat": loc.coordinate.latitude, "lon": loc.coordinate.longitude,
            "tst": Int(loc.timestamp.timeIntervalSince1970), "acc": Int(loc.horizontalAccuracy),
        ]
        if loc.speed >= 0 { g["vel"] = Int(loc.speed * 3.6) }
        if loc.verticalAccuracy >= 0 && loc.verticalAccuracy < 50 { g["alt"] = Int(loc.altitude) }
        return g
    }

    // Sayfadan mod değişince hemen uygulanır (sunucu da aynı modu bir sonraki cevapta doğrular).
    func takipAyarla(_ t: String) {
        if t == "gizli" { gizliAyarla(true); return }
        if mod == -1 { gizliAyarla(false) }
        takip = t; d.set(t, forKey: "takip"); sonGonderim = .distantPast; uygula()   // biriken noktalar silinmez, sonraki gönderimle gider
        Kopru.shared.durumGonder()
    }

    private func isle(_ liste: [[String: Any]]) {
        var degisti = false
        for o in liste {
            let tur = o["_type"] as? String
            if tur == "cmd", (o["action"] as? String) == "setConfiguration", let c = o["configuration"] as? [String: Any] {
                if let v = (c["monitoring"] as? NSNumber)?.intValue { mod = v; d.set(v, forKey: "mod"); degisti = true }
                if let v = (c["locatorInterval"] as? NSNumber)?.doubleValue, v > 0 { aralik = v; d.set(v, forKey: "aralik"); degisti = true }
                if let v = (c["locatorDisplacement"] as? NSNumber)?.doubleValue, v > 0 { mesafe = v; d.set(v, forKey: "mesafe"); degisti = true }
                if let v = c["kayakTakip"] as? String, v != "gizli", v != takip { takip = v; d.set(v, forKey: "takip"); degisti = true }
                if let v = c["kayakSaatDisi"] as? Bool, v != saatDisi { saatDisi = v; d.set(v, forKey: "saatDisi"); degisti = true }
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
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { izin, _ in
            if izin { DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() } }
            Kopru.shared.durumGonder()
        }
    }

    func kategoriler() {
        let iyi = UNNotificationAction(identifier: "iyiyim", title: "İyiyim", options: [])
        let yardim = UNNotificationAction(identifier: "yardim", title: "Yardım çağır", options: [.destructive])
        UNUserNotificationCenter.current().setNotificationCategories([UNNotificationCategory(identifier: "dusme", actions: [iyi, yardim], intentIdentifiers: [])])
    }

    func dusmeSor(kalan: Int) {
        let c = UNMutableNotificationContent()
        c.title = "Düştün mü?"
        c.body = "\(kalan) sn içinde “İyiyim” demezsen grubuna acil uyarı ve konumun gider."
        c.sound = .default
        c.categoryIdentifier = "dusme"
        if #available(iOS 15.0, *) { c.interruptionLevel = .timeSensitive }
        c.userInfo = ["etiket": "dusme"]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "dusme", content: c, trigger: nil))
    }

    func goster(baslik: String, metin: String, etiket: String?, acil: Bool) {
        let c = UNMutableNotificationContent()
        c.title = baslik
        c.body = metin
        // Acil uyarıda siren sesi (10 sn), diğerlerinde normal ses.
        c.sound = acil ? UNNotificationSound(named: UNNotificationSoundName("siren.wav")) : .default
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
        if etiket == "dusme" {
            if response.actionIdentifier == "yardim" { Dusme.shared.yardimCagir() }
            else if response.actionIdentifier == "iyiyim" { Dusme.shared.iptal() }
            // Bildirime dokunup uygulamayı açtıysa sayfadaki sayaçtan karar verir.
            completionHandler(); return
        }
        let hash = etiket == "sohbet" ? "#sohbet" : ""
        if !hash.isEmpty {
            Kopru.shared.web?.evaluateJavaScript("location.hash = '\(hash)'", completionHandler: nil)
        }
        completionHandler()
    }
}

// MARK: - Düşme algılama
// Yalnız takip "hareket" modundayken (lift saatleri) ivmeölçer 25 Hz dinlenir.
// Sert darbe (> 5 g) + ardından 25 sn hareketsizlik (telefon kıpırdamıyor, GPS hızı < 3 km/sa) → 30 sn sayaç
// (bildirim + sayfada uyarı). "İyiyim" denmezse gruba acil uyarı ve konum gider.
final class Dusme {
    static let shared = Dusme()
    let mm = CMMotionManager()
    let d = UserDefaults.standard
    var acik: Bool { d.object(forKey: "dusme") == nil ? true : d.bool(forKey: "dusme") }
    private var darbe: Date?
    private var pencere: [Double] = []
    private var sayac: Timer?
    private var kalan = 0
    private let kuyruk = OperationQueue()

    func acikAyarla(_ v: Bool) { d.set(v, forKey: "dusme"); guncelle() }

    func guncelle() {
        let calis = acik && Konum.shared.kimlik != nil && Konum.shared.mod == 2 && !Konum.shared.saatDisi && mm.isAccelerometerAvailable
        if calis && !mm.isAccelerometerActive {
            mm.accelerometerUpdateInterval = 1.0 / 25
            mm.startAccelerometerUpdates(to: kuyruk) { [weak self] v, _ in
                guard let a = v?.acceleration else { return }
                let g = (a.x * a.x + a.y * a.y + a.z * a.z).squareRoot()
                DispatchQueue.main.async { self?.ornek(g) }
            }
        } else if !calis && mm.isAccelerometerActive {
            mm.stopAccelerometerUpdates(); darbe = nil
        }
    }

    private func ornek(_ g: Double) {
        if sayac != nil { return }
        if g > 5.0 { darbe = Date(); pencere = []; return }
        guard let t = darbe else { return }
        let gecen = Date().timeIntervalSince(t)
        if gecen < 2 { return } // darbenin hemen sonrası (yuvarlanma) sayılmaz
        pencere.append(g)
        // Hareket varsa (kalkıp devam etti) iptal.
        if abs(g - 1.0) > 0.35 { darbe = nil; return }
        if gecen >= 27 {
            let ort = pencere.reduce(0, +) / Double(max(pencere.count, 1))
            let sapma = (pencere.map { ($0 - ort) * ($0 - ort) }.reduce(0, +) / Double(max(pencere.count, 1))).squareRoot()
            let hiz = Konum.shared.sonKonum.map { $0.speed >= 0 ? $0.speed * 3.6 : 0 } ?? 0
            darbe = nil
            if sapma < 0.08 && hiz < 3 { sayimBaslat() }
        }
    }

    func deneme() { sayimBaslat() }

    private func sayimBaslat() {
        guard sayac == nil else { return }
        kalan = 30
        Bildirim.shared.dusmeSor(kalan: kalan)
        sayfayaBildir()
        sayac = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.kalan -= 1
            self.sayfayaBildir()
            if self.kalan <= 0 { self.yardimCagir() }
        }
    }

    private func sayfayaBildir() {
        Kopru.shared.web?.evaluateJavaScript("window.kayakDusme && window.kayakDusme({ kalan: \(sayac == nil ? -1 : kalan) })", completionHandler: nil)
    }

    func iptal() {
        sayac?.invalidate(); sayac = nil; darbe = nil
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["dusme"])
        sayfayaBildir()
    }

    func yardimCagir() {
        sayac?.invalidate(); sayac = nil
        sayfayaBildir()
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["dusme"])
        guard let k = Konum.shared.kimlik, let loc = Konum.shared.sonKonum, let url = URL(string: k.sunucu + "/olay") else { return }
        var gorev = UIBackgroundTaskIdentifier.invalid
        gorev = UIApplication.shared.beginBackgroundTask(withName: "dusme") { UIApplication.shared.endBackgroundTask(gorev) }
        var r = URLRequest(url: url, timeoutInterval: 30)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue("\(k.id):\(k.anahtar)", forHTTPHeaderField: "X-Kayak")
        r.httpBody = try? JSONSerialization.data(withJSONObject: ["tur": "acil", "lat": loc.coordinate.latitude, "lon": loc.coordinate.longitude, "not": "Düşme algılandı, cevap vermiyor"])
        URLSession.shared.dataTask(with: r) { _, cevap, _ in
            let ok = ((cevap as? HTTPURLResponse)?.statusCode ?? 0) < 300
            DispatchQueue.main.async {
                Bildirim.shared.goster(baslik: ok ? "🚨 Acil uyarı gönderildi" : "Acil uyarı gönderilemedi", metin: ok ? "Grubun konumunu görüyor." : "İnternet yok. Mümkünse ara: 112", etiket: nil, acil: true)
                UIApplication.shared.endBackgroundTask(gorev)
            }
        }.resume()
    }
}

// MARK: - Nabız (Apple Saat → Sağlık): yalnız telefonda okunur, gün özetinde gösterilir; sunucuya gitmez.
final class Nabiz {
    static let shared = Nabiz()
    let saglik = HKHealthStore()

    func oku(bas: Double, son: Double) {
        guard HKHealthStore.isHealthDataAvailable(), let tur = HKQuantityType.quantityType(forIdentifier: .heartRate) else { return gonder([], hata: "Sağlık verisi yok") }
        saglik.requestAuthorization(toShare: nil, read: [tur]) { _, _ in
            let p = HKQuery.predicateForSamples(withStart: Date(timeIntervalSince1970: bas), end: Date(timeIntervalSince1970: son), options: [])
            let q = HKSampleQuery(sampleType: tur, predicate: p, limit: 5000, sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]) { _, ornekler, hata in
                let birim = HKUnit.count().unitDivided(by: .minute())
                let l = (ornekler as? [HKQuantitySample] ?? []).map { [Int($0.startDate.timeIntervalSince1970), Int($0.quantity.doubleValue(for: birim))] }
                DispatchQueue.main.async { self.gonder(l, hata: hata == nil ? nil : "Okunamadı") }
            }
            self.saglik.execute(q)
        }
    }

    private func gonder(_ l: [[Int]], hata: String?) {
        var d: [String: Any] = ["ornekler": l]
        if let hata { d["hata"] = hata }
        guard let v = try? JSONSerialization.data(withJSONObject: d), let j = String(data: v, encoding: .utf8) else { return }
        Kopru.shared.web?.evaluateJavaScript("window.kayakNabiz && window.kayakNabiz(\(j))", completionHandler: nil)
    }
}
