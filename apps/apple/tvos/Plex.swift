import UIKit
import SQLite3
#if canImport(FelzyKit)
import FelzyKit
#endif
import Network
import AVKit
import AVFoundation
import CryptoKit
import Security

// Called serially by the profile worker, never from the playback queue.
@objc(FelzyProfileExchange) final class FelzyProfileExchange: NSObject {
    #if canImport(FelzyKit)
    nonisolated(unsafe) private static let exchange = ProfileExchange()
    #endif
    @objc(request:interfaces:) static func request(_ wire: String, interfaces: String) -> String {
        #if canImport(FelzyKit)
        return exchange.request(wire: wire, interfaces: interfaces)
        #else
        return #"{"closed":true}"#
        #endif
    }
}

#if os(iOS)
private let applePlatform="iOS", appleCastKind="HANDHELD"
@MainActor private var appleCastName:String {
    UIDevice.current.userInterfaceIdiom == .pad ? "Felzy iPad" : "Felzy iPhone"
}
#else
private let applePlatform="tvOS", appleCastName="Felzy Apple TV", appleCastKind="TV"
#endif

@objc(FelzyPlex) @MainActor final class FelzyPlex: NSObject {
    private static let lab = FelzyPlex()
    #if os(tvOS) && canImport(FelzyKit)
    private var pendingShelf:String?
    private var shelfSignature:String?
    private var shelfTask:Task<Void,Never>?
    #endif
    private let http = URLSession(configuration:.ephemeral,delegate:NoRedirect(),delegateQueue:nil)
    private let client: String = {
        if let id = UserDefaults.standard.string(forKey:"plexClient") { return id }
        let id = UUID().uuidString
        UserDefaults.standard.set(id,forKey:"plexClient")
        return id
    }()
    private var entry: Row {
        [kSecClass as String:kSecClassGenericPassword, kSecAttrAccount as String:"account",
         kSecAttrService as String:Bundle.main.bundleIdentifier! + ".plex"]
    }
    private func storedPlexToken() throws -> String? {
        var query = entry
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary,&result)
        if status == errSecSuccess, let data = result as? Data,
           let auth = String(data:data,encoding:.utf8) { return auth }
        guard status == errSecItemNotFound else { throw Problem.keychain }
        return nil
    }
    private func account() async throws -> String {
        if let token=try storedPlexToken() { return token }
        let url = "https://plex.tv/api/v2/pins"
        guard let pin = try await request(url+"?strong=false",post:true) as? Row,
              let id = pin["id"] as? Int, let code = pin["code"] as? String else { throw Problem.offline }
        show("link",code,"Enter the code at plex.tv/link.","Up   Other services      Menu   Back")
        for _ in 0..<80 {
            try await Task.sleep(nanoseconds:3_000_000_000)
            if let poll = try await request(url+"/\(id)") as? Row,
               let auth = poll["authToken"] as? String, !auth.isEmpty {
                var item = entry
                item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
                item[kSecValueData as String] = Data(auth.utf8)
                guard SecItemAdd(item as CFDictionary,nil) == errSecSuccess else { throw Problem.keychain }
                return auth
            }
        }
        throw Problem.expired
    }
    private func request(_ address: String,_ token: String? = nil,
                         post: Bool = false,timeout: Double = 12,put:Bool = false) async throws -> Any {
        guard let url = URL(string:address),url.scheme == "https",url.host != nil,
              url.user == nil,url.password == nil else { throw Problem.offline }
        var req = URLRequest(url:url,timeoutInterval:timeout)
        req.httpMethod = put ? "PUT" : post ? "POST" : "GET"
        req.allHTTPHeaderFields = ["Accept":"application/json","X-Plex-Product":Library.plexProduct,
            "X-Plex-Platform":applePlatform,"X-Plex-Client-Identifier":client,
            "X-Plex-Device-Name":Library.plexProduct]
        if let token { req.setValue(token,forHTTPHeaderField:"X-Plex-Token") }
        let (data,response) = try await http.data(for:req)
        try Task.checkCancellation()
        let code = (response as? HTTPURLResponse)?.statusCode
        if url.path.hasSuffix("/universal/stop") {
            mark("stop-\(code ?? 0)")
            return NSNull()
        }
        if code == 401 || code == 403 { throw Problem.denied }
        if code == 404 || code == 410 { throw Problem.expired }
        if put, let code, (200...299).contains(code) { return NSNull() }
        guard code == 200 || code == 201 else { throw Problem.offline }
        return try JSONSerialization.jsonObject(with:data)
    }

    private var task: Task<Void,Never>?
    private var listing = false
    private var servers = [Row]()
    private var server = 0
    private var base = "", access = ""
    private var retryChannel:String?
    private var liveStreamID:String?
    private var liveTimeline:String?
    private var scheduled = Set<String>()
    private var session: String?
    private var started: TimeInterval = 0
    private var sleepDeadline: TimeInterval?
    private weak var styledItem: AVPlayerItem?
    private var progressSeen = false
    private var videoReady = false
    private var retried = false
    private var previousSecond = -1
    private var state: Row = ["page":"starting"] {
        didSet {
            #if os(iOS)
            let wasPlaying = oldValue["page"] as? String == "player"
            if wasPlaying != (page == "player") {
                (UIApplication.shared.delegate as? AppDelegate)?.lockPlaybackOrientation(
                    !wasPlaying && preferences["rotationLock"] as? Bool == true)
            }
            #endif
        }
    }
    private var page: String { state["page"] as? String ?? "starting" }

    private func mark(_ value:String) {
        #if DEBUG
        NSLog("Felzy %@",value)
        #endif
    }
    private func changed() {
        NotificationCenter.default.post(name:.init("FelzyPlexChanged"),object:nil)
    }
    private func show(_ page:String,_ title:String,_ subtitle:String = "",_ foot:String = "Menu   Back") {
        poster.clear()
        state = ["page":page,"title":title,"subtitle":subtitle,"foot":foot]
        mark(page)
        changed()
    }
    private func run(_ work: @escaping @MainActor () async throws -> Void) {
        task?.cancel()
        task = Task {
            do { try await work() }
            catch {
                if Task.isCancelled { return }
                stop()
                #if os(iOS)
                if (error is URLError || (error as? Problem) == .offline), showOfflineDownloads() { return }
                #endif
                let hint: String
                switch error {
                case Problem.address:
                    mark("address-error")
                    hint = "Check the protocol, address, port and server type."
                case Problem.rejected:
                    mark("login-rejected")
                    hint = "Check your username and password."
                case Problem.denied: hint = "Access denied. Sign out and link again."
                case Problem.expired: hint = "Link expired. Select for a new code."
                case Problem.empty: hint = "No playable movies or episodes."
                case Problem.keychain: hint = "Unable to access the Keychain."
                default:
                    if service != .plex && library != nil && shelf.items.isEmpty {
                        mark("library-error")
                        hint = "Signed in. Could not load the library. Select to retry."
                    } else { hint = "Check the server connection and retry." }
                }
                let foot = service == .plex ? "Select   Retry     Up   Services     Down   Servers     Right   Sign out" :
                    "Select   Retry     ↑ ↓   Services     Menu   Back"
                show("error",service.rawValue+" unavailable",hint,foot)
            }
        }
    }
    private var playlistIDs = [String]()
    #if canImport(FelzyKit)
    private var integrations:AppleServices?
    private var serviceView:Row?
    private var integrationOwner=""
    #endif
    private var directory:Row?
    private var members = [(String,String,Bool)]()
    private var memberIcons = [String]()
    private var serverChoices = [(Service,String)]()
    private var titles = [String]()

    private var portrait:String?
    private var profileName:String?
    private var profileTask:Task<Void,Never>?
    private func memberIcon(_ row:Row,_ library:Library) async -> String {
        if library.service == .jellyfin,let id=(row["ProfileUserId"] ?? row["profileUserId"]) as? String,
           let bytes=try? await library.image("/plugins/profiles/image/"+Library.escape(id)),
           let icon=UIImage(data:bytes)?.jpegData(compressionQuality:0.8),icon.count<=256000 {
            return "data:image/jpeg;base64,"+icon.base64EncodedString()
        }
        guard let thumb=row["thumb"] as? String,var url=URL(string:thumb) else { return "" }
        for _ in 0..<3 {
            guard url.scheme=="https",url.user==nil,url.password==nil,url.port==nil,
                  ["plex.tv","www.plex.tv","clients.plex.tv","assets.plex.tv"].contains(url.host ?? ""),
                  let (data,response)=try? await http.data(for:URLRequest(url:url,timeoutInterval:5)),
                  let result=response as? HTTPURLResponse else { return "" }
            if (300..<400).contains(result.statusCode),let location=result.value(forHTTPHeaderField:"Location"),
               let next=URL(string:location,relativeTo:url) {url=next.absoluteURL;continue}
            guard result.statusCode==200,let type=response.mimeType,["image/jpeg","image/png","image/webp"].contains(type),data.count<=256000 else { return "" }
            return "data:"+type+";base64,"+data.base64EncodedString()
        }
        return ""
    }

    private func loadPortrait(_ auth:String) {
        profileTask?.cancel()
        portrait = nil
        profileName = nil
        profileTask = Task { @MainActor [weak self] in
            guard let self, let user = try? await self.request("https://plex.tv/api/v2/user",auth) as? Row,
                  !Task.isCancelled,self.service == .plex else {return}
            self.profileName=(user["title"] ?? user["username"]) as? String
            guard let thumb = user["thumb"] as? String, var url = URL(string:thumb) else {
                if self.page=="dashboard" {self.displayDashboard()}
                return
            }
            for _ in 0..<3 {
                guard url.scheme == "https",url.user == nil,url.password == nil,url.port == nil,
                      ["plex.tv","www.plex.tv","clients.plex.tv","assets.plex.tv"].contains(url.host ?? ""),
                      let (data,response) = try? await self.http.data(for:URLRequest(url:url,timeoutInterval:5)),
                      let result = response as? HTTPURLResponse, !Task.isCancelled else { return }
                if (300..<400).contains(result.statusCode),let location = result.value(forHTTPHeaderField:"Location"),
                   let next = URL(string:location,relativeTo:url) {
                    url = next.absoluteURL
                    continue
                }
                guard result.statusCode == 200, let type = response.mimeType,
                      ["image/jpeg","image/png","image/webp"].contains(type), data.count <= 256000 else { return }
                self.portrait = "data:"+type+";base64,"+data.base64EncodedString()
                break
            }
            if self.page == "dashboard" && self.service == .plex { self.displayDashboard() }
        }
    }
    private func connect() {
        show("loading","Connecting to Plex")
        run {
            let auth = try await self.account()
            self.loadPortrait(auth)
            self.show("loading","Finding servers")
            let resources = try await self.request("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1",auth)
            self.servers = (resources as? [Row] ?? []).filter {
                ($0["provides"] as? String)?.split(separator:",").contains("server") == true && $0["accessToken"] is String
            }.sorted { ($0["owned"] as? Bool == true ? 0 : 1) < ($1["owned"] as? Bool == true ? 0 : 1) }
            guard !self.servers.isEmpty else { throw Problem.offline }
            self.server = self.savedServer()
            let saved=UserDefaults.standard.string(forKey:"plexServer")
            if (saved == nil || self.servers[self.server]["clientIdentifier"] as? String != saved) {
                self.accountMenu()
                return
            }
            try await self.load()
        }
    }
    private func savedServer() -> Int {
        let id = UserDefaults.standard.string(forKey:"plexServer")
        return servers.firstIndex { $0["clientIdentifier"] as? String == id } ?? 0
    }
    private func origins(_ resource:Row)->[String] {
        let connections=(resource["connections"] as? [Row] ?? []).sorted {
            ($0["local"] as? Bool == true ? 0:1) < ($1["local"] as? Bool == true ? 0:1)
        }
        return connections.compactMap { connection in
            guard let uri=connection["uri"] as? String,let u=URLComponents(string:uri),
                  u.scheme=="https",u.host != nil,u.query==nil,u.fragment==nil,
                  u.path.isEmpty || u.path=="/" else { return nil }
            return uri.hasSuffix("/") ? String(uri.dropLast()):uri
        }
    }
    private func load() async throws {
        let resource = servers[server]
        guard let key = resource["accessToken"] as? String,!key.isEmpty else { throw Problem.denied }
        show("loading","Opening Plex")
        for origin in origins(resource) {
            do {
                let response = try await request(origin+"/library/sections",key,timeout:5) as? Row
                guard let box = response?["MediaContainer"] as? Row,
                      let sections = box["Directory"] as? [Row] else { continue }
                let active = Library(service:.plex,base:origin,token:key,user:"",id:resource["clientIdentifier"] as? String ?? "",client:client)
                self.sections = sections.filter { ["movie","show"].contains($0["type"] as? String ?? "") && Int($0["key"] as? String ?? "") != nil }
                for kind in ["movie","show"] {
                    for section in sections where section["type"] as? String == kind {
                        guard let number = Int(section["key"] as? String ?? "") else { continue }
                        let type = kind == "movie" ? 1 : 4
                        let path = "/library/sections/\(number)/all?type=\(type)&sort=addedAt:desc"
                        var first = try await active.page("Recently added",path)
                        first.items = first.items.filter { Self.media($0) != nil }
                        if !first.items.isEmpty {
                            base = origin
                            access = key
                            library = active
                            UserDefaults.standard.set(resource["clientIdentifier"],forKey:"plexServer")
                            shelf = first
                            try await self.prepareHome(active)
                            browse()
                            try Task.checkCancellation()
                            return
                        }
                    }
                }
                throw Problem.empty
            } catch Problem.empty { throw Problem.empty }
            catch { try Task.checkCancellation() }
        }
        throw Problem.offline
    }
    private static func fingerprint(_ library:Library,_ id:String) -> String {
        SHA256.hash(data:Data((library.id+":"+id).utf8)).prefix(6)
            .map { String(format:"%02x",$0) }.joined()
    }
    // Compare the same Home item across platforms without exporting a title or URL.
    private static func media(_ row:Row) -> Row? {
        guard Library.safe(row["ratingKey"] as? String ?? ""),let versions=row["Media"] as? [Row] else { return nil }
        let choice=row["chosenVersion"] as? String
        let quality=versions.count>1 && Library.preferQuality
        var best:Row?
        for (index,var media) in versions.enumerated() {
            guard let parts=media["Part"] as? [Row],parts.count==1,
                  let path=parts[0]["key"] as? String,(path.hasPrefix("/library/parts/") || path.hasPrefix("/Videos/")),
                  !path.contains(".."),(!path.contains("?") || path.hasPrefix("/Videos/")),!path.contains("#") else { continue }
            if let choice, String(describing:media["id"] ?? index) != choice { continue }
            if parts[0]["exists"] as? Bool == false || parts[0]["accessible"] as? Bool == false { continue }
            if let best,!quality || Library.quality(best)>=Library.quality(media) { continue }
            media["mediaIndex"]=index
            best=media
        }
        return best
    }
    private let castSession = TVCastSession()
    private let receiver = TVCastReceiver()
    private var castGuest: Library?
    private var received: Bool { castGuest != nil }
    private func listenForCasts() {
        receiver.command={ [weak self] cmd in
            guard let self,self.received,self.page=="player" else{return}
            switch cmd["type"] as? String {
            case "stop": self.handle("back")
            case "togglePause": self.handle("select")
            case "seekTo","seekBy":
                guard let ms=cmd["ms"] as? Int else{return}
                self.seek((cmd["type"] as? String=="seekBy" ? self.position:0)+ms/1000)
            default:break
            }
        }
        receiver.status={ [weak self] in
            guard let self,self.received,self.page=="player" else{return nil}
            return ["kind":"VIDEO","title":self.current["title"] as? String ?? "Video",
                    "paused":self.state["paused"] as? Bool ?? false,"positionMs":self.position*1000,
                    "durationMs":self.current["duration"] as? Int ?? 0,"canSeek":true]
        }
        receiver.open={ [weak self] grant,item in
            guard let self,self.page=="dashboard",let owner=self.library,
                  item["type"] as? String=="video",let id=item["itemId"] as? String,Library.safe(id),
                  let host=(grant["baseUrls"] as? [String])?.first,let url=URL(string:host),
                  url.scheme=="https",url.host != nil,url.user==nil,url.password==nil,url.query==nil,url.fragment==nil,
                  let service=Service.allCases.first(where:{$0.rawValue.uppercased()==grant["kind"] as? String}),
                  let token=grant["token"] as? String,!token.isEmpty,let serverID=grant["serverId"] as? String else{throw Problem.denied}
            let guest=Library(service:service,base:host,token:token,user:grant["userId"] as? String ?? "",id:serverID,client:grant["deviceId"] as? String ?? self.client)
            guard service == .plex || Library.safe(guest.user) else{throw Problem.denied}
            let row=try await guest.info(id)
            guard self.page=="dashboard",self.library?.token==owner.token,self.receiver.connected,
                  let media=Self.media(row),let file=(media["Part"] as? [Row])?.first,
                  let part=file["key"] as? String else{throw Problem.empty}
            self.castGuest=guest; self.cachedRow=row
            self.lastReport = -10
            self.reportStarted = false
            self.issuedSeek = -1
            self.position=max(0,(item["startMs"] as? Int ?? row["viewOffset"] as? Int ?? 0)/1000)
            self.pendingPosition=self.position;self.seeking=self.position;self.seekSerial+=1
            self.progressSeen=false;self.videoReady=false;self.retried=true
            self.started=ProcessInfo.processInfo.systemUptime
            self.sourceTracks=[];self.selectedAudio=nil;self.selectedSubtitle=nil
            self.episodeQueue=[];self.queueIndex = -1;self.mode="Cast"
            self.present(host+part,direct:true,guest:guest)
        }
        if preferences["allowCasting"] as? Bool != false { receiver.start() }
    }
    private var recordingMenu=RecordingMenu()
    private var admin=ServerAdmin()
    private var library: Library? {
        willSet {
            recordingMenu=RecordingMenu()
            admin=ServerAdmin()
            #if os(tvOS) && canImport(FelzyKit)
            if library != nil { resetShelf() }
            #endif
            castSession.close();receiver.stop()
            #if canImport(FelzyKit)
            integrations?.close()
            integrations=nil
            serviceView=nil
            #endif
        }
    }
    private var sections = [Row]()
    private var musicImages = [String]()
    private var musicHandles = [String:Int]()
    private var service = Service.plex
    private var providerIndex = 0
    private var supplement:Task<Void,Never>?
    // tvOS may reclaim caches. Only expose complete originals in the active profile.
    private var saving:Task<Void,Never>?
    private var savingScope=""
    private var saveResult=""
    private var castLogo:(handle:String,image:UIImage)?
    #if os(iOS)
    private var downloadFile:URL?
    private var monitor:NWPathMonitor?
    private var syncing:Task<Void,Never>?
    private var syncAgain=false
    #endif
    private var cachedRow:Row?
    private struct HomeSource {
        let library:Library
        let sections:[Row]
        let items:[Row]
        let watching:Int
        let key:String
        let profile:String?
    }
    private var homeSources=[String:HomeSource]()
    private var homeServers=[Row]()
    private var homeOwner:String?
    private var visitOrigin:Service?
    private var homeLookup:String?
    private var homeGuide:String?

    private var homeSnapshot:Library.Shelf?
    private var hasLiveTV=false
    private var shelf = Library.Shelf(title:"",path:"")
    private var parents = [Library.Shelf]()
    private var menuIndex = 0
    private var choices = [(String,()->Void)]()
    private var inputOpen = false
    private let poster = TVPoster()
    private var pendingPosition = 0
    private var episodeQueue = [Row]()
    private var queueIndex = -1
    private var deliveryOverride: String?
    private var skippedMarkers = Set<Int>()
    private var position = 0
    private var trackIndex = 0
    private var subtitleIndex = -1
    private var audio = [String](), captions = [String]()
    private var lastReport = 0
    private var trackerState=""
    private var reportSession = ""
    private var reportStarted = false
    private var reports:Task<Void,Never>?
    private var pendingWatching:(owner:String,completed:String?)?
    private var watchingRefresh:Task<Void,Never>?
    private var seeking = 0
    private var songRow:Row?
    private var current: Row { songRow ?? cachedRow ?? shelf.items[shelf.selected] }
    private func pickProvider() {
        providerIndex = Service.allCases.firstIndex(of:service) ?? 0
        providerMenu()
    }
    private func providerMenu() {
        poster.clear()
        let providers = Service.allCases
        var options = providers.map { $0.rawValue }
        if library != nil { options.append("Account") }
        let focus = options[providerIndex]
        let detail = providerIndex == providers.count ? "Manage your "+service.rawValue+" account" :
            (library != nil && focus == service.rawValue ? "Return to "+focus : "Open "+focus)
        state = ["page":"provider","title":library == nil ? "Add Server" : "Media services","subtitle":detail,
                 "selection":providerIndex,"options":options,
                 "foot":"← →   Choose     Select   Open     Menu   Back"]
        mark("provider")
        mark("focus-"+focus.lowercased())
        changed()
    }
    private func startService(_ target:Service) {
        watchingRefresh?.cancel()
        watchingRefresh=nil
        pendingWatching=nil
        clearHomeSources()
        profileTask?.cancel()
        exploreFill?.cancel()
        directory=nil
        members=[]
        titles=[]
        task?.cancel()
        choices.removeAll()
        listing = false
        library = nil
        shelf = .init(title:"",path:"")
        parents.removeAll()
        sections.removeAll()
        choices.removeAll()
        access = ""
        base = ""
        servers.removeAll()
        homeSnapshot=nil
        hasLiveTV=false
        service = target
        if service == .plex { connect(); return }
        show("loading","Opening "+service.rawValue)
        run {
            if let saved = try Library.saved(target,client:self.client) {
                try await self.openOther(saved)
            } else {
                self.credentials()
            }
        }
    }
    private func applySections(_ rows:[Row]) {
        hasLiveTV=rows.contains { $0["type"] as? String == "livetv" }
        sections=rows.filter { $0["type"] as? String != "livetv" }
    }
    private func openOther(_ next:Library) async throws {
        try Task.checkCancellation()
        library = next
        profileName=nil
        if Library.safe(next.user) {
            let user=try? await next.get("/Users/"+next.user)
            profileName=user?["Name"] as? String
        }
        show("loading","Signed in to "+service.rawValue,"Loading libraries")
        let available = try await next.sections()
        try Task.checkCancellation()
        applySections(available)
        // A large Recently Added query can time out even after Views succeeded.
        // Keep the verified libraries and guide accessible in that case.
        let home:Library.Shelf
        do { home=try await next.firstShelf(sections) }
        catch let error as URLError where error.code == .timedOut {
            home=Library.Shelf(title:"Recently added",path:next.recent)
        }
        try Task.checkCancellation()
        base = next.base
        access = next.token
        shelf = home
        try await prepareHome(next)
        browse()
        guard !home.items.isEmpty else { return }
        try Task.checkCancellation()
    }
    private func prompt(_ title:String, initial:String = "", secret:Bool = false, submit:@escaping(String)->Void) {
        guard let root = TVPoster.window?.rootViewController,!inputOpen else { return }
        let form = UIAlertController(title:title,message:nil,preferredStyle:.alert)
        inputOpen = true
        NotificationCenter.default.post(name:.init("FelzyEditing"),object:true)
        form.addTextField { field in
            field.text = initial
            field.autocorrectionType = .no
            field.autocapitalizationType = .none
            field.isSecureTextEntry = secret
            field.placeholder = title
            if initial.hasPrefix("https://") { field.keyboardType = .URL }
        }
        func done(_ dialog:UIAlertController?,_ accepted:Bool) {
            let text = dialog?.textFields?.first?.text ?? ""
            dialog?.textFields?.first?.text = ""
            DispatchQueue.main.asyncAfter(deadline:.now()+0.45) {
                self.inputOpen = false
                NotificationCenter.default.post(name:.init("FelzyEditing"),object:false)
                if accepted { submit(text) }
                else if self.library == nil { self.pickProvider() }
                else if self.page == "menu" { self.displayMenu() }
                else { self.browse() }
            }
        }
        form.addAction(UIAlertAction(title:"Cancel",style:.cancel) { [weak form] _ in done(form,false) })
        let ok = UIAlertAction(title:secret ? "Sign in" : "Continue",style:.default) { [weak form] _ in done(form,true) }
        form.addAction(ok)
        form.preferredAction = ok
        root.present(form,animated:true)
    }
    private func credentials() {
        // PlexAccess owns the form and validation on handheld and TV.
        show("login",service.rawValue)
    }
    private func finishConnection(_ next:Library) async throws {
        try Task.checkCancellation()
        choices.removeAll()
        try next.save()
        try await openOther(next)
    }
    private func quickLogin(_ address:String) {
        show("loading","Starting Quick Connect")
        run {
            let next=try await Library.login(.jellyfin,address,"","",client:self.client,quick:{ code in
                DispatchQueue.main.async {
                    guard self.page=="loading" else { return }
                    self.menu([("Cancel",{ self.handle("back") })])
                    self.state["title"]="Jellyfin Quick Connect"
                    self.state["code"]=code
                    self.state["subtitle"]="Approve this code on a signed-in Jellyfin device."
                    self.changed()
                }
            })
            try await self.finishConnection(next)
        }
    }
    private func connectLogin(_ user:String,_ password:String) {
        show("loading","Emby Connect")
        run {
            let servers=try await Library.connectServers(user,password)
            try Task.checkCancellation()
            self.menu(servers.map { choice in
                (choice.name+" · "+choice.address,{
                    self.choices.removeAll()
                    self.show("loading","Opening Emby")
                    self.run {
                        let next=try await Library.exchange(choice,client:self.client)
                        try await self.finishConnection(next)
                    }
                })
            })
            self.state["title"]="Emby Connect"
            self.changed()
        }
    }
    @objc static func signIn(_ address:String, user:String, password:String) {
        let p=lab
        guard p.page=="login", p.service != .plex else { return }
        if p.service == .jellyfin && user.isEmpty && password.isEmpty { p.quickLogin(address);return }
        if p.service == .emby && address.isEmpty { p.connectLogin(user,password);return }
        let service=p.service
        p.show("loading","Signing in")
        p.run {
            let next=try await Library.login(service,address,user,password,client:p.client)
            try Task.checkCancellation()
            try next.save()
            try await p.openOther(next)
        }
    }
    private func browse() {
        #if os(iOS)
        if library==nil && shelf.title=="Offline Downloads" && showOfflineDownloads() { return }
        #endif
        guard library != nil else { pickProvider(); return }
        displayDashboard()
    }
    private func savedOffset(_ row:Row) -> Int {
        if service != .plex {
            let key = resumeKey(row)
            if let pending = UserDefaults.standard.dictionary(forKey:key),
               let offset = pending["offset"] as? Int { return offset }
            // Legacy offsets predate server reporting. Never revive a completed episode.
            if (row["viewCount"] as? Int ?? 0) == 0, (row["viewOffset"] as? Int ?? 0) == 0,
               let legacy = UserDefaults.standard.object(forKey:key) as? Int { return legacy }
        }
        return (row["viewOffset"] as? Int ?? 0)/1000
    }
    private func clock(_ seconds:Int) -> String {
        String(format:"%d:%02d:%02d",seconds/3600,seconds/60%60,seconds%60)
    }
    private func menu(_ options:[(String,()->Void)],index:Int = 0) {
        choices = options
        menuIndex = options.indices.contains(index) ? index : 0
        displayMenu()
    }
    private func displayMenu() {
        guard !choices.isEmpty else { browse(); return }
        state=["page":"menu","title":shelf.title,"selection":menuIndex,"options":choices.map{$0.0}]
        changed()
    }
    private func fetch(replace:Bool = false, openingLibrary:Bool = false,_ work:@escaping () async throws -> Library.Shelf) {
        if page=="dashboard",state["model"] != nil {
            // Retain the current artwork and focus while the next shelf is fetched.
            state["page"]="loading"
            state["loadingShelf"]=true
            state["loadingLibrary"]=openingLibrary
            changed()
        } else {
            show("loading","Loading library")
        }
        run {
            var next = try await work()
            while next.more, next.nextOffset == nil, !next.items.isEmpty, let active=self.library {
                try Task.checkCancellation()
                let chunk=try await active.page(next.title,next.path,next.start+next.items.count)
                guard !chunk.items.isEmpty,chunk.items.first?["ratingKey"] as? String != next.items.first?["ratingKey"] as? String else { break }
                next.items += chunk.items
                next.more=chunk.more
            }
            try Task.checkCancellation()
            guard next.explore || !next.items.isEmpty || next.query != nil || !next.seasons.isEmpty || ["Recommended","Collections","Watch history","Favorites"].contains(next.title) || next.title.hasPrefix("Search · ") else {
                self.show("empty","No titles found","Try another library or search term.")
                return
            }
            if self.shelf.home { self.homeSnapshot=self.shelf }
            if !replace { self.parents.append(self.shelf) }
            let fromPicker = replace ? self.shelf.fromPicker : (openingLibrary || self.listing)
            self.shelf = next
            self.shelf.fromPicker = fromPicker
            self.listing = false
            self.browse()
            if next.nextOffset != nil { self.fillLibrary(next) }
            if !next.pendingHubs.isEmpty { self.fillExplore(next) }
        }
    }
    private var libraryFill:Task<Void,Never>?
    private var exploreFill:Task<Void,Never>?
    private func fillLibrary(_ first:Library.Shelf) {
        guard let library, let offset=first.nextOffset, let id=first.sectionID, let query=first.query else { return }
        libraryFill?.cancel()
        libraryFill = Task { @MainActor [weak self] in
            let rest = try? await library.section(id,title:first.title,query:query,start:offset)
            guard let self, !Task.isCancelled else { return }
            // Keep any metadata or extras fetched while the user browsed the first rows.
            func finish(_ page:inout Library.Shelf) {
                page.nextOffset=nil
                page.fillFailed=rest == nil
                guard let rest else { return }
                let end=page.extrasStart ?? page.items.count
                page.items.insert(contentsOf:rest.items,at:end)
                if page.extrasStart != nil { page.extrasStart=end+rest.items.count }
            }
            if self.shelf.scope == first.scope {
                finish(&self.shelf)
                if self.page=="dashboard" && !self.listing { self.displayDashboard() }
            } else if let i=self.parents.firstIndex(where:{$0.scope==first.scope}) {
                finish(&self.parents[i])
            }
        }
    }
    private func turnPage(_ offset:Int) {
        guard let library else { return }
        let old = shelf
        fetch(replace:true) {
            var next = try await library.page(old.title,old.path,offset)
            next.sectionID = old.sectionID
            next.query = old.query
            if offset < old.start { next.selected = max(0,next.items.count-1) }
            return next
        }
    }
    private func libraryList() {
        listing = true
        displayDashboard()
    }
    private func openSelected(parent:Row?=nil,target:String?=nil) {
        let current=parent ?? self.current
        guard let library,let key = current["ratingKey"] as? String,Library.safe(key) else { return }
        let type = current["type"] as? String
        if type == "show" || type == "season" || type == "collection" {
            let title = current["title"] as? String ?? "Episodes"
            let parent = type == "collection" ? "collections" : "metadata"
            let path = service == .plex ? "/library/\(parent)/\(key)/children" :
                "/Users/\(library.user)/Items?ParentId=\(key)&Recursive=false&IncludeItemTypes=Season,Episode&SortBy=ParentIndexNumber,IndexNumber"
            fetch {
                if type=="collection" { return try await library.collections(key,members:true,title:title) }
                var list=try await library.page(title,path)
                if type=="show" {
                    while list.more && !list.items.isEmpty {
                        let more=try await library.page(title,path,list.items.count)
                        if more.items.isEmpty || more.items.first?["ratingKey"] as? String == list.items.first?["ratingKey"] as? String { break }
                        list.items += more.items
                        list.more=more.more
                    }
                    let seasons=list.items.filter { $0["type"] as? String == "season" }
                    if !seasons.isEmpty {
                        let first=seasons.firstIndex { ($0["index"] as? Int ?? 1)>0 } ?? 0
                        let initial:Int
                        if let target {
                            guard let match=seasons.firstIndex(where:{ $0["ratingKey"] as? String == target }) else { throw Problem.empty }
                            initial=match
                        } else if self.preferences["showStart"] as? String == "Show Overview" {
                            initial=first
                        } else {
                            initial=seasons.firstIndex { season in
                                guard (season["index"] as? Int ?? 1)>0 else { return false }
                                if let left=season["unwatchedCount"] as? Int { return left>0 }
                                if let count=season["leafCount"] as? Int { return count>(season["viewedLeafCount"] as? Int ?? 0) }
                                return (season["viewCount"] as? Int ?? 0)==0
                            } ?? first
                        }
                        return try await library.episodes(title,seasons,initial,library.relatedShows(key))
                    }
                }
                return list
            }
            return
        }
        let offset = savedOffset(current)
        if offset < 1 { resolve(0); return }
        menu([("Resume at "+clock(offset),{self.resolve(offset)}),("Play from start",{self.resolve(0)})])
    }
    private func resolve(_ offset:Int, audioChoice:Int = -1, subtitleChoice:Int = -1, version:String?=nil) {
        guard let library,let key = current["ratingKey"] as? String else { return }
        deliveryOverride = nil
        episodeQueue = []
        queueIndex = -1
        started = ProcessInfo.processInfo.systemUptime
        let minutes = preferences["sleep"] as? Int ?? 0
        sleepDeadline = minutes > 0 ? ProcessInfo.processInfo.systemUptime + Double(minutes)*60 : nil
        show("prepare","Opening video")
        run {
            let detail = try await library.info(key,version:version)
            try Task.checkCancellation()
            guard Self.media(detail) != nil else { throw Problem.empty }
            self.shelf.items[self.shelf.selected] = detail
            let offset = max(0,offset-(self.preferences["rewind"] as? Int ?? 0))
            self.pendingPosition = offset
            self.skippedMarkers.removeAll()
            self.position = offset
            self.lastReport = offset
            self.reportSession = UUID().uuidString.replacingOccurrences(of:"-",with:"")
            self.reportStarted = false
            self.play(audioChoice:audioChoice,subtitleChoice:subtitleChoice)
            let ordering = self.preferences["specialsOrder"] as? String ?? "Server order"
            if self.service != .plex, let season=detail["seasonId"] as? String, !season.isEmpty {
                Task { @MainActor in
                    let show = detail["seriesId"] as? String ?? ""
                    let whole = ordering != "Server order" && !show.isEmpty
                    guard let episodes=try? await library.episodes(whole ? show : season, series:whole) else { return }
                    let list = Library.orderedEpisodes(episodes,ordering)
                    guard let at=list.firstIndex(where:{ $0["ratingKey"] as? String == key }),
                          self.page=="player" || self.page=="prepare", self.current["ratingKey"] as? String==key else { return }
                    self.episodeQueue=list
                    self.queueIndex=at
                    if self.page=="player" { self.playerText();self.changed() }
                }
            } else if self.service == .plex, detail["type"] as? String == "episode",
               let parent = detail["parentRatingKey"] as? String, Int(parent) != nil {
                Task { @MainActor in
                    let show = detail["grandparentRatingKey"] as? String ?? ""
                    let path = Int(show) == nil ? parent+"/children" : show+"/allLeaves"
                    guard let box = try? await library.get("/library/metadata/"+path),
                          let episodes = box["Metadata"] as? [Row] else { return }
                    let list = Library.orderedEpisodes(episodes,ordering)
                    guard let at = list.firstIndex(where:{ $0["ratingKey"] as? String == key }),
                          self.page == "player" || self.page == "prepare",
                          self.current["ratingKey"] as? String == key else { return }
                    self.episodeQueue = list
                    self.queueIndex = at
                    if self.page == "player" { self.playerText();self.changed() }
                }
            }
        }
    }
    private func accountMenu() {
        if service != .plex { show("account",service.rawValue,"Signed in","Up   Media services     Down   Sign out     Menu   Back"); return }
        state = ["page":"account","selection":server,"serverNames":servers.map { $0["name"] as? String ?? "Plex" }]
        mark("account")
        changed()
    }
    private var seekSerial = 0
    private var selectedAudio:Int?
    private static func sidecar(_ streams:[Row]) -> Row? {
        streams.first { stream in
            guard stream["streamType"] as? Int == 3,stream["selected"] as? Bool == true,
                  let path=stream["key"] as? String else { return false }
            return path.range(of:"^/library/streams/[0-9]+$",options:.regularExpression) != nil
        }
    }
    private var selectedSubtitle:Int?
    private var captionRendition = false
    private var sourceTracks = [Row]()
    private var mode = ""
    private var issuedSeek = -1
    private var restarting = false
    private var trackMessage = ""

    private func play(retry: Bool = false, skipFile:Bool = false, paused:Bool = false, audioChoice:Int = -1, subtitleChoice:Int = -1) {
        guard let library,let media = Self.media(current),let id = current["ratingKey"] as? String,
              let file = (media["Part"] as? [Row])?.first,let part = file["key"] as? String else { return }
        let tag = Self.fingerprint(library,id)
        let video = (file["Stream"] as? [Row])?.first { $0["streamType"] as? Int == 1 }
        let profile = video?["DOVIProfile"] as? Int ?? 0
        let hdr = (video?["colorTrc"] as? String ?? "").contains("2084")
        let width = media["width"] as? Int ?? 0
        let channels = media["audioChannels"] as? Int ?? 0
        if !retry && !restarting {
            sourceTracks = (file["Stream"] as? [Row] ?? []).filter { $0["key"] == nil }
            func streamID(_ type:Int,_ choice:Int) -> Int? {
                let rows = sourceTracks.filter { $0["streamType"] as? Int == type }
                if choice < 0 { return rows.first { $0["selected"] as? Bool == true }?["id"] as? Int }
                guard choice > 0, choice <= rows.count else { return nil }
                return rows[choice-1]["id"] as? Int
            }
            selectedAudio = streamID(2,audioChoice)
            selectedSubtitle = streamID(3,subtitleChoice)
            if subtitleChoice<0,service == .plex,let side=Self.sidecar(file["Stream"] as? [Row] ?? []) {
                selectedSubtitle=side["id"] as? Int
            }
            captionRendition = false
            trackMessage = ""
            mark("available-\(sourceTracks.filter { $0["streamType"] as? Int == 2 }.count)-\(sourceTracks.filter { $0["streamType"] as? Int == 3 }.count)")
            mark("source-\(width)-dv\(profile)-pq\(hdr ? 1:0)-channels\(channels)")

        }
        var delivery = (deliveryOverride ?? (preferences["videoDelivery"] as? String) ?? "Automatic")
        let copyAudio = preferences["directAudio"] as? Bool != false
        var limit = min(40,max(2,preferences["quality"] as? Int ?? 8))
        #if os(iOS)
        if deliveryOverride == nil, let cap=preferences["cellularLimit"] as? Int,
           [2,4,8,12,20].contains(cap), monitor?.currentPath.usesInterfaceType(.cellular)==true {
            delivery="Transcode"
            limit=cap
        }
        #endif
        if preferences["onlyDirect"] as? Bool == true {
            guard !retry, !skipFile, part.hasPrefix("/") else {
                show("failed","Direct Play Unavailable")
                return
            }
            mark("direct")
            mode = "Direct Play"
            retried = true
            previousSecond = -1
            videoReady = false
            progressSeen = false
            seeking = pendingPosition
            seekSerial += 1
            present(base+part,direct:true)
            return
        }
        let allowCopy = delivery != "Transcode"
        let direct = allowCopy && copyAudio && delivery == "Automatic" && !captionRendition && !retry && !skipFile && part.hasPrefix("/")
        let remux = service == .plex && allowCopy && !retry && profile != 7 && selectedSubtitle == nil
        previousSecond = -1
        videoReady = false
        progressSeen = false
        retried = retry
        seeking = pendingPosition
        seekSerial += 1
        audio = []
        captions = []
        trackIndex = 0
        subtitleIndex = -1
        issuedSeek = -1
        if direct {
            mark("direct")
            mode = "Direct Play"
            present(base+part,direct:true)
            return
        }
        let sid = UUID().uuidString
        session = sid
        show("prepare","Starting "+service.rawValue+" playback")
        if service != .plex {
            let high = allowCopy && !captionRendition && !retry && profile != 7
            mode = high ? "HLS · Original quality requested" : "HLS · Compatibility"
            mark(high ? "original-hls":"compatible-hls")
            guard let address = try? library.stream(current,session:sid,original:high,audio:selectedAudio,subtitle:selectedSubtitle,copyAudio:copyAudio,limit:limit) else { playbackFailed(); return }
            if service == .emby && high {
                // Some Emby masters advertise no compatible variant to AVPlayer
                // even when the original video can play in a media playlist.
                run {
                    do {
                        guard let url = URL(string:address) else { throw Problem.offline }
                        var request = URLRequest(url:url,timeoutInterval:12)
                        request.allHTTPHeaderFields = library.headers
                        let playlist = try await self.variant(request)
                        try Task.checkCancellation()
                        self.present(playlist,direct:false)
                    } catch {
                        try Task.checkCancellation()
                        self.playbackFailed()
                    }
                }
            } else { present(address,direct:false) }
            return
        }
        let high = remux
        let target = high ?
            "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mp4&videoCodec=h264,hevc&audioCodec=aac,ac3,eac3)" :
            "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)"
        var params = ["path":"/library/metadata/"+id,"mediaIndex":String(media["mediaIndex"] as? Int ?? 0),"partIndex":"0",
            "protocol":"hls","directPlay":"0","directStream":high ? "1":"0","directStreamAudio":high && copyAudio ? "1":"0",
            "session":sid,"X-Plex-Session-Identifier":sid,"X-Plex-Platform":"Generic",
            "X-Plex-Client-Identifier":client,"X-Plex-Product":Library.plexProduct,"X-Plex-Version":Library.appVersion,
            "X-Plex-Client-Profile-Name":"Generic","X-Plex-Client-Profile-Extra":target,
            "subtitles":selectedSubtitle == nil ? "none":"burn","location":"lan","hasMDE":"1","fastSeek":"1"]
        #if os(iOS)
        // Plex primes segments at this absolute time and advertises EXT-X-START.
        if pendingPosition > 0 { params["offset"] = String(pendingPosition) }
        #endif
        if !high {
            params["videoResolution"] = limit <= 4 ? "1280x720" : "1920x1080"
            params["maxVideoBitrate"] = String(limit*1000)
            params["videoQuality"] = "100"
        }
        if let selectedAudio { params["audioStreamID"] = String(selectedAudio) }
        if let selectedSubtitle { params["subtitleStreamID"] = String(selectedSubtitle) }
        var url = URLComponents(string:base+"/video/:/transcode/universal/start.m3u8")!
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn:"-._~"))
        let ordered = ["path"] + params.keys.filter { $0 != "path" && !$0.hasPrefix("X-") }.sorted()
            + params.keys.filter { $0.hasPrefix("X-") }.sorted()
        url.percentEncodedQuery = ordered.map { key in
            key + "=" + params[key]!.addingPercentEncoding(withAllowedCharacters:allowed)!
        }.joined(separator:"&")
        let address = url.url!.absoluteString
        mode = high ? "Original quality HLS" : "HLS"
        mark(high ? "original-hls":"compatible-hls")
        run {
            do {
                let playlist = try await self.rendition(address)
                try Task.checkCancellation()
                self.present(playlist,direct:false,paused:paused)
            } catch {
                try Task.checkCancellation()
                self.playbackFailed()
            }
        }
    }
    private func present(_ address:String,direct:Bool,guest:Library?=nil,paused:Bool=false) {
        guard library != nil || (cachedRow != nil && URL(string:address)?.isFileURL == true) else { return }
        watchStartup()
        state = ["page":"player","title":liveTimeline == nil ? (current["title"] as? String ?? service.rawValue) : "Live TV","paused":paused,
                 "url":address,"headers":cachedRow != nil && guest == nil ? [String:String]() : guest?.headers ?? (service == .plex ? ["X-Plex-Token":access,"X-Plex-Product":Library.plexProduct,"X-Plex-Device-Name":Library.plexProduct] : library?.headers ?? [:]),
                 "preferences":preferences,"muted":false,"mode":mode,"direct":direct,"seek":seeking,"serial":seekSerial]
        if songPositionKey != nil {
            var audio=preferences
            audio["volume"]=preferences["musicVolume"] ?? 100
            audio["speed"]=1
            audio["passthrough"]=false
            state["preferences"]=audio
        }
        if let guest { state["castService"]=guest.service.rawValue }
        if direct && liveTimeline == nil {
            state["mpv"]=UUID().uuidString
            func index(_ type:Int,_ id:Int?,_ fallback:Int)->Int {
                let rows=sourceTracks.filter { $0["streamType"] as? Int == type }
                if let id { return rows.firstIndex { $0["id"] as? Int == id } ?? fallback }
                return type == 2 ? (rows.firstIndex { $0["selected"] as? Bool == true } ?? fallback) : fallback
            }
            trackIndex=index(2,selectedAudio,0)
            subtitleIndex=index(3,selectedSubtitle,-1)
            if service == .plex,guest==nil,cachedRow==nil,let selectedSubtitle,
               let file=(Self.media(current)?["Part"] as? [Row])?.first,
               let side=Self.sidecar(file["Stream"] as? [Row] ?? []),
               side["id"] as? Int == selectedSubtitle,let path=side["key"] as? String {
                let codec=side["codec"] as? String ?? "srt"
                let ext=["srt","ssa","ass","vtt"].contains(codec) ? codec:"srt"
                state["subtitleFile"]=base+path+"."+ext+"?encoding=utf-8"
                subtitleIndex=sourceTracks.filter { $0["streamType"] as? Int == 3 }.count
            }
            state["audioIndex"]=trackIndex
            state["captionIndex"]=subtitleIndex
            selectedAudio=nil
            selectedSubtitle=nil
        }
        playerText()
        changed()
        // A cast can be from a different account and server than the Home selection.
        if let guest,let session=state["mpv"] as? String {
            let row=current
            Task { [weak self] in
                guard let data=try? await guest.logo(row),let image=UIImage(data:data),
                      let self,self.received,self.state["mpv"] as? String == session else { return }
                let handle=session+":logo"
                self.castLogo=(handle,image)
                self.state["playerLogo"]=handle
                self.changed()
            }
        }
    }
    private func playerText() {
        state["position"] = position
        state["live"] = liveTimeline != nil
        if liveTimeline == nil {
            state["summary"] = current["summary"] as? String
            state["series"] = current["grandparentTitle"] as? String ?? ""
            if current["type"] as? String == "episode" {
                let season = (current["parentIndex"] as? Int).map { "S"+String($0) }
                let episode = (current["index"] as? Int).map { "E"+String($0) }
                let number = [season,episode].compactMap { $0 }.joined(separator:" ")
                state["episodeLabel"] = [number,current["title"] as? String ?? ""].filter { !$0.isEmpty }.joined(separator:" · ")
            }
            state["library"] = current["librarySectionTitle"] as? String ?? shelf.title
            state["queueIndex"] = queueIndex
            state["music"] = songRow != nil
            state["artScope"] = shelf.scope
            if cachedRow == nil && songRow == nil { state["playerLogo"] = shelf.scope+":"+String(shelf.selected)+":logo" }
            if let media = Self.media(current) {
                state["sourceDiagnostics"] = media.filter { ["videoCodec","audioCodec","audioChannels"].contains($0.key) && !($0.value is NSNull) }
                state["fileInfo"] = ["container","videoCodec","videoFrameRate","audioCodec","audioChannels","bitrate"].compactMap { key -> String? in
                    guard let value=media[key], !(value is NSNull) else { return nil }
                    let labels=["container":"Container","videoCodec":"Video","videoFrameRate":"Frame Rate","audioCodec":"Audio","audioChannels":"Channels","bitrate":"kbps"]
                    return (labels[key] ?? key)+" · "+String(describing:value)
                }
            }
            if (state["queue"] as? [String])?.count != episodeQueue.count {
                state["queue"] = episodeQueue.map { $0["title"] as? String ?? "Episode" }
            }
            state["next"] = episodeQueue.indices.contains(queueIndex+1) ? episodeQueue[queueIndex+1]["title"] as? String : nil
            state["canChangeQuality"] = songRow == nil && cachedRow == nil
            state["quality"] = deliveryOverride ?? (preferences["videoDelivery"] as? String) ?? "Automatic"
            state["duration"] = (current["duration"] as? Int ?? 0)/1000
            if state["chapters"] == nil {
                state["markers"] = ((current["Marker"] as? [Row]) ?? []).map { m -> Row in
                    ["type":m["type"] as? String ?? "", "start":Double(m["startTimeOffset"] as? Int ?? 0)/1000,
                     "end":Double(m["endTimeOffset"] as? Int ?? 0)/1000]
                }
                let list = (current["Chapter"] as? [Row]) ?? []
                state["chapters"] = list.enumerated().map { i,chapter -> Row in
                    ["title":chapter["title"] as? String ?? "Chapter "+String(i+1),
                     "time":Double(chapter["startTimeOffset"] as? Int ?? 0)/1000]
                }
            }
        }
        // Once started, keep the overlay mounted while a seek awaits its first sample.
        state["controlsReady"] = progressSeen
        if liveTimeline != nil {
            state["title"] = "Live TV"
            state["mode"] = "Live TV   "+clock(position)
            state["progressing"] = progressSeen
            state["hint"] = "Select   Pause or resume     Menu   Back"
            return
        }
        let length = (current["duration"] as? Int ?? 0)/1000
        state["mode"] = "\(mode)   \(clock(position)) / \(clock(length))"
        state["progressing"] = progressSeen && issuedSeek < 0
        state["hint"] = trackMessage.isEmpty ? "← →   Seek 10s     ↑   Audio     ↓   Subtitles" : trackMessage
    }
    private func seek(_ seconds:Int) {
        let duration = (current["duration"] as? Int ?? 0)/1000
        seeking = max(0,min(max(0,duration-1),seconds))
        if duration == 0 { seeking = max(0,seconds) }
        seekSerial += 1
        state["seek"] = seeking
        state["serial"] = seekSerial
        issuedSeek = seeking
        #if os(iOS)
        // A stalled Plex transcoder may never supply the segment AVPlayer
        // requested. Recover once, only for the same outstanding VOD seek.
        if service == .plex, liveTimeline == nil, let sid = session, state["direct"] as? Bool == false {
            let serial = seekSerial
            Task {
                try? await Task.sleep(nanoseconds:5_000_000_000)
                guard page == "player", session == sid, seekSerial == serial,
                      issuedSeek >= 0, abs(position-issuedSeek) > 2 else { return }
                let paused = state["paused"] as? Bool == true
                pendingPosition = issuedSeek
                stop()
                restarting = true
                play(retry:retried,skipFile:true,paused:paused)
                restarting = false
            }
        }
        #endif
        trackMessage = ""
        playerText()
        mark("seek-\(seeking)")
        changed()
    }
    #if canImport(FelzyKit)
    private func prepareServices(_ library:Library) -> String {
        let owner=Data(SHA256.hash(data:Data(layoutKey(library).utf8))).base64EncodedString()
        if integrations == nil || integrationOwner != owner {
            integrations?.close()
            let defaults=UserDefaults.standard
            var linked=[String]()
            func primary(_ value:Library,_ scope:String)->Bool {
                let key="services-member-"+value.service.rawValue
                guard value.service != .plex || profileName != nil else { return false }
                if defaults.string(forKey:key)==nil { defaults.set(scope,forKey:key) }
                return defaults.string(forKey:key)==scope
            }
            if primary(library,owner) {
                linked.append(owner)
                for service in Service.allCases where service != library.service && service != .plex {
                    guard let saved=try? Library.saved(service,client:client) else { continue }
                    let scope=Data(SHA256.hash(data:Data(layoutKey(saved).utf8))).base64EncodedString()
                    if primary(saved,scope){linked.append(scope)}
                }
            }
            integrations=AppleServices(owner:owner,version:Library.appVersion,linked:linked)
            integrationOwner=owner
            serviceView=nil
        }
        return owner
    }
    #endif

    private func history(_ library:Library,_ row:Row,_ watched:Bool,manual:Bool=false,playback:String?=nil,percent:Double=0) {
        #if canImport(FelzyKit)
        guard let kind=row["type"] as? String, ["episode","movie"].contains(kind) else { return }
        let series=kind=="episode"
        guard let key=(series ? (row["grandparentRatingKey"] ?? row["seriesId"]):row["ratingKey"]) as? String,
              Library.safe(key) else { return }
        let owner=prepareServices(library)
        integrations?.historyEnabled { [weak self] enabled in
            guard enabled.boolValue else { return }
            Task { @MainActor in
                guard let self, self.integrationOwner==owner else { return }
                var event:Row=["watched":watched,"manual":manual,"server":library.service == .plex ? "Plex-"+library.id : library.service.rawValue]
                if let playback { event["playback"]=playback; event["percent"]=percent }
                if series {
                    guard let episode=row["index"] as? Int, let season=row["parentIndex"] as? Int else { return }
                    event["episode"]=episode
                    event["season"]=season
                }
                if library.service == .plex {
                    let box=try? await library.get("/library/metadata/"+key+"?includeGuids=1")
                    event["guids"]=(box?["Metadata"] as? [Row])?.first?["Guid"]
                    if let id=(box?["Metadata"] as? [Row])?.first?["librarySectionID"] ?? row["librarySectionID"] {
                        event["library"]=String(describing:id)
                    }
                } else {
                    let box=try? await library.get("/Users/"+library.user+"/Items/"+key+"?Fields=ProviderIds")
                    event["providers"]=box?["ProviderIds"]
                    let parents=try? await library.get("/Items/"+key+"/Ancestors?userId="+Library.escape(library.user))
                    event["library"]=(parents?["Items"] as? [Row])?.first { $0["Type"] as? String=="CollectionFolder" }?["Id"]
                }
                guard self.integrationOwner==owner,let bytes=try? JSONSerialization.data(withJSONObject:event),
                      let json=String(data:bytes,encoding:.utf8) else { return }
                self.integrations?.record(event:json)
            }
        }
        #endif
    }

    private var subtitleResults:(String,[Row])?
    private var songPositionKey:String?
    private func report(_ status:String,ended:Bool=false) {
        // A cast uses a cached row for presentation, but its timeline belongs
        // exclusively to the sender. Never fall through to local history.
        if let guest=castGuest {
            guard let row=cachedRow,progressSeen,position>0,issuedSeek<0 else { return }
            lastReport=position
            reportStarted=true
            guard guest.service == .plex else { return }
            let prior=reports,at=position
            reports=Task {
                await prior?.value
                await guest.timeline(row,at,status)
            }
            return
        }
        if let key=songPositionKey {
            lastReport=position
            if preferences["resumeMusic"] as? Bool != false {
                UserDefaults.standard.set(ended ? 0:max(0,position),forKey:key)
            }
            return
        }
        #if os(iOS)
        if let file=downloadFile,var row=cachedRow,progressSeen,position>0,issuedSeek<0 {
            lastReport=position
            reportStarted=true
            let length=(row["duration"] as? Int ?? 0)/1000
            // EOF can arrive between player ticks. Queue the full duration
            // even when the last sample was a second short.
            row["resume"]=ended || (length>0 && position>=length-2) ? 0:position
            row["seconds"]=ended && length>0 ? length:position
            row["completedDownload"]=ended && preferences["removeWatched"] as? Bool == true
            row["pending"]=Date().timeIntervalSince1970
            if let bytes=try? JSONSerialization.data(withJSONObject:row),
               (try? bytes.write(to:file,options:.atomic)) != nil {
                cachedRow=row
                if status != "playing" { scheduleSync() }
            }
        }
        #endif
        if cachedRow != nil { return }
        if let path = liveTimeline,let library {
            guard library.service == .plex else { return }
            let at = position*1000
            lastReport = position
            Task { _ = try? await library.get(path+"&state=\(status)&time=\(at)&duration=\(at)&playbackTime=\(at)",post:[:]) }
            return
        }
        guard let library,position > 0 else { return }
        let row = current
        let durationMs=row["duration"] as? Int ?? 0
        if durationMs>0 && (status != trackerState || ended) {
            trackerState=status=="stopped" ? "" : status
            let event=status=="stopped" || ended ? "STOP" : status=="paused" ? "PAUSE" : "START"
            history(library,row,ended,playback:event,percent:ended ? 100 : min(100,Double(position)*100000/Double(durationMs)))
        } else if ended { history(library,row,true) }
        // EOF can arrive between ticks. Preserve the actual position on manual stop.
        let at = ended && durationMs > 0 ? (durationMs+999)/1000 : position
        lastReport = at
        if status == "stopped" {
            watchingRefresh?.cancel()
            watchingRefresh=nil
            pendingWatching=(library.homeIdentity,ended ? row["ratingKey"] as? String : nil)
            let duration = durationMs/1000
            let offset = ended || (duration > 0 && position >= duration-2) ? 0 : at
            for i in shelf.items.indices where (shelf.items[i]["ratingKey"] as? String) == (row["ratingKey"] as? String) {
                shelf.items[i]["viewOffset"] = offset*1000
            }
            if shelf.home { homeSnapshot=shelf }
            if service != .plex {
                UserDefaults.standard.set(["offset":offset,"session":reportSession],forKey:resumeKey(row))
            }
        }
        let prior = reports
        let sid = reportSession, key = resumeKey(row), first = !reportStarted
        let method = mode == "Direct Play" ? "DirectPlay" : (mode == "Direct Stream" ? "DirectStream" : "Transcode")
        reportStarted = true
        reports = Task {
            await prior?.value
            if library.service == .plex {
                await library.timeline(row,at,status)
                return
            }
            guard let id = row["ratingKey"] as? String, !sid.isEmpty else { return }
            var body:Row = ["ItemId":id,"PlaySessionId":sid,"CanSeek":true,"IsPaused":status=="paused",
                            "PositionTicks":at*10_000_000,"PlayMethod":method]
            if let source = row["source"] as? String, !source.isEmpty { body["MediaSourceId"] = source }
            do {
                if first { _ = try await library.get("/Sessions/Playing",post:body) }
                if status == "stopped" {
                    _ = try await library.get("/Sessions/Playing/Stopped",post:body)
                    if UserDefaults.standard.dictionary(forKey:key)?["session"] as? String == sid {
                        UserDefaults.standard.removeObject(forKey:key)
                    }
                } else if !first {
                    _ = try await library.get("/Sessions/Playing/Progress",post:body)
                }
            } catch { mark("session-report-failed") }
        }
    }
    private func resumeKey(_ row:Row) -> String {
        let label = (library?.id ?? "")+":"+(library?.user ?? "")+":"+(row["ratingKey"] as? String ?? "")
        return "resume."+SHA256.hash(data:Data(label.utf8)).prefix(16).map { String(format:"%02x",$0) }.joined()
    }
    private func restartRendition() {
        pendingPosition = position
        stop()
        restarting = true
        play()
        restarting = false
    }
    private func track(_ sound:Bool, requested:Int? = nil) {
        let tracks = sourceTracks.filter { $0["streamType"] as? Int == (sound ? 2 : 3) && $0["id"] is Int }
        let names = sound ? audio : captions
        if sound && max(names.count,tracks.count) == 1 {
            trackMessage = "One audio track"
            mark("single-audio")
        } else if !names.isEmpty && (names.count >= tracks.count || service != .plex)
                  && (sound ? selectedAudio : selectedSubtitle) == nil {
            let next = requested ?? (sound ? (trackIndex+1)%names.count : (subtitleIndex+2)%(names.count+1)-1)
            guard names.indices.contains(next) || (!sound && next == -1) else { return }
            if !sound && captionRendition && next == -1 {
                captionRendition = false
                mark("caption-0")
                trackMessage = "Subtitles · Off"
                restartRendition()
                return
            }
            if sound { trackIndex = next } else { subtitleIndex = next }
            state[sound ? "audioIndex" : "captionIndex"] = next
            trackMessage = (sound ? "Audio · " : "Subtitles · ")+(next < 0 ? "Off" : names[next])
            mark(sound ? "audio-\(next)" : "caption-\(next+1)")
        } else if !sound && service != .plex && !tracks.isEmpty {
            // The Emby video-only playlist has no legible group. Ask for the
            // compatible master and use the tracks AVPlayer actually exposes.
            captionRendition.toggle()
            trackMessage = captionRendition ? "Loading subtitles" : "Subtitles · Off"
            restartRendition()
            return
        } else if !tracks.isEmpty {
            let selected = sound ? selectedAudio : selectedSubtitle
            let old = selected.flatMap { id in tracks.firstIndex { ($0["id"] as? Int) == id } } ??
                (sound ? tracks.firstIndex { ($0["selected"] as? Bool) == true } ?? 0 : -1)
            let next = requested ?? (sound ? (old+1)%tracks.count : (old+2)%(tracks.count+1)-1)
            guard tracks.indices.contains(next) || (!sound && next == -1) else { return }
            let choice:Row = next < 0 ? [:] : tracks[next]
            let id = choice["id"] as? Int
            trackMessage = (sound ? "Audio · " : "Subtitles · ")+(choice["displayTitle"] as? String ?? (id == nil ? "Off" : "Track \(next+1)"))
            mark(sound ? "audio-\(next)" : "caption-\(next+1)")
            if service != .plex {
                // Stream indexes are scoped to the new session. No account
                // preference is changed.
                selectedAudio = id
                restartRendition()
                return
            }
            if let library,let media = Self.media(current),
                      let file = (media["Part"] as? [Row])?.first,let part = file["id"] as? Int {
                pendingPosition = position
                stop()
                show("prepare","Changing track",trackMessage)
                run {
                    try await library.selectStream(part:part,audio:sound,id:id ?? 0)
                    if sound { self.selectedAudio = id } else { self.selectedSubtitle = id }
                    self.restarting = true
                    self.play()
                    self.restarting = false
                }
                return
            } else { trackMessage = "Unable to change tracks" }
        } else { trackMessage = sound ? "No alternate audio" : "No subtitle tracks" }
        playerText()
        changed()
    }
    @objc static func tracks(_ sound:[String],captions:[String]) {
        guard lab.page == "player" else { return }
        if lab.liveTimeline == nil {
            for type in [2,3] {
                let local = type == 2 ? sound : captions
                let remote = lab.sourceTracks.filter { $0["streamType"] as? Int == type && $0["id"] is Int }
                let choices = local.count >= remote.count || lab.service != .plex ? local :
                    remote.map { $0["displayTitle"] as? String ?? "Track" }
                lab.state[type == 2 ? "soundNames":"captionNames"] = choices
            }
        }
        lab.audio = sound
        lab.captions = captions
        if lab.captionRendition {
            if let first = captions.first {
                lab.subtitleIndex = 0
                lab.state["captionIndex"] = 0
                lab.trackMessage = "Subtitles · "+first
                lab.mark("caption-1")
            } else {
                lab.trackMessage = "No subtitles available · Down to return"
                lab.mark("no-captions")
            }
            lab.playerText()
            lab.changed()
        }
        lab.changed()
        lab.mark("tracks-\(sound.count)-\(captions.count)")
    }
    private func rendition(_ address:String) async throws -> String {
        guard let url = URL(string:address) else { throw Problem.offline }
        var req = URLRequest(url:url,timeoutInterval:12)
        req.setValue(access,forHTTPHeaderField:"X-Plex-Token")
        req.setValue(Library.plexProduct,forHTTPHeaderField:"X-Plex-Product")
        req.setValue("application/json",forHTTPHeaderField:"Accept")
        // Let Plex resolve the transcode profile using the same session
        // and query before requesting the HLS master.
        var decision = req
        decision.url = URL(string:address.replacingOccurrences(of:"start.m3u8?",with:"decision?"))
        let (decisionData,status) = try await http.data(for:decision)
        try Task.checkCancellation()
        let result = (status as? HTTPURLResponse)?.statusCode ?? 0
        mark("decision-\(result)")
        guard result == 200 else { throw Problem.offline }
        if let root = try? JSONSerialization.jsonObject(with:decisionData) as? Row,
           let box = root["MediaContainer"] as? Row,
           let item = (box["Metadata"] as? [Row])?.first,
           let media = (item["Media"] as? [Row])?.first,
           let part = (media["Part"] as? [Row])?.first {
            let streams = part["Stream"] as? [Row] ?? []
            let copyVideo = streams.contains { $0["streamType"] as? Int == 1 && $0["decision"] as? String == "copy" }
            let copyAudio = streams.contains { $0["streamType"] as? Int == 2 && $0["decision"] as? String == "copy" }
            mark("copy-video-\(copyVideo ? 1:0)-audio-\(copyAudio ? 1:0)")
            if let selectedAudio {
                let actual = streams.contains { $0["id"] as? Int == selectedAudio && $0["selected"] as? Bool == true }
                mark(actual ? "sound-confirmed":"sound-unconfirmed")
                if !actual && selectedSubtitle == nil { trackMessage = "Server did not confirm audio selection" }
            }
            if let selectedSubtitle {
                let actual = streams.contains { $0["id"] as? Int == selectedSubtitle &&
                    ($0["decision"] as? String == "burn" || $0["selected"] as? Bool == true) }
                mark(actual ? "subs-confirmed":"subs-unconfirmed")
                if !actual { trackMessage = "Server did not confirm subtitles" }
            }
            mode = copyVideo ? "Direct Stream" : "HLS"
        }
        return try await variant(req)
    }
    private func variant(_ req:URLRequest) async throws -> String {
        guard let url = req.url else { throw Problem.offline }
        let (data,response) = try await http.data(for:req)
        try Task.checkCancellation()
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        mark("master-\(code)")
        let body = String(decoding:data,as:UTF8.self)
        guard code == 200,body.hasPrefix("#EXTM3U"),body.contains("#EXT-X-STREAM-INF"),
              let line = body.split(whereSeparator:{ $0.isNewline }).first(where:{ !$0.hasPrefix("#") }),
              let playlist = URL(string:String(line),relativeTo:url)?.absoluteURL,
              playlist.scheme == url.scheme,playlist.host == url.host,playlist.port == url.port,
              playlist.user == nil,playlist.password == nil else { throw Problem.offline }
        return playlist.absoluteString
    }
    private func playbackFailed() {
        if cachedRow != nil { let cast=received;stop();show("failed",cast ? "Cast Unavailable":"Download unavailable");return }
        #if os(iOS)
        // A live playlist can fail before its first frame. Release the old
        // encoding and tuner before requesting one fresh stream.
        if liveTimeline != nil, !progressSeen, let path=retryChannel, let library,
           let cleanup=releaseChannel() {
            stop()
            tune(path,library,after:cleanup)
            return
        }
        #endif
        if liveTimeline != nil { stop(); show("failed","Channel unavailable"); return }
        stop()
        if captionRendition && !progressSeen {
            captionRendition = false
            trackMessage = "Subtitle stream unavailable"
            restartRendition()
            return
        }
        if !progressSeen && !retried && state["paused"] as? Bool != true {
            let copyFirst = state["direct"] as? Bool == true
            show("retry","Retrying playback","Opening a new HLS session.")
            run {
                try await Task.sleep(nanoseconds:2_000_000_000)
                self.play(retry:!copyFirst,skipFile:true)
            }
        } else {
            show("failed","Playback failed","Check server transcoding and the connection.","Select   Retry     Menu   Library")
        }
    }
    private var displaySet = false
    private var startupWatch:Task<Void,Never>?
    // An HLS server can return a valid manifest but never deliver video.
    private func watchStartup() {
        startupWatch?.cancel()
        startupWatch = Task {
            try? await Task.sleep(nanoseconds:35_000_000_000)
            guard !Task.isCancelled,page == "player",!progressSeen,
                  state["paused"] as? Bool != true else { return }
            mark("startup-timeout")
            playbackFailed()
        }
    }
    static func mpvBuffering(_ waiting:Bool) {
        let p=lab
        guard p.state["mpv"] != nil,(p.state["buffering"] as? Bool ?? false) != waiting else { return }
        // A cache wait can begin and end without crossing a whole media second.
        p.state["buffering"]=waiting
        p.mark(waiting ? "cache-wait" : "cache-ready")
        p.changed()
    }
    static func mpvStats(_ stats:[String]) {
        if lab.state["mpv"] != nil { lab.state["playbackStats"]=stats }
    }
    static func mpvAudio(_ output:String) {
        guard lab.state["mpv"] != nil else { return }
        if !output.isEmpty { lab.state["outputInfo"]=(lab.state["outputInfo"] as? String ?? "")+" · "+output }
    }
    static func mpvOutput(_ sample:Row) {
        let p=lab
        guard p.songRow == nil,p.state["mpv"] != nil,let w=sample["width"] as? Int,let h=sample["height"] as? Int else { return }
        let hw=sample["hw"] as? String ?? ""
        p.state["outputInfo"]="\(w) × \(h) · \(hw)"
        p.changed()
        #if os(tvOS)
        guard #available(tvOS 17.0,*),p.preferences["match"] as? Bool != false,
              let window=TVPoster.window,window.avDisplayManager.isDisplayCriteriaMatchingEnabled,
              let fps=sample["fps"] as? Double,fps>0,w>0,h>0 else { return }
        let video=p.sourceTracks.first { $0["streamType"] as? Int == 1 }
        let profile=Int(sample["dv"] as? String ?? "") ?? video?["DOVIProfile"] as? Int ?? 0
        let allowDV=p.preferences["disableDolbyVision"] as? Bool != true
        let dv=allowDV && [5,7,8].contains(profile) && hw.contains("videotoolbox")
        let pq=dv || (!allowDV && profile==7) || sample["gamma"] as? String=="pq" || (video?["colorTrc"] as? String ?? "").contains("2084")
        var ext:[CFString:Any]=[:]
        if pq {
            ext[kCMFormatDescriptionExtension_ColorPrimaries]=kCMFormatDescriptionColorPrimaries_ITU_R_2020
            ext[kCMFormatDescriptionExtension_TransferFunction]=kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ
            ext[kCMFormatDescriptionExtension_YCbCrMatrix]=kCMFormatDescriptionYCbCrMatrix_ITU_R_2020
        }
        if dv {
            // The pinned VideoToolbox decoder converts the P7 RPU to P8.1.
            let output=profile==7 ? 8:profile
            let level=video?["DOVILevel"] as? Int ?? 6
            let flags=(output<<9)|((level & 63)<<3)|5
            var record=Data(count:24)
            record[0]=1
            record[2]=UInt8(flags>>8)
            record[3]=UInt8(flags & 255)
            record[4]=output==8 ? 16:0
            ext[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms]=[(output==8 ? "dvvC":"dvcC"):record]
        }
        var description:CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreate(allocator:kCFAllocatorDefault,
            codecType:dv ? kCMVideoCodecType_DolbyVisionHEVC:kCMVideoCodecType_HEVC,
            width:Int32(w),height:Int32(h),extensions:ext as CFDictionary,formatDescriptionOut:&description)==noErr,
            let description else { return }
        p.displaySet=true
        window.avDisplayManager.preferredDisplayCriteria=AVDisplayCriteria(refreshRate:Float(fps),formatDescription:description)
        NSLog("FelzyMPV criteria source=%d dv=%d pq=%d",profile,dv ? 1:0,pq ? 1:0)
        #endif
    }
    private func matchDisplay() {
        guard songRow == nil,let window = TVPoster.window else { return }
        func player(_ layer:CALayer) -> AVPlayerItem? {
            if let active = (layer as? AVPlayerLayer)?.player?.currentItem { return active }
            for child in layer.sublayers ?? [] {
                if let active = player(child) { return active }
            }
            return nil
        }
        guard let item = player(window.layer) else { return }
        // Read only the counter. Access log entries also contain private request URLs.
        if let entries=item.accessLog()?.events, !entries.isEmpty {
            state["rendererDrops"]=entries.reduce(0) { $0 + max(0,$1.numberOfDroppedVideoFrames) }
        } else { state.removeValue(forKey:"rendererDrops") }
        #if os(tvOS)
        state["displaySwitching"]=window.avDisplayManager.isDisplayModeSwitchInProgress
        #endif
        if styledItem !== item {
            styledItem = item
            func color(_ key:String, _ fallback:String, _ alpha:Double) -> [Double] {
                switch preferences[key] as? String ?? fallback {
                case "Black": return [alpha,0,0,0]
                case "Grey": return [alpha,0.47,0.47,0.47]
                case "Yellow": return [alpha,1,0.89,0.4]
                case "Cyan": return [alpha,0.5,0.93,1]
                default: return [alpha,1,1,1]
                }
            }
            let attributes: [String:Any] = [
                kCMTextMarkupAttribute_ForegroundColorARGB as String: color("text","White",1),
                kCMTextMarkupAttribute_CharacterBackgroundColorARGB as String: color("background","Black",Double(preferences["opacity"] as? Int ?? 0)/100),
                kCMTextMarkupAttribute_RelativeFontSize as String: Double(preferences["font"] as? Int ?? 38)*100/38,
                kCMTextMarkupAttribute_BoldStyle as String: preferences["bold"] as? Bool ?? false,
                kCMTextMarkupAttribute_ItalicStyle as String: preferences["italic"] as? Bool ?? false
            ]
            if let rule = AVTextStyleRule(textMarkupAttributes:attributes) { item.textStyleRules = [rule] }
        }
        guard preferences["match"] as? Bool != false,!displaySet else { return }
        let tracks = item.tracks.filter { $0.isEnabled }.compactMap { $0.assetTrack }
        guard let video = tracks.first(where:{ $0.mediaType == .video }),
              let format = video.formatDescriptions.first else { return }
        let description = format as! CMFormatDescription
        let codec = CMFormatDescriptionGetMediaSubType(description)
        let transfer = CMFormatDescriptionGetExtension(description,extensionKey:kCMFormatDescriptionExtension_TransferFunction) as? String
        let pq = transfer == (kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ as String)
        let dv = codec == 0x64766831 || codec == 0x64766865 // dvh1 / dvhe
        let channels = AVAudioSession.sharedInstance().outputNumberOfChannels
        mark("format-dv\(dv ? 1:0)-pq\(pq ? 1:0)-output\(channels)")
        displaySet = true
        #if os(tvOS)
        if #available(tvOS 17.0,*), window.avDisplayManager.isDisplayCriteriaMatchingEnabled {
            window.avDisplayManager.preferredDisplayCriteria = AVDisplayCriteria(
                refreshRate:video.nominalFrameRate,formatDescription:description)
            mark("display-requested")
        }
        #endif
    }
    private func releaseChannel() -> Task<Void,Never>? {
        guard let session,let library,service != .plex else { return nil }
        let stream=liveStreamID
        liveStreamID=nil
        self.session=nil
        return Task {
            await library.endStream(session)
            if let stream { await library.closeChannel(stream) }
        }
    }
    private func stop() {
        songPositionKey=nil
        songRow=nil
        retryChannel=nil
        castGuest=nil
        #if os(iOS)
        downloadFile=nil
        #endif
        cachedRow=nil
        castLogo=nil
        if liveTimeline != nil { report("stopped"); liveTimeline = nil }
        startupWatch?.cancel()
        if displaySet {
        #if os(tvOS)
            TVPoster.window?.avDisplayManager.preferredDisplayCriteria = nil
        #endif
            displaySet = false
        }
        if let session {
            if releaseChannel() != nil { return }
            let path = base+"/video/:/transcode/universal/stop?session="+session
            let key = access
            Task { _ = try? await request(path,key) }
            self.session = nil
        }
    }
    private func chooseRemaining() {
        let saved=Service.allCases.filter { SecItemCopyMatching(Library.entry($0) as CFDictionary,nil)==errSecSuccess }
        if saved.isEmpty { pickProvider();return }
        shelf = .init(title:"Select Server",path:"")
        var entries:[(String,()->Void)]=saved.map { target in
            (target.rawValue,{ self.startService(target) })
        }
        entries.append(("Add Server",{ self.pickProvider() }))
        menu(entries)
    }
    private func close(chooseServer:Bool=false) {
        clearHomeSources()
        task?.cancel()
        stop()
        shelf = .init(title:"",path:"")
        parents.removeAll()
        sections.removeAll()
        choices.removeAll()
        servers.removeAll()
        library = nil
        access = ""
        base = ""
        if chooseServer {
            UserDefaults.standard.removeObject(forKey:"lastService")
            UserDefaults.standard.set(true,forKey:"awaitingServerChoice")
            chooseRemaining()
        } else { pickProvider() }
    }
    private func handle(_ key:String) {
        if inputOpen { return }
        #if os(iOS)
        if key=="listen" && page=="player", progressSeen {
            state["listening"] = state["listening"] as? Bool != true
            changed()
            return
        }
        if key=="pip" && page=="player" { FelzyMpv.current?.startPiP();return }
        #endif
        if key == "start" {
            #if os(iOS)
            observeDownloads()
            #endif
            if UserDefaults.standard.bool(forKey:"awaitingServerChoice") { chooseRemaining();return }
            #if os(iOS)
            if UserDefaults.standard.string(forKey:"lastService")==nil { pickProvider();return }
            #endif
            let last = UserDefaults.standard.string(forKey:"lastService") ?? "Plex"
            startService(Service(rawValue:last) ?? .plex)
            return
        }
        if key.hasPrefix("option:"),let index=Int(key.dropFirst(7)) {
            if page=="menu",choices.indices.contains(index) {menuIndex=index;handle("select")}
            else if page=="provider",let options=state["options"] as? [String],options.indices.contains(index) {
                providerIndex=index;handle("select")
            }
            return
        }
        if page=="account",key.hasPrefix("openServer:"),let i=Int(key.dropFirst(11)),servers.indices.contains(i) {
            server=i
            handle("select")
            return
        }
        if page=="link" && key=="newCode" { startService(.plex);return }
        if key == "background" {
            if page == "retry" || page == "prepare" { task?.cancel(); stop(); browse() }
            if page == "player" {
        #if os(tvOS)
                if songRow == nil && displaySet { TVPoster.window?.avDisplayManager.preferredDisplayCriteria = nil }
        #endif
                displaySet = false
                state["paused"] = true; report("paused"); changed()
            }
            return
        }
        if page == "dashboard" {
            dashboardAction(key)
            return
        }
        if key == "back" {
            task?.cancel()
            if page == "player" || page == "retry" || page == "prepare" || page == "failed" {
                if page == "player",liveTimeline == nil { report("stopped") }
                stop()
                browse()
            } else if library != nil {
                if service == .plex { server = savedServer() }
                if page == "account" { providerIndex = Service.allCases.count; providerMenu() }
                else if page == "confirm" { accountMenu() }
                else { browse() }
            } else if page == "login" { pickProvider() }
            else { close() }
            return
        }
        let step = key == "left" ? -1 : key == "right" ? 1 : 0
        switch page {
        case "menu":
            if key == "down" { handle("back"); return }
            if key == "select" { choices[menuIndex].1() }
            if step != 0 { menuIndex = (menuIndex+step+choices.count)%choices.count; displayMenu() }
        case "provider":
            if key == "up" && library != nil { handle("back"); return }
            if step != 0 {
                let last = Service.allCases.count - (library == nil ? 1 : 0)
                providerIndex = min(last,max(0,providerIndex+step))
                providerMenu()
            }
            if key == "select" {
                if providerIndex == Service.allCases.count { accountMenu() }
                else {
                    let target = Service.allCases[providerIndex]
                    if target == service && library != nil { browse() }
                    else { startService(target) }
                }
            }
        case "login":
            if key == "select" { credentials() }
        case "account":
            if key == "up" { pickProvider() }
            if step != 0 && service == .plex && !servers.isEmpty {
                server = (server+step+servers.count)%servers.count
                accountMenu()
            }
            if key == "select" {
                if service == .plex {
                    library = nil
                    parents.removeAll()
                    show("loading","Opening Plex")
                    run { try await self.load() }
                } else { pickProvider() }
            }
            if key == "down" { show("confirm","Sign out of "+service.rawValue+"?","Select to confirm. Menu to cancel.") }
        case "confirm":
            if key == "select" {
                let result = SecItemDelete(Library.entry(service) as CFDictionary)
                if result == errSecSuccess || result == errSecItemNotFound {
                    if service == .plex { UserDefaults.standard.removeObject(forKey:"plexServer") }
                    close()
                } else { show("error","Could not remove login") }
            }
        case "error","link":
            if key == "up" || (key == "down" && service != .plex) { task?.cancel(); pickProvider(); return }
            if page == "error" {
                if key == "right" && service == .plex { show("confirm","Sign out of "+service.rawValue+"?","Select to confirm.") }
                if key == "select" { startService(service) }
                if key == "down" && !servers.isEmpty { accountMenu() }
            }
        case "failed":
            if key == "select" { resolve(position) }
        case "player":
            if key.hasPrefix("sleep:"),let minutes=Int(key.dropFirst(6)) {
                sleepDeadline=minutes>0 ? ProcessInfo.processInfo.systemUptime+Double(minutes)*60 : nil
                return
            }
            if key.hasPrefix("videoDim:"), preferences["rememberBrightness"] as? Bool == true,
               let dim=Double(key.dropFirst(9)), (0.0...0.85).contains(dim) {
                var updated=preferences
                updated["videoDim"]=dim
                UserDefaults.standard.set(updated,forKey:"homePreferences")
                state["preferences"]=updated
                return
            }
            if key.hasPrefix("remember:") {
                var updated = preferences
                updated["playerChanges"] = String(key.dropFirst(9))
                UserDefaults.standard.set(updated,forKey:"homePreferences")
                state["preferences"] = updated
                return
            }
            if key=="next" || key.hasPrefix("queue:") {
                let slot = Int(key.dropFirst(6)) ?? (queueIndex+1)
                guard episodeQueue.indices.contains(slot) else { return }
                let next = episodeQueue[slot]
                report("stopped")
                stop()
                if let i=shelf.items.firstIndex(where:{ ($0["ratingKey"] as? String) == (next["ratingKey"] as? String) }) {
                    shelf.selected=i
                } else { shelf.items.append(next);shelf.selected=shelf.items.count-1 }
                resolve(0)
                return
            }
            if key.hasPrefix("quality:") && cachedRow == nil && liveTimeline == nil && preferences["onlyDirect"] as? Bool != true {
                let value=String(key.dropFirst(8))
                guard ["Automatic","Direct stream","Transcode"].contains(value) else { return }
                deliveryOverride=value
                restartRendition()
                return
            }
            if key.hasPrefix("jump:"),let value = Int(key.dropFirst(5)) { seek(value);return }
            if key.hasPrefix("audio:") || key.hasPrefix("subs:") {
                if let n=Int(key.split(separator:":").last ?? "") { track(key.hasPrefix("audio:"),requested:n) }
                return
            }
            if key == "ready" { videoReady = true; mark("ready") }
            if liveTimeline != nil && (step != 0 || key == "up" || key == "down") { return }
            if step != 0 { seek(position+step*(preferences["seek"] as? Int ?? 10)) }
            if key == "up" || key == "down" { track(key == "up") }
            if key == "select" || key == "pause" || key == "play" {
                let paused = key == "select" ? !(state["paused"] as? Bool ?? false) : key == "pause"
                state["paused"] = paused
                if !paused && !progressSeen { watchStartup() }
                report(paused ? "paused":"playing")
                trackMessage = ""
                playerText()
                mark(paused ? "paused" : "resumed")
                changed()
            } else if key.hasPrefix("failed") || key == "end" {
                if let code = Int(key.dropFirst(7)) { mark("failure-\(code)") }
                if key == "end" { if liveTimeline == nil { report("stopped",ended:true) }; stop(); browse() }
                else { playbackFailed() }
            }
        default: break
        }
    }
    @objc static func command(_ key:String) { lab.handle(key) }
    @objc static func snapshot() -> NSDictionary {
        var value = lab.state
        value["service"] = lab.service.rawValue
        if let names = value["options"] as? [String] {
            for (i,name) in names.enumerated() { value["option"+String(i)] = name }
        }
        return value as NSDictionary
    }
    @objc static func progress(_ seconds:Double,width:Int) {
        let p = lab
        guard p.page == "player",seconds.isFinite,seconds >= 0,seconds < 1000000 else { return }
        // Some files advance only the audio clock. Never mark those as playing.
        if !p.progressSeen && (width == 0 || !p.videoReady) {
            if seconds > Double(p.pendingPosition + 4) {
                p.mark("no-video")
                p.playbackFailed()
            }
            return
        }
        if !p.progressSeen && seconds > 0.05 && (p.pendingPosition == 0 || seconds >= Double(p.pendingPosition-2) || p.issuedSeek >= 0) {
            p.progressSeen = true
            p.startupWatch?.cancel()
            let ms = Int(1000*(ProcessInfo.processInfo.systemUptime-p.started))
            p.mark("started-\(ms)-\(width)")
        }
        if Int(seconds) != p.previousSecond {
            p.previousSecond = Int(seconds)
            if let deadline = p.sleepDeadline, ProcessInfo.processInfo.systemUptime >= deadline {
                p.sleepDeadline = nil
                if p.state["paused"] as? Bool != true {
                    p.state["paused"] = true
                    p.report("paused")
                    p.playerText()
                }
            }
            if p.state["mpv"] == nil && p.progressSeen && p.state["paused"] as? Bool != true { p.matchDisplay() }
            p.state["roomPosition"] = seconds
            p.position = Int(seconds)
            if p.liveTimeline == nil && p.state["paused"] as? Bool != true,
               let markers = p.current["Marker"] as? [Row] {
                let prefs = p.preferences
                let delay = (prefs["skipDelay"] as? Int ?? 0)*1000
                for marker in markers {
                    guard let kind = marker["type"] as? String,
                          (kind == "intro" && prefs["skipIntro"] as? Bool == true) ||
                          (kind == "credits" && prefs["skipCredits"] as? Bool == true),
                          let start = marker["startTimeOffset"] as? Int,
                          let end = marker["endTimeOffset"] as? Int,
                          start+delay <= Int(seconds*1000), Int(seconds*1000) < end,
                          end <= (p.current["duration"] as? Int ?? 0),
                          p.skippedMarkers.insert(end).inserted else { continue }
                    p.seek((end+999)/1000)
                    return
                }
            }
            if p.issuedSeek >= 0 && abs(p.position-p.issuedSeek) <= 2 {
                p.mark("seeked")
                p.issuedSeek = -1
                // A paused room may stay here indefinitely without a playing report.
                if p.state["paused"] as? Bool == true { p.report("paused") }
            }
            if (abs(p.position-p.lastReport) >= 10 || (p.service != .plex && !p.reportStarted && p.progressSeen && p.position > 0 && p.issuedSeek < 0)) && p.state["paused"] as? Bool != true { p.report("playing") }
            p.mark("time-\(Int(seconds))-\(width)")
            p.playerText()
            p.changed()
        }
    }
}

extension FelzyPlex {
    private func returnHome() {
        if let visitOrigin {startService(visitOrigin);return}
        exploreFill?.cancel()
        guard let homeSnapshot else { startService(service);return }
        listing=false
        directory=nil
        parents.removeAll()
        if !shelf.home { shelf=homeSnapshot }
        browse()
    }
    private func watchingItems(_ active:Library,_ rows:[Row])->[Row] {
        var watching = [Row]()
        for item in rows {
            let series = active.service == .plex ? "grandparentRatingKey" : "seriesId"
            if let show = item[series] as? String, !show.isEmpty,
               let index = watching.firstIndex(where: { $0[series] as? String == show }) {
                if savedOffset(watching[index]) == 0 && savedOffset(item) > 0 { watching[index] = item }
            } else { watching.append(item) }
        }
        return watching
    }

    private func clearHomeSources(){
        homeSources.removeAll()
        homeServers.removeAll()
        homeOwner=nil
        visitOrigin=nil
        homeLookup=nil
        homeGuide=nil
    }

    private func homeKey(_ value:Library)->String {
        value.homeIdentity
    }
    private func homeConfig(_ value:Library)->Set<String> {
        Set(UserDefaults.standard.stringArray(forKey:"homeSources-"+homeKey(value)) ?? [])
    }
    private func homePrimary(_ value:Library)->Bool {
        let defaults=UserDefaults.standard
        let key="homePrimary-"+value.service.rawValue
        let id:String
        if value.service == .plex {
            guard let auth=try? storedPlexToken() else {return false}
            id=cacheKey(auth)
        } else {
            let scope=Data(SHA256.hash(data:Data(layoutKey(value).utf8))).base64EncodedString()
            if let member=defaults.string(forKey:"services-member-"+value.service.rawValue),member != scope {return false}
            id=scope
        }
        if defaults.string(forKey:key)==nil { defaults.set(id,forKey:key) }
        return defaults.string(forKey:key)==id
    }

    private func prepareSources(_ active:Library) async throws {
        let config=homeConfig(active)
        let enabled=config.contains("all")
        var directory=[Row](),sources=[String:HomeSource]()
        var primaryLabel=service.rawValue
        if active.service == .plex,let name=servers.first(where: { $0["clientIdentifier"] as? String==active.id })?["name"] as? String {
            primaryLabel+=" · "+name
        }
        var candidates=[(active,primaryLabel,profileName)]
        let linked=homePrimary(active)
        if linked {
            for target in [Service.jellyfin,.emby] where target != active.service {
                guard let other=try? Library.saved(target,client:client),homePrimary(other) else { continue }
                candidates.append((other,target.rawValue,nil))
            }
        }
        // Use already discovered Plex servers immediately. Discovery from another
        // provider only runs once the user opts in.
        if enabled || !servers.isEmpty,let token=try? storedPlexToken(),active.service == .plex || linked {
            var name=active.service == .plex ? profileName:nil
            if enabled && name==nil {
                let user=try? await request("https://plex.tv/api/v2/user",token,timeout:4) as? Row
                name=(user?["title"] ?? user?["username"]) as? String
            }
            let resources=servers.isEmpty ? try? await request("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1",token,timeout:4) as? [Row] : servers
            for row in resources ?? [] {
                guard let id=row["clientIdentifier"] as? String,id != active.id,
                      let key=row["accessToken"] as? String,
                      (row["provides"] as? String)?.split(separator:",").contains("server")==true,
                      let address=origins(row).first else { continue }
                let other=Library(service:.plex,base:address,token:key,user:"",id:id,client:client)
                guard active.service == .plex || (name != nil && homePrimary(other)) else { continue }
                candidates.append((other,"Plex · "+(row["name"] as? String ?? "Server"),name))
            }
        }
        var labels=Set<String>()
        for (index,candidate) in candidates.enumerated(){
            let (value,name,member)=candidate
            let label=labels.insert(name).inserted ? name:name+" ("+String(index+1)+")"
            let key=homeKey(value),ticket=UUID().uuidString
            let current=index==0
            var data:Row=["key":key,"ticket":ticket,"label":label,"current":current]
            let include=enabled && config.contains("include:"+key)
            if !current && value.service == .plex && include && member==nil {
                data["unavailable"]=true
                directory.append(data)
                continue
            }
            if current || include {
                do {
                    let directoryRows=current ? sections : try await value.sections()
                    let views=directoryRows.filter { $0["type"] as? String != "livetv" }
                    data["provider"]=value.service.rawValue
                    data["hasLiveTV"]=current ? hasLiveTV : directoryRows.contains { $0["type"] as? String=="livetv" }
                    if value.service != .plex {
                        let info=try? await value.get("/System/Info/Public",timeout:3)
                        data["serverName"]=info?["ServerName"] as? String ?? URL(string:value.base)?.host ?? value.service.rawValue
                    }
                    data["sectionKeys"]=views.map { $0["key"] as? String ?? "" }
                    data["libraries"]=views.map { $0["title"] as? String ?? "Library" }
                    data["musicSections"]=views.filter { $0["type"] as? String=="artist" }.compactMap { $0["key"] as? String }
                    if include {
                        let prefix=key+":"
                        let excluded=Set(config.filter { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) })
                        let (items,count)=try await value.combinedRows(views,excluded)
                        if current {
                            shelf.items=items
                            shelf.watching=count
                            shelf.homeRows=[("Recently Added",count..<items.count)]
                        } else {
                            sources[ticket]=HomeSource(library:value,sections:directoryRows,items:items,watching:count,key:key,profile:member)
                        }
                    }
                } catch {
                    try Task.checkCancellation()
                    data["unavailable"]=true
                }
            }
            directory.append(data)
        }
        try Task.checkCancellation()
        homeServers=directory
        homeSources=sources
        homeOwner=homeKey(active)
    }

    private func visitHome(_ action:String,_ owner:Library){
        let parts=action.components(separatedBy:":")
        guard parts.count==4,shelf.home,!listing,visitOrigin==nil,
              homeOwner==homeKey(owner),
              let source=homeSources[parts[1]],homeConfig(owner).contains("include:"+source.key),
              homeConfig(owner).contains("all") else { return }
        let target=source.library
        run {
            let next:Library.Shelf
            if parts[2]=="lookup",let i=Int(parts[3]),source.items.indices.contains(i),
               let id=source.items[i]["ratingKey"] as? String,Library.safe(id) {
                let row=try await target.info(id)
                next=Library.Shelf(title:"Saved Title",path:"",items:[row])
            }else if parts[2]=="guide",parts[3]=="0",
                     target.service == .plex || source.sections.contains(where: { $0["type"] as? String=="livetv" }) {
                next=Library.Shelf(title:"Live TV",path:"")
            }else if parts[2]=="section",Library.safe(parts[3]),
                     !self.homeConfig(owner).contains(source.key+":"+parts[3]),
                     let section=source.sections.first(where: { $0["key"] as? String==parts[3] && $0["type"] as? String != "livetv" }) {
                next=try await target.section(parts[3],title:section["title"] as? String ?? "Library",query:"0:0:0")
            }else{return}
            try Task.checkCancellation()
            guard self.homeSources[parts[1]] != nil,self.library?.token==owner.token else {return}
            self.profileTask?.cancel()
            self.supplement?.cancel()
            self.libraryFill?.cancel()
            self.visitOrigin=owner.service
            self.homeLookup=parts[2]=="lookup" ? next.scope:nil
            self.homeGuide=parts[2]=="guide" ? UUID().uuidString:nil
            self.library=target
            self.members=[]
            self.titles=[]
            self.serverChoices=[]
            self.service=target.service
            self.base=target.base
            self.access=target.token
            self.profileName=source.profile
            self.portrait=nil
            self.applySections(source.sections)
            self.directory=nil
            self.parents.removeAll()
            self.shelf=next
            self.homeSnapshot=nil
            self.browse()
        }
    }

    private func prepareHome(_ active:Library) async throws {
        // Combined Home can reopen the owner before the visited server has
        // processed the final playback report.
        await reports?.value
        try Task.checkCancellation()
        if homeConfig(active).contains("all") {
            shelf=Library.Shelf(title:"Recently Added",path:"")
            shelf.home=true
            try await prepareSources(active)
            homeSnapshot=shelf
            UserDefaults.standard.set(service.rawValue,forKey:"lastService")
            return
        }
        // load() already has a playable section. Keep it until the server
        // supplies usable Home rows instead of blocking on another catalog read.
        let resume = try? await active.resume()
        try Task.checkCancellation()
        let watching = watchingItems(active,resume?.items ?? [])
        shelf.home = true
        shelf.watching = watching.count
        var items = watching
        if active.service == .plex {
            var hubs = [Row]()
            if (preferences["globalHubs"] as? Bool ?? preferences["use_global_hubs"] as? Bool) != false {
                hubs = (try? await active.get("/hubs/promoted?count=60&includeGuids=1")["Hub"] as? [Row]) ?? []
            } else {
                for section in sections {
                    try Task.checkCancellation()
                    guard let key = section["key"] as? String, Int(key) != nil,
                          let name = section["title"] as? String,
                          let rows = try? await active.get("/hubs/sections/"+key+"?count=16")["Hub"] as? [Row] else { continue }
                    for var row in rows {
                        guard let title = row["title"] as? String, !title.isEmpty,
                              !["on deck","continue watching"].contains(title.lowercased()) else { continue }
                        row["title"] = name + " · " + title
                        hubs.append(row)
                    }
                }
            }
            for hub in hubs.prefix(16) {
                guard let title = hub["title"] as? String, !title.isEmpty,
                      watching.isEmpty || !["on deck","continue watching"].contains(title.lowercased()) else { continue }
                let entries = (hub["Metadata"] as? [Row] ?? []).compactMap(active.normalize)
                if entries.isEmpty { continue }
                let start = items.count
                items += entries.prefix(60)
                shelf.homeRows.append((title, start..<items.count))
            }
        }
        if active.service != .plex {
            for (title,kind) in [("Recently Added Movies","movie"),("Recently Added TV","episode")] {
                let recent = shelf.items.filter { $0["type"] as? String == kind }
                guard !recent.isEmpty else { continue }
                let start = items.count
                items += recent.prefix(60)
                shelf.homeRows.append((title,start..<items.count))
            }
        }
        if shelf.homeRows.isEmpty {
            if active.service == .plex,
               let recent=try? await active.page("Recently added","/library/recentlyAdded"),
               !recent.items.isEmpty { items += recent.items }
            else { items += shelf.items }
            try Task.checkCancellation()
        }
        shelf.items = items
        shelf.selected = 0
        // Paging is per library. The mixed Home shelf has no page cursor.
        shelf.more = false
        try await prepareSources(active)
        homeSnapshot=shelf
        UserDefaults.standard.set(service.rawValue,forKey:"lastService")
    }

    private func previousDevice() -> Row? {
        let defaults=UserDefaults.standard
        guard !defaults.bool(forKey:"deviceSettingsImported4") else { return nil }
        #if os(tvOS)
        let base=FileManager.SearchPathDirectory.cachesDirectory
        #else
        let base=FileManager.SearchPathDirectory.applicationSupportDirectory
        #endif
        guard let root=FileManager.default.urls(for:base,in:.userDomainMask).first else { return nil }
        let url=root.appendingPathComponent("databases/plezy.db")
        guard FileManager.default.fileExists(atPath:url.path) else { return nil }
        var db:OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(url.path,&db,SQLITE_OPEN_READONLY,nil)==SQLITE_OK else { return nil }
        var stmt:OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        let sql="SELECT setting_key,value_json FROM device_setting WHERE setting_key IN (/* device-keys */NULL) AND length(value_json)<=4096"
        guard sqlite3_prepare_v2(db,sql,-1,&stmt,nil)==SQLITE_OK else { return nil }
        var rows=Row()
        var status=sqlite3_step(stmt)
        while status==SQLITE_ROW {
            if let key=sqlite3_column_text(stmt,0),let text=sqlite3_column_text(stmt,1),
               let value=try? JSONSerialization.jsonObject(with:Data(String(cString:text).utf8),options:.fragmentsAllowed) {
                rows[String(cString:key)]=value
            }
            status=sqlite3_step(stmt)
        }
        return status==SQLITE_DONE ? rows:nil
    }
    private var preferences:Row { UserDefaults.standard.dictionary(forKey:"homePreferences") ?? [:] }
    private func layoutKey(_ library:Library) -> String {
        "layout-"+library.id+"-"+(library.service == .plex ? profileName ?? "" : library.user)
    }
    private func cacheKey(_ text:String)->String {
        SHA256.hash(data:Data(text.utf8)).map { String(format:"%02x",$0) }.joined()
    }
    private func originalDirectory(_ library:Library)->URL {
        Library.originalsRoot.appendingPathComponent(cacheKey(layoutKey(library)))
    }
    private func localEntries(_ library:Library)->[Row] {
        localEntries(in:originalDirectory(library))
    }
    private func localEntries(in dir:URL)->[Row] {
        let fm=FileManager.default
        return ((try? fm.contentsOfDirectory(atPath:dir.path)) ?? []).compactMap { file -> Row? in
            guard file.hasSuffix(".media") else { return nil }
            let key=String(file.dropLast(6))
            guard let data=try? Data(contentsOf:dir.appendingPathComponent(key+".json")),
                  let record=try? JSONSerialization.jsonObject(with:data) as? Row,
                  record["key"] as? String == key else { return nil }
            return record
        }
    }
    #if os(iOS)
    // Bind offline access to the currently stored Keychain account and server.
    private func offlineAccount(_ service:Service) -> String? {
        var query=Library.entry(service)
        query[kSecReturnData as String]=true
        var item:CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary,&item)==errSecSuccess,
              let data=item as? Data else { return nil }
        let server=service == .plex ? UserDefaults.standard.string(forKey:"plexServer") ?? "" : ""
        return "offline-"+cacheKey(service.rawValue+server+data.base64EncodedString())
    }
    private func observeDownloads() {
        guard monitor==nil else { return }
        let path=NWPathMonitor()
        monitor=path
        path.pathUpdateHandler={ path in
            if path.status == .satisfied { Task { @MainActor in FelzyPlex.lab.scheduleSync() } }
        }
        path.start(queue:DispatchQueue(label:"Felzy.downloads"))
        NotificationCenter.default.addObserver(self,selector:#selector(syncOnForeground(_:)),name:UIApplication.didBecomeActiveNotification,object:nil)
    }
    @objc private func syncOnForeground(_ notification:Notification) { scheduleSync() }
    private func scheduleSync() {
        guard monitor?.currentPath.status == .satisfied else { return }
        guard syncing==nil else { syncAgain=true;return }
        syncing=Task {
            defer {
                syncing=nil
                if syncAgain { syncAgain=false;scheduleSync() }
            }
            for delay in [0,3,12,45] {
                if delay>0 { try? await Task.sleep(nanoseconds:UInt64(delay)*1_000_000_000) }
                guard monitor?.currentPath.status == .satisfied else { return }
                var retry=false
                for target in Service.allCases {
                    guard let account=offlineAccount(target),let dir=offlineDirectory(account) else { continue }
                    for row in localEntries(in:dir) {
                        guard let stamp=row["pending"] as? Double,let id=row["ratingKey"] as? String,
                              Library.safe(id),let seconds=row["seconds"] as? Int,
                              row["key"] as? String==cacheKey(id) else { continue }
                        let file=dir.appendingPathComponent(cacheKey(id)+".json")
                        @MainActor func valid()->Bool {
                            guard offlineAccount(target)==account,offlineDirectory(account)==dir,
                                  let data=try? Data(contentsOf:file),
                                  let saved=try? JSONSerialization.jsonObject(with:data) as? Row else {return false}
                            return saved["pending"] as? Double==stamp
                        }
                        do {
                            guard let remote=try await syncLibrary(target),valid() else {continue}
                            let metadata=try await remote.info(id)
                            guard valid() else {continue}
                            let newer=Library.playedAfter(metadata,stamp)
                            if !newer && target == .plex {
                                guard await remote.timeline(metadata,seconds,"stopped") else {throw Problem.offline}
                            } else if !newer {
                                let body:Row=["ItemId":id,"PlaySessionId":UUID().uuidString,"CanSeek":true,
                                              "PositionTicks":seconds*10_000_000,"PlayMethod":"DirectPlay","Failed":false]
                                _=try await remote.get("/Sessions/Playing",post:body)
                                _=try await remote.get("/Sessions/Playing/Stopped",post:body)
                            }
                            guard valid() else {continue}
                            if !newer, row["completedDownload"] as? Bool == true,
                               preferences["removeWatched"] as? Bool == true,downloadFile != file {
                                try FileManager.default.removeItem(at:dir.appendingPathComponent(cacheKey(id)+".media"))
                                try? FileManager.default.removeItem(at:file)
                                continue
                            }
                            var acknowledged=row
                            if newer { acknowledged["resume"]=(metadata["viewOffset"] as? Int ?? 0)/1000 }
                            acknowledged.removeValue(forKey:"pending")
                            try JSONSerialization.data(withJSONObject:acknowledged).write(to:file,options:.atomic)
                        } catch {retry=true}
                    }
                }
                if !retry {return}
            }
        }
    }
    private func syncLibrary(_ target:Service) async throws ->Library? {
        if target != .plex { return try Library.saved(target,client:client) }
        guard let server=UserDefaults.standard.string(forKey:"plexServer"),
              let auth=try storedPlexToken() else {return nil}
        let resources=try await request("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1",auth) as? [Row]
        guard let row=resources?.first(where:{$0["clientIdentifier"] as? String==server}),
              let token=row["accessToken"] as? String,!token.isEmpty else { throw Problem.offline }
        for origin in origins(row) {
            if (try? await request(origin+"/library/sections",token,timeout:5)) != nil {
                return Library(service:.plex,base:origin,token:token,user:"",id:server,client:client)
            }
        }
        throw Problem.offline
    }
    private func offlineDirectory(_ account:String)->URL? {
        guard let scope=UserDefaults.standard.string(forKey:account),
              scope.count==64,scope.allSatisfy({$0.isHexDigit}) else {return nil}
        return Library.originalsRoot.appendingPathComponent(scope)
    }
    private func showOfflineDownloads() -> Bool {
        var options:[(String,()->Void)]=[]
        for target in Service.allCases {
            guard let account=offlineAccount(target),let dir=offlineDirectory(account) else { continue }
            for record in localEntries(in:dir) {
                guard let id=record["key"] as? String,id.count==64,id.allSatisfy({$0.isHexDigit}),
                      let title=record["title"] as? String else { continue }
                options.append((target.rawValue+" - "+title,{ [weak self] in
                    guard let self,self.offlineAccount(target)==account,self.offlineDirectory(account)==dir else {return}
                    self.service=target
                    self.playDownload(record,dir.appendingPathComponent(id+".media"))
                }))
            }
        }
        guard !options.isEmpty else {return false}
        options.append(("Retry Connection",{ [weak self] in if let self { self.startService(self.service) } }))
        options.append(("Change Server",{ [weak self] in self?.close() }))
        library=nil
        shelf = .init(title:"Offline Downloads",path:"")
        menu(options)
        return true
    }
    #endif
    private func localAction(_ key:String,_ index:Int,_ library:Library) {
        let dir=originalDirectory(library)
        let fm=FileManager.default
        let scope=layoutKey(library)
        if key=="local:cancel" && scope==savingScope { saving?.cancel();return }
        if key.hasPrefix("local:save:") {
            guard saving==nil,shelf.items.indices.contains(index),
                  let id=shelf.items[index]["ratingKey"] as? String,Library.safe(id) else { return }
            let isShow = shelf.items[index]["type"] as? String == "show"
            savingScope=scope
            saveResult="Downloading"
            saving=Task { @MainActor in
                defer {
                    saving=nil
                    if page=="dashboard" { displayDashboard() }
                }
                do {
                    var ids=[id]
                    if isShow {
                        let episodes:[Row]
                        if library.service == .plex {
                            let box=try await library.get("/library/metadata/"+id+"/allLeaves")
                            episodes=box["Metadata"] as? [Row] ?? []
                        } else {
                            episodes=try await library.episodes(id,series:true)
                        }
                        let include=preferences["includeSpecials"] as? Bool != false
                        let order=preferences["specialsOrder"] as? String == "Air date" ? "Air date" : "Specials last"
                        ids=Library.orderedEpisodes(episodes,order).compactMap { episode in
                            guard episode["type"] as? String == "episode",
                                  include || (episode["parentIndex"] as? Int ?? 0)>0,
                                  let key=episode["ratingKey"] as? String, Library.safe(key) else { return nil }
                            return key
                        }
                        guard !ids.isEmpty else { throw Problem.empty }
                    }
                    for (offset,id) in ids.enumerated() {
                        try Task.checkCancellation()
                        guard let currentLibrary=self.library,layoutKey(currentLibrary)==scope else { throw Problem.empty }
                        saveResult="Downloading \(offset+1) of \(ids.count)"
                        let row=try await library.info(id)
                        guard let media=Self.media(row),let parts=media["Part"] as? [Row],parts.count==1,
                              let part=parts.first,let path=part["key"] as? String,
                              path.hasPrefix("/"),!path.hasPrefix("//"),
                              let url=URL(string:library.base+path),url.scheme==URL(string:library.base)?.scheme,url.host==URL(string:library.base)?.host,url.port==URL(string:library.base)?.port else { throw Problem.empty }
                        let name=cacheKey(id)
                        let file=dir.appendingPathComponent(name+".media")
                        if fm.fileExists(atPath:file.path) {
                            #if os(iOS)
                            let metadata=dir.appendingPathComponent(name+".json")
                            if let data=try? Data(contentsOf:metadata),
                               var record=try? JSONSerialization.jsonObject(with:data) as? Row,record["ratingKey"]==nil {
                                record["ratingKey"]=id
                                try JSONSerialization.data(withJSONObject:record).write(to:metadata,options:.atomic)
                            }
                            #endif
                            continue
                        }
                        try fm.createDirectory(at:dir,withIntermediateDirectories:true)
                        let size=(part["size"] as? Int) ?? (media["size"] as? Int) ?? 0
                        let attributes=try fm.attributesOfFileSystem(forPath:dir.path)
                        guard let free=attributes[.systemFreeSize] as? NSNumber,size>0,free.int64Value-268435456>Int64(size)
                        else { saveResult="Check File Size and Free Space";return }
                        var request=URLRequest(url:url,timeoutInterval:60)
                        request.allHTTPHeaderFields=library.headers
                        #if os(iOS)
                        if self.preferences["wifiOnly"] as? Bool == true {
                            guard self.monitor?.currentPath.usesInterfaceType(.wifi)==true else { saveResult="Wi-Fi Required";return }
                            request.allowsCellularAccess=false
                        }
                        #endif
                        let (tmp,response)=try await Library.http.download(for:request)
                        defer { try? fm.removeItem(at:tmp) }
                        try Task.checkCancellation()
                        guard let active=self.library,layoutKey(active)==scope,
                              (response as? HTTPURLResponse)?.statusCode==200,
                              try tmp.resourceValues(forKeys:[.fileSizeKey]).fileSize==size else { throw Problem.empty }
                        let record:Row=["ratingKey":id,"key":name,"container":media["container"] ?? "mkv","title":row["title"] as? String ?? "Video","duration":row["duration"] ?? 0]
                        try JSONSerialization.data(withJSONObject:record).write(to:dir.appendingPathComponent(name+".json"),options:.atomic)
                        try fm.moveItem(at:tmp,to:file)
                        #if os(iOS)
                        var directory=dir
                        var resources=URLResourceValues()
                        resources.isExcludedFromBackup=true
                        try? directory.setResourceValues(resources)
                        if let account=offlineAccount(service) { UserDefaults.standard.set(cacheKey(scope),forKey:account) }
                        #endif
                    }
                    saveResult="Saved"
                } catch { saveResult=Task.isCancelled ? "Canceled":"Download Failed" }
            }
            displayDashboard()
            return
        }
        guard let token=key.split(separator:":").last.map(String.init),
              let record=localEntries(library).first(where:{$0["key"] as? String == token}) else { return }
        let file=dir.appendingPathComponent(token+".media")
        if key.hasPrefix("local:delete:") {
            try? fm.removeItem(at:file)
            if !fm.fileExists(atPath:file.path) { try? fm.removeItem(at:dir.appendingPathComponent(token+".json")) }
            saveResult=""
            displayDashboard()
        } else if key.hasPrefix("local:play:") {
            playDownload(record,file)
        }
    }
    private func playDownload(_ record:Row,_ file:URL) {
            cachedRow=record
            pendingPosition=record["resume"] as? Int ?? 0
            position=0;seeking=pendingPosition;seekSerial+=1
            previousSecond = -1;issuedSeek = -1;lastReport=pendingPosition;reportStarted=false
            #if os(iOS)
            downloadFile=file.deletingPathExtension().appendingPathExtension("json")
            #endif
            progressSeen=false;videoReady=false;retried=true
            started=ProcessInfo.processInfo.systemUptime
            sourceTracks=[];selectedAudio=nil;selectedSubtitle=nil
            episodeQueue=[];queueIndex = -1;mode="Downloaded"
            present(file.absoluteString,direct:true)
    }
    private func displayDashboard() {
        UserDefaults.standard.removeObject(forKey:"awaitingServerChoice")
        listenForCasts()
        poster.clear()
        // Restoring a player can leave ranges from a longer shelf.
        let end = min(shelf.items.count,max(0,shelf.extrasStart ?? shelf.items.count))
        let watching = min(end,max(0,shelf.watching))
        #if os(tvOS) && canImport(FelzyKit)
        if shelf.home && !listing { publishShelf(watching) }
        #endif
        let view = listing ? "libraries" : shelf.home ? "home" : shelf.explore ? "explore" : "collection"
        var rows = [Row]()
        func add(_ title:String,_ items:[Row]) {
            if !items.isEmpty { rows.append(["title":title,"items":items]) }
        }
        func card(_ i:Int) -> Row { renderCard(i,nil,nil) }
        func renderCard(_ i:Int,_ remote:Row?,_ ticket:String?) -> Row {
            var item = remote ?? shelf.items[i]
            if remote==nil,let metadata = shelf.metadata, metadata.index == i {
                for field in ["ratingIds","Guid","duration","Rating","Genre","Media","versions","Role","Director","summary","year","rating","contentRating","genres","originallyAvailableAt"] {
                    guard let value = metadata.fields[field], !(value is NSNull) else { continue }
                    if let text = value as? String, text.isEmpty { continue }
                    if let list = value as? [Any], list.isEmpty { continue }
                    if let number = value as? NSNumber, number.doubleValue == 0 { continue }
                    item[field] = value
                }
            }
            let title = item["title"] as? String ?? "Untitled"
            let series = item["grandparentTitle"] as? String
            let duration = (item["duration"] as? Int ?? 0)/1000
            let seconds = remote==nil ? savedOffset(item) : (item["viewOffset"] as? Int ?? 0)/1000
            let percent = duration > 0 ? min(100,Int(Double(seconds)*100/Double(duration))) : 0
            let media = Self.media(item)
            let width = media?["width"] as? Int ?? 0
            let resolution = width >= 3800 ? "4K" : width >= 1900 ? "HD" : ""
            let detail = [item["type"] as? String ?? "",resolution,
                          duration > 0 ? clock(duration) : "",seconds > 0 ? "Resume "+clock(seconds) : ""]
                .filter { !$0.isEmpty }.joined(separator:"   ·   ")
            var scores = [String:Double]()
            for score in item["Rating"] as? [Row] ?? [] {
                guard let value = score["value"] as? Double else { continue }
                let source = score["image"] as? String ?? ""
                scores[source.isEmpty ? (score["type"] as? String ?? "rating") : source] = value
            }
            if let value = item["rating"] as? Double { scores[item["ratingImage"] as? String ?? "rating"] = value }
            if let value = item["criticPercent"] as? Double, (0...100).contains(value) { scores["critic"] = value / 10 }
            if let value = item["audienceRating"] as? Double { scores[item["audienceRatingImage"] as? String ?? "audience"] = value }
            let genres = (item["Genre"] as? [Row] ?? []).compactMap { $0["tag"] as? String }
            var data:Row = [:]
            data["year"] = item["year"]
            data["certificate"] = item["contentRating"]
            data["edition"] = item["editionTitle"]
            if let versions=item["versions"] as? [Row],versions.count>1 {
                data["versions"]=versions
            } else if let copies=item["Media"] as? [Row],copies.count>1 {
                data["versions"]=copies.enumerated().compactMap { (index,copy) -> Row? in
                    let id=String(describing:copy["id"] ?? index)
                    var candidate=item
                    candidate["chosenVersion"]=id
                    guard Self.media(candidate) != nil else { return nil }
                    return Library.versionLabel(copy,id)
                }
            }
            data["codec"] = media?["videoCodec"]
            data["audio"] = media?["audioCodec"]
            let streams = (media?["Part"] as? [Row])?.first?["Stream"] as? [Row]
            do {
                func names(_ type:Int) -> [String] {
                    (streams ?? []).filter { $0["streamType"] as? Int == type && $0["key"] == nil }.enumerated().map { i, track in
                        track["displayTitle"] as? String ?? track["language"] as? String ?? "Track "+String(i+1)
                    }
                }
                data["audioTracks"] = names(2)
                data["subtitleTracks"] = names(3)
                if let side=Self.sidecar(streams ?? []) {
                    data["serverSidecar"]=side["displayTitle"] as? String ?? side["language"] as? String ?? "External subtitles"
                }
                for type in [2,3] {
                    let rows = (streams ?? []).filter { $0["streamType"] as? Int == type && $0["key"] == nil }
                    let index = rows.firstIndex { $0["selected"] as? Bool == true }
                    data[type == 2 ? "serverAudio":"serverSubtitle"] = (index ?? -1)+1
                }
            }
            data["profile"] = streams?.first { $0["streamType"] as? Int == 1 }?["DOVIProfile"]
            data["genres"] = genres.isEmpty ? item["genres"] : genres
            data["sortName"] = item["titleSort"] ?? item["SortName"]
            var facets = Row()
            facets["unmatched"] = (item["guid"] as? String)?.hasPrefix("local://")
            facets["duplicate"] = (item["Media"] as? [Row] ?? []).count > 1 || (item["versions"] as? [Row] ?? []).count > 1
            facets["atmos"] = streams?.contains { ($0["displayTitle"] as? String)?.localizedCaseInsensitiveContains("Atmos") == true }
            facets["dovi"] = streams?.contains { $0["dv"] as? Bool == true || ($0["DOVIProfile"] as? Int ?? 0)>0 }
            facets["hdr"] = streams?.contains { $0["dv"] as? Bool == true || ($0["DOVIProfile"] as? Int ?? 0)>0 || ["smpte2084","arib-std-b67"].contains($0["colorTrc"] as? String ?? "") }
            facets["languages"] = streams?.filter { $0["streamType"] as? Int == 2 }.compactMap { $0["language"] as? String }
            facets["captions"] = streams?.filter { $0["streamType"] as? Int == 3 }.compactMap { $0["language"] as? String }
            facets["audience"] = item["audienceRating"]
            facets["bitrate"] = media?["bitrate"]
            for (name,key) in [("studio","studio"),("plays","viewCount"),("played","lastViewedAt"),("added","addedAt"),("release","originallyAvailableAt"),("score","rating"),("userRating","userRating")] { facets[name] = item[key] }
            for (name,key) in [("directors","Director"),("countries","Country"),("collections","Collection"),("actors","Role")] {
                facets[name] = (item[key] as? [Row])?.compactMap { $0["tag"] as? String }
            }
            if let plays=item["playCount"] as? Int { facets["plays"]=plays }
            data["facets"] = facets
            data["mediaId"] = item["ratingKey"]
            data["watched"] = (item["viewCount"] as? Int ?? 0) > 0
            if item["type"] as? String == "show" {
                if let total=item["leafCount"] as? Int, total>0, let viewed=item["viewedLeafCount"] as? Int {
                    data["unwatchedCount"] = max(0,total-max(0,viewed))
                    data["watched"] = viewed>=total
                } else {
                    data["unwatchedCount"] = item["unwatchedCount"] as? Int
                }
            }
            data["runtime"] = duration
            data["ratings"] = scores
            data["ratingIds"] = item["ratingIds"] ?? item["Guid"]
            data["resolution"] = shelf.streamFields ? (media?["videoResolution"] as? String ?? (width>0 ? String(media?["height"] as? Int ?? 0) : "")) : resolution
            if item["type"] as? String == "episode" {
                data["resolution"] = media?["videoResolution"] as? String ?? String(media?["height"] as? Int ?? 0)
            }
            data["channels"] = media?["audioChannels"]
            let sizes = (media?["Part"] as? [Row] ?? []).map { $0["size"] as? Int ?? 0 }
            data["bytes"] = !sizes.isEmpty && sizes.allSatisfy { $0 > 0 } ? sizes.reduce(0,+) : media?["size"]
            if let season = item["parentIndex"] as? Int, let episode = item["index"] as? Int, episode > 0 {
                data["caption"] = "S\(season) E\(episode) · "+title
            }
            let action = item["discover"] as? Bool == true ? "discover:\(i)" : "item:\(i)"
            if let id=item["librarySectionID"], !(id is NSNull) { data["homeSection"]=String(describing:id) }
            if ticket != nil { data["routeId"]=i }
            let card:Row = ["action":action,"art":"\(ticket ?? shelf.scope):\(i)",
                    "title":series.map { $0+" · "+title } ?? title,"detail":detail,
                    "kind":item["type"] as? String ?? "movie","resumable":seconds>0,"resume":seconds,
                    "summary":String((item["summary"] as? String ?? "").prefix(500)),"progress":percent]
            return data.merging(card) { _, new in new }
        }
        if listing {
            add("Libraries",sections.indices.map { i in
                ["action":"section:\(i)","title":sections[i]["title"] as? String ?? "Library",
                 "detail":"Open library"]
            })
        } else {
            add("Continue Watching",(0..<watching).map(card))
            if shelf.homeRows.isEmpty { add(shelf.title,(watching..<end).map(card)) }
            else { for group in shelf.homeRows { add(group.title,group.indices.clamped(to:shelf.items.indices).map(card)) } }
        }
        let nav = [["title":"Home","action":"home"],["title":"Libraries","action":"libraries"],
                   ["title":"Options","action":"options"],["title":"Services","action":"account"]]
        let extras = (end..<shelf.items.count).map { i -> Row in
            var clip = card(i)
            clip["action"] = "play:\(i)"
            return clip
        }
        let owner = shelf.extrasOwner.map { "\(shelf.scope):\($0)" } ?? ""
        var model:Row = ["extras":extras,"owner":owner,"name":service.rawValue,"scope":shelf.scope+view,"view":view,
                         "rows":rows,"nav":nav,"sectionKeys":sections.map { $0["key"] as? String ?? "" },"libraries":sections.map { $0["title"] as? String ?? "Library" },"empty":"No titles available. Try another library or service."]
        if visitOrigin != nil {
            model["homeVisit"]=true
            if let homeGuide { model["homeGuide"]=homeGuide }
            if homeLookup==shelf.scope { model["homeLookup"]=homeLookup }
        } else if view=="home" {
            model["homeOwner"]=homeOwner
            model["homeServers"]=homeServers.map { info -> Row in
                guard let ticket=info["ticket"] as? String,let remote=homeSources[ticket] else {return info}
                var source=info
                @MainActor func group(_ title:String,_ range:Range<Int>)->Row {
                    ["title":title,"items":range.map { renderCard($0,remote.items[$0],ticket) }]
                }
                source["rows"]=[group("Continue Watching",0..<remote.watching),
                                group("Recently Added",remote.watching..<remote.items.count)]
                return source
            }
        }
        model["providerTools"]=true
        model["appVersion"]=Library.appVersion
        model["canCast"]=true
        model["fillFailed"]=shelf.fillFailed
        model["filling"]=shelf.nextOffset != nil
        model["canLoadStreams"]=shelf.query != nil && !shelf.streamFields
        model["shelfTitle"]=shelf.title
        if shelf.explore { model["empty"]="No Explore titles available. Try again later." }
        if let id = shelf.sectionID {
            model["libraryIndex"] = sections.firstIndex { $0["key"] as? String == id }
        }
        model["lazyMetadata"] = service != .plex
        model["profileName"]=profileName
        let otherCount=[Service.jellyfin,Service.emby].filter { (try? Library.saved($0,client:client)) != nil }.count
        if shelf.title=="Favorites" { model["empty"]="No favorites" }
        if shelf.title=="Watch history" { model["empty"]="No recent plays" }
        model["serverCount"]=otherCount+max(servers.count,SecItemCopyMatching(entry as CFDictionary,nil)==errSecSuccess ? 1 : 0)
        model["seasons"]=shelf.seasons.map { $0["title"] as? String ?? "Season" }
        model["seasonIndex"]=shelf.seasonIndex
        model["seriesTitle"]=shelf.seriesTitle
        model["children"] = !shelf.seasons.isEmpty || shelf.path.hasSuffix("/children") || shelf.path.contains("Recursive=false&IncludeItemTypes=Season,Episode")
        if shelf.title.hasPrefix("Search · ") { model["searchTerm"]=String(shelf.title.dropFirst(9)) }
        if !listing && !shelf.home { model["query"] = shelf.query }
        if let library {
            model["localCopies"] = ["entries":localEntries(library),"busy":saving != nil,
                "status":savingScope==layoutKey(library) ? saveResult:""] as Row
            model["layoutScope"] = Data(SHA256.hash(data:Data(layoutKey(library).utf8))).base64EncodedString()
            #if canImport(FelzyKit)
            model["servicesAvailable"]=true
            if model["layoutScope"] as? String == integrationOwner { model["serviceView"]=serviceView }
            #endif
            model["homeProfile"]=homeKey(library)
            var layout=UserDefaults.standard.dictionary(forKey:layoutKey(library)) ?? [:]
            layout["homeSources"]=Array(homeConfig(library))
            model["layout"]=layout
            let defaults=UserDefaults.standard
            let legacy="sidebar-"+library.id
            let key="sidebar-"+layoutKey(library)
            if (library.service != .plex || profileName != nil), let old=defaults.stringArray(forKey:legacy), defaults.object(forKey:key)==nil {
                defaults.set(old,forKey:key)
                defaults.removeObject(forKey:legacy)
            }
            let hidden = defaults.stringArray(forKey:key) ?? []
            model["hidden"] = sections.indices.filter { hidden.contains(sections[$0]["key"] as? String ?? "") }
        }
        model["preferences"] = preferences
        model["musicSections"]=sections.filter { $0["type"] as? String == "artist" }.compactMap { $0["key"] as? String }
        model["previousDevice"] = previousDevice()
        model["seasonWatched"] = shelf.seasons.map { season in
            let count=season["leafCount"] as? Int ?? 0
            return count>0 && count == (season["viewedLeafCount"] as? Int ?? 0)
        }
        model["directory"] = directory
        if service == .plex { model["profileName"] = profileName; model["avatar"] = portrait }
        model["hasLiveTV"]=hasLiveTV
        model["guide"] = shelf.guide?.enumerated().map { index,row -> Row in
            var item = row
            if item.removeValue(forKey:"stationPath") != nil {
                item["station"]=shelf.scope+":"+String(index)
            }
            item["watch"] = item.removeValue(forKey:"tune") != nil
            let hasProgram = item.removeValue(forKey:"guid") != nil
            if item["record"] == nil { item["record"] = hasProgram }
            return item
        }
        state = ["page":"dashboard","model":model]
        mark("home-"+view)
        if shelf.home && !listing { mark("resume-count-\(shelf.watching)") }
        changed()
    }

    private func loadExtras(_ index:Int, metadataOnly:Bool) {
        guard let library,metadataOnly || service == .plex,shelf.items.indices.contains(index),
              let id = shelf.items[index]["ratingKey"] as? String,Library.safe(id),
              shelf.extrasOwner != index else { return }
        let scope = shelf.scope
        supplement?.cancel()
        supplement = Task { @MainActor [weak self] in
            if self?.shelf.metadata?.index != index, let full = try? await library.info(id), !Task.isCancelled, let self,
               self.shelf.scope == scope, self.page == "dashboard", !self.listing {
                self.shelf.metadata = (index,full)
                self.displayDashboard()
            }
            if metadataOnly { return }
            guard let extra = try? await library.page("Trailers & Extras","/library/metadata/\(id)/extras"),
                  !Task.isCancelled,let self,self.shelf.scope == scope,self.page == "dashboard",!self.listing else { return }
            let start = self.shelf.extrasStart ?? self.shelf.items.count
            self.shelf.items.replaceSubrange(start...,with:extra.items.prefix(12))
            self.shelf.extrasStart = start
            self.shelf.extrasOwner = index
            self.displayDashboard()
        }
    }
    private func tune(_ path:String,_ library:Library,after cleanup:Task<Void,Never>?=nil) {
        show("prepare","Tuning channel")
        run {
            if library.service != .plex {
                await cleanup?.value
                try Task.checkCancellation()
                let channel=try await library.openChannel(path)
                if Task.isCancelled {
                    Task {
                        await library.endStream(channel.session)
                        if let id=channel.stream { await library.closeChannel(id) }
                    }
                    return
                }
                self.retryChannel=cleanup == nil ? path:nil
                self.session=channel.session
                self.liveStreamID=channel.stream
                self.liveTimeline=""
                self.started=ProcessInfo.processInfo.systemUptime
                self.position=0;self.lastReport=0;self.seeking=0;self.pendingPosition=0;self.issuedSeek = -1
                self.progressSeen=false;self.videoReady=false;self.mode="Live TV"
                self.present(channel.address,direct:false)
                return
            }
            let identity = "&X-Plex-Session-Identifier="+UUID().uuidString+"&X-Plex-Client-Identifier="+Library.escape(library.client)
            let box = try await library.get(path+"?"+String(identity.dropFirst()),post:[:])
            func first(_ value:Any?) -> Row? { (value as? [Row])?.first ?? value as? Row }
            let grab = first(first(box["MediaSubscription"])?["MediaGrabOperation"])
            guard let item = first(grab?["Metadata"]) ?? first(box["Metadata"]),let key = item["key"] as? String else { throw Problem.offline }
            let sid = UUID().uuidString
            self.session = sid
            self.liveTimeline = "/:/timeline?key="+Library.escape(key)+"&ratingKey="+Library.escape(item["ratingKey"] as? String ?? "")+"&hasMDE=1"+identity
            let profile = "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac)"
            let params = "?path="+Library.escape(key)+identity+"&session="+sid +
                "&mediaIndex=0&partIndex=0&protocol=hls&hasMDE=1&fastSeek=1&directPlay=0&directStream=0&directStreamAudio=0&location=lan&subtitles=none&copyts=0&maxVideoBitrate=8000&videoResolution=1920x1080&videoQuality=60&X-Plex-Platform=Generic&X-Plex-Product=\(Library.escape(Library.plexProduct))&X-Plex-Version=\(Library.escape(Library.appVersion))&X-Plex-Client-Profile-Extra="+Library.escape(profile)
            let route = "/video/:/transcode/universal/"
            _ = try await library.get(route+"decision"+params)
            self.started = ProcessInfo.processInfo.systemUptime
            self.position = 0
            self.lastReport = 0
            self.seeking = 0
            self.pendingPosition = 0
            self.issuedSeek = -1
            self.progressSeen = false
            self.videoReady = false
            self.mode = "Live TV"
            self.present(self.base+route+"start.m3u8"+params,direct:false)
        }
    }
    private func catalog(_ path:String) async throws -> Row {
        guard path.hasPrefix("/"),service == .plex,let token=try storedPlexToken() else { throw Problem.offline }
        let data = try await request("https://discover.provider.plex.tv"+path,token,timeout:6) as? Row
        guard let result = data?["MediaContainer"] as? Row else { throw Problem.offline }
        return result
    }

    private func discoverRows(_ path:String) async -> [Row] {
        let limit=path.hasPrefix("/library/sections/watchlist/") ? 50 : 20
        let query = path+(path.contains("?") ? "&" : "?")+"limit=\(limit)&X-Plex-Container-Size=\(limit)&includeGuids=1&includeMeta=1"
        guard !Task.isCancelled,let data=try? await catalog(query) else { return [] }
        let rows = data["Metadata"] as? [Row] ?? (data["Hub"] as? [Row] ?? []).flatMap { $0["Metadata"] as? [Row] ?? [] }
        var seen=Set<String>()
        return Array(rows.filter {
            guard ["movie","show"].contains($0["type"] as? String ?? ""),!($0["title"] as? String ?? "").isEmpty else { return false }
            return Library.discoverGuid($0).map { seen.insert($0).inserted } ?? true
        }.prefix(limit))
    }

    private func explorePage(_ library:Library) async throws -> Library.Shelf {
        exploreFill?.cancel()
        var result=Library.Shelf(title:"Explore",path:"")
        result.explore=true
        async let watchlist=discoverRows("/library/sections/watchlist/all")
        let page=try? await catalog("/hubs/sections/home?includeMeta=1")
        var seen=Set<String>()
        var paths=[(String,String)]()
        for hub in page?["Hub"] as? [Row] ?? [] {
            guard let name=hub["title"] as? String,!name.isEmpty,name.lowercased() != "watchlist",
                  !["directory","clip"].contains(hub["type"] as? String ?? ""),
                  let path=(hub["key"] ?? hub["hubKey"]) as? String,path.hasPrefix("/"),
                  seen.insert(hub["hubIdentifier"] as? String ?? path).inserted else { continue }
            paths.append((name,path))
        }
        result.appendHub("Watchlist",await watchlist)
        result.pendingHubs=Array(paths.prefix(16))
        while result.items.isEmpty && !result.pendingHubs.isEmpty {
            try Task.checkCancellation()
            let batch=Array(result.pendingHubs.prefix(4))
            result.pendingHubs.removeFirst(batch.count)
            for (title,rows) in await discoverBatch(batch) { result.appendHub(title,rows) }
        }
        try Task.checkCancellation()
        result.items=await library.resolveDiscover(result.items)
        return result
    }

    private func discoverBatch(_ batch:[(String,String)]) async -> [(String,[Row])] {
        var rows=Array(repeating:[Row](),count:batch.count)
        await withTaskGroup(of:(Int,[Row]).self) { group in
            for (i,hub) in batch.enumerated() {
                group.addTask { (i,await self.discoverRows(hub.1)) }
            }
            for await (i,items) in group { rows[i]=items }
        }
        return batch.enumerated().map { ($0.element.0,rows[$0.offset]) }
    }

    private func fillExplore(_ first:Library.Shelf) {
        guard let library else { return }
        exploreFill?.cancel()
        exploreFill=Task { @MainActor [weak self] in
            guard let self else { return }
            var paths=first.pendingHubs
            while !paths.isEmpty && !Task.isCancelled {
                let batch=Array(paths.prefix(4))
                paths.removeFirst(batch.count)
                let groups=await self.discoverBatch(batch)
                let resolved=await library.resolveDiscover(groups.flatMap { $0.1 })
                guard !Task.isCancelled else { return }
                func append(_ page:inout Library.Shelf) {
                    var offset=0
                    for (name,rows) in groups {
                        page.appendHub(name,Array(resolved[offset..<(offset+rows.count)]))
                        offset+=rows.count
                    }
                }
                if self.shelf.scope==first.scope {
                    append(&self.shelf)
                    if self.page=="dashboard" && !self.listing { self.displayDashboard() }
                } else if let i=self.parents.firstIndex(where:{$0.scope==first.scope}) {
                    append(&self.parents[i])
                } else { return }
            }
        }
    }

    private func accountFields(_ library:Library,_ key:String) async throws -> [String] {
        let allowed = (library.service == .plex ? "defaultAudioLanguage autoSelectAudio defaultSubtitleLanguage autoSelectSubtitle watchedIndicator mediaReviewsVisibility defaultSubtitleAccessibility defaultSubtitleForced" : "AudioLanguagePreference PlayDefaultAudioTrack SubtitleLanguagePreference SubtitleMode RememberAudioSelections RememberSubtitleSelections EnableNextEpisodeAutoPlay DisplayMissingEpisodes HidePlayedInLatest DisplayCollectionsView enableRewatchingInNextUp").components(separatedBy:" ")
        let args = key.components(separatedBy:":")
        let field = args.count==3 ? args[1] : ""
        let value = args.count==3 ? args[2] : ""
        guard field.isEmpty || allowed.contains(field) && value.range(of:"^([a-zA-Z]{0,14}|[0-3])$",options:.regularExpression) != nil else { throw Problem.denied }
        let data:Row
        if library.service == .plex {
            let token = try await account()
            let path = "https://clients.plex.tv/api/v2/user/profile"
            if !field.isEmpty {
                let extra = field=="autoSelectAudio" && value=="0" ? "&autoSelectSubtitle=0" : ""
                guard let url = URL(string:path+"?"+field+"="+value+extra) else { throw Problem.offline }
                var req = URLRequest(url:url,timeoutInterval:12)
                req.httpMethod = "PUT"
                req.allHTTPHeaderFields = ["Accept":"application/json","X-Plex-Token":token,"X-Plex-Client-Identifier":client,"X-Plex-Product":Library.plexProduct,"X-Plex-Platform":applePlatform]
                let (_,response) = try await http.data(for:req)
                guard let status = (response as? HTTPURLResponse)?.statusCode,(200...299).contains(status) else { throw Problem.denied }
            }
            guard let raw = try await request(path,token) as? Row else { throw Problem.offline }
            data = raw["profile"] as? Row ?? raw
        } else {
            let path = "/Users/"+Library.escape(library.user)
            let next="enableRewatchingInNextUp"
            if field==next {
                guard let flag=Bool(value) else { throw Problem.denied }
                _ = try await library.nextUpPreference(flag)
            } else if !field.isEmpty {
                guard var config = try await library.get(path)["Configuration"] as? Row,config[field] != nil else { throw Problem.offline }
                if let flag = Bool(value) { config[field] = flag } else { config[field] = value }
                _ = try await library.get(path+"/Configuration",post:config)
            }
            guard var config = try await library.get(path)["Configuration"] as? Row else { throw Problem.offline }
            config[next]=try? await library.nextUpPreference()
            data = config
        }
        return allowed.compactMap { name in
            guard let raw = data[name] else { return nil }
            if raw is NSNull { return name+"=" }
            if library.service != .plex,let flag = raw as? Bool { return name+"="+String(flag) }
            return name+"="+String(describing:raw)
        }
    }


    private func options(_ library:Library,_ key:String,_ index:Int) async throws -> [String] {
        if key=="music" || key.hasPrefix("music:") {
            let plex=library.service == .plex
            var location="/library/all"
            if key.hasPrefix("music:") {
                let parts=key.components(separatedBy:":")
                if parts.count==5 {
                    let section=parts[1],kind=parts[2],item=parts[3],offset=parts[4]
                    if !plex {
                        let route=kind.components(separatedBy:"~")
                        guard route.count==2,Library.safe(item),let start=Int(offset),start>=0,
                              sections.contains(where: { $0["key"] as? String == section && $0["type"] as? String == "artist" }),
                              route[1].range(of:"^[a-zA-Z0-9_=,&-]+$",options:.regularExpression) != nil else { return [] }
                        let user=Library.escape(library.user)
                        let prefix:String
                        switch route[0] {
                        case "artists": prefix="/Artists/AlbumArtists?UserId="+user+"&"
                        case "playlist": prefix="/Playlists/"+item+"/Items?UserId="+user+"&"
                        case "items": prefix="/Users/"+user+"/Items?"
                        default: return []
                        }
                        let result=try await library.get(prefix+route[1]+"&Fields=Overview&Limit=51&StartIndex="+String(start))
                        return (result["Items"] as? [Row] ?? []).compactMap { value in
                            guard let id=value["Id"] as? String,Library.safe(id) else { return nil }
                            if self.musicHandles[id]==nil {
                                self.musicImages.append(id)
                                self.musicHandles[id] = -self.musicImages.count
                            }
                            var row=value
                            row["musicArt"]=self.musicHandles[id]
                            guard let data=try? JSONSerialization.data(withJSONObject:row) else { return nil }
                            return String(data:data,encoding:.utf8)
                        }
                    }
                    guard plex,Int(item) != nil,Int(offset) != nil,Int(section) != nil,
                        sections.contains(where: { $0["key"] as? String == section && $0["type"] as? String == "artist" }) else { return [] }
                    let base="/library/sections/"+section
                    let routes=["artists":base+"/all?type=8","albums":base+"/all?type=9",
                        "byArtist":base+"/all?type=9&sort=artist.titleSort,album.titleSort","tracks":base+"/all?type=10",
                        "recent":base+"/all?type=9&sort=addedAt:desc","folders":base+(item=="0" ? "/folder?includeCollections=0" : "/folder?parent="+item),
                        "collections":base+"/collections?","collection":"/library/collections/"+item+"/children?",
                        "playlists":"/playlists?playlistType=audio","playlist":"/playlists/"+item+"/items?",
                        "children":"/library/metadata/"+item+"/children?"]
                    guard let path=routes[kind] else { return [] }
                    let box=try await library.get(path+"&X-Plex-Container-Start="+offset+"&X-Plex-Container-Size=51")
                    let rows=(box["Directory"] as? [Row] ?? [])+(box["Metadata"] as? [Row] ?? [])
                    return rows.compactMap { row in
                        guard let raw=(row["ratingKey"] ?? row["key"]) as? String,
                              let id=raw.components(separatedBy:"parent=").last?.components(separatedBy:"&").first,
                              Int(id) != nil, let title=row["title"] as? String else { return nil }
                        let type=row["playlistType"] != nil ? "playlist" : (row["type"] as? String ?? "directory")
                        let artist=(row["grandparentTitle"] ?? row["parentTitle"]) as? String ?? ""
                        guard let data=try? JSONSerialization.data(withJSONObject:["title":title,"type":type,"id":id,"artist":artist,
                            "year":row["year"] as? Int ?? 0,"duration":row["duration"] as? Int ?? 0,
                            "summary":String((row["summary"] as? String ?? "").prefix(500))] as Row) else { return nil }
                        return String(data:data,encoding:.utf8)
                    }
                }
                let id=String(key.dropFirst(6))
                guard plex, Int(id) != nil, sections.contains(where: { $0["key"] as? String == id && $0["type"] as? String == "artist" }) else { return [] }
                location="/library/sections/"+id+"/all"
            }
            let path=plex ? location+"?type=10&sort=addedAt:desc&X-Plex-Container-Size=100" :
                "/Users/"+Library.escape(library.user)+"/Items?Recursive=true&IncludeItemTypes=Audio&SortBy=DateCreated&SortOrder=Descending&Limit=100"
            let page=try await library.get(path)
            return (page[plex ? "Metadata":"Items"] as? [Row] ?? []).compactMap { row in
                guard let id=row[plex ? "ratingKey":"Id"] as? String, Library.safe(id),
                      let name=row[plex ? "title":"Name"] as? String else { return nil }
                return id+"|"+name
            }
        }
        if key.hasPrefix("subfind:") || key.hasPrefix("subsave:") {
            let parts=key.components(separatedBy:":")
            guard library.service == .plex, shelf.items.indices.contains(index),
                  let id=shelf.items[index]["ratingKey"] as? String, Int(id) != nil,
                  parts.count>=3, parts[1].range(of:"^[a-z]{2}$",options:.regularExpression) != nil else { throw Problem.empty }
            let lang=parts[1], token=layoutKey(library)+":"+id+":"+lang
            let path="/library/metadata/"+id+"/subtitles"
            if parts[0]=="subfind" {
                let box=try await library.get(path+"?language="+lang+"&hearingImpaired=0&forced=0")
                let rows=Array(((box["Stream"] as? [Row]) ?? []).filter { ($0["key"] as? String)?.isEmpty == false }.prefix(50))
                subtitleResults=(token,rows)
                return ["results"]+rows.map { row in
                    row["displayTitle"] as? String ?? row["title"] as? String ?? row["providerTitle"] as? String ?? lang
                }
            }
            guard let (owner,rows)=subtitleResults,owner==token,parts.count==4,let selected=Int(parts[2]),
                  rows.indices.contains(selected) else { throw Problem.empty }
            subtitleResults=nil
            let row=rows[selected]
            var values=["key":row["key"] as? String ?? "", "codec":row["codec"] as? String ?? "",
                        "language":row["languageCode"] as? String ?? lang,"providerTitle":row["providerTitle"] as? String ?? ""]
            for flag in ["forced","hearingImpaired"] { values[flag]=(row[flag] as? NSNumber)?.boolValue == true ? "1":"0" }
            let query=values.map { $0.key+"="+Library.escape($0.value) }.joined(separator:"&")
            guard let url=URL(string:library.base+path+"?"+query) else { throw Problem.empty }
            var req=URLRequest(url:url)
            req.allHTTPHeaderFields=library.headers
            req.httpMethod="PUT"
            let (_,response)=try await Library.http.data(for:req)
            guard (response as? HTTPURLResponse)?.statusCode==200 else { throw Problem.offline }
            return ["Saved"]
        }
        if key.hasPrefix("accountprefs") { return try await accountFields(library,key) }
        if key == "servers" {
            var choices=[(Service,String)](),labels=[String]()
            if SecItemCopyMatching(entry as CFDictionary,nil)==errSecSuccess {
                let token=try await account()
                let resources=servers.isEmpty ? try? await request("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1",token,timeout:4) as? [Row] : servers
                for row in resources ?? servers {
                    guard let id=row["clientIdentifier"] as? String,let name=row["name"] as? String,
                          (row["provides"] as? String)?.split(separator:",").contains("server")==true,row["accessToken"] is String else { continue }
                    choices.append((.plex,id))
                    labels.append("Plex · "+name)
                }
                if choices.isEmpty { choices.append((.plex,"")); labels.append("Plex") }
            }
            for target in [Service.jellyfin,Service.emby] {
                if (try? Library.saved(target,client:client)) != nil {
                    choices.append((target,""));labels.append(target.rawValue)
                }
            }
            serverChoices=choices
            return labels
        }
        if key == "profiles" {
            memberIcons=[]
            members=[]
            let rows:[Row]
            if service == .plex {
                let token = try await account()
                let data = try await request("https://clients.plex.tv/api/v2/home/users",token) as? Row
                rows = data?["users"] as? [Row] ?? []
            } else if service == .jellyfin {
                guard let url = URL(string:library.base+"/plugins/profiles/list") else { throw Problem.offline }
                var req = URLRequest(url:url,timeoutInterval:12)
                req.allHTTPHeaderFields = library.headers
                let (data,response) = try await Library.http.data(for:req)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem.offline }
                rows = try JSONSerialization.jsonObject(with:data) as? [Row] ?? []
            } else { return [] }
            var included=[Row]()
            members = rows.compactMap { row -> (String,String,Bool)? in
                let label = ["friendlyName","title","ProfileName","profileName"].compactMap { row[$0] as? String }.first { !$0.isEmpty }
                let id = ["uuid","ProfileUserId","profileUserId"].compactMap { row[$0] as? String }.first
                let pin = (row["protected"] ?? row["RequiresPin"] ?? row["requiresPin"]) as? Bool
                guard let label,let id,!id.isEmpty else { return nil }
                included.append(row)
                return (label,id,pin ?? false)
            }
            let tasks=included.map { row in Task { @MainActor in await self.memberIcon(row,library) } }
            var icons=[String]()
            for task in tasks { icons.append(await task.value) }
            memberIcons=icons
            #if os(iOS)
            return members.map { $0.2 ? $0.0+" · PIN":$0.0 }
            #else
            return members.map { $0.0 }
            #endif
        }
        guard key=="watchlist" else { return [] }
        let data = try await catalog("/library/sections/watchlist/all?limit=50&X-Plex-Container-Size=50")
        titles = (data["Metadata"] as? [Row] ?? []).compactMap { $0["title"] as? String }
        return titles
    }

    private func switchMember(_ library:Library,_ index:Int) {
        guard members.indices.contains(index) else { return }
        let (_,id,locked) = members[index]
        func change(_ code:String) {
            run {
                if library.service == .plex {
                    let token = try await self.account()
                    let url = "https://clients.plex.tv/api/v2/home/users/"+Library.escape(id)+"/switch"
                    let query = "?X-Plex-Product=\(Library.escape(Library.plexProduct))&X-Plex-Platform="+applePlatform+"&X-Plex-Version=\(Library.escape(Library.appVersion))&X-Plex-Client-Identifier="+self.client
                        + "&X-Plex-Token="+Library.escape(token)+(code.isEmpty ? "" : "&pin="+Library.escape(code))
                    let result = try await self.request(url+query,post:true) as? Row
                    guard let auth = result?["authToken"] as? String,!auth.isEmpty else { throw Problem.denied }
                    let resources = try await self.request("https://plex.tv/api/v2/resources?includeHttps=1",auth) as? [Row]
                    guard resources?.contains(where:{ ($0["provides"] as? String)?.contains("server") == true }) == true else { throw Problem.offline }
                    guard SecItemUpdate(self.entry as CFDictionary,[kSecValueData as String:Data(auth.utf8)] as CFDictionary) == errSecSuccess else { throw Problem.keychain }
                    self.startService(.plex)
                } else if library.service == .jellyfin {
                    var body:Row = ["ProfileId":id]
                    if !code.isEmpty { body["Pin"]=code }
                    let result = try await library.get("/plugins/profiles/switch",post:body)
                    guard let token = (result["ActiveProfileToken"] ?? result["activeProfileToken"]) as? String,
                          let user = (result["JellyfinUserId"] ?? result["jellyfinUserId"]) as? String,!token.isEmpty,!user.isEmpty else { throw Problem.denied }
                    let next = Library(service:.jellyfin,base:library.base,token:token,user:user,id:library.id,client:self.client)
                    try next.save()
                    self.startService(.jellyfin)
                }
            }
        }
        if locked { prompt("Profile PIN",secret:true,submit:change) } else { change("") }
    }

    private func openSong(_ id:String,_ library:Library,fromStart:Bool=false) {
        guard Library.safe(id) else { return }
        let rate=["128 kbps":128,"192 kbps":192,"320 kbps":320][preferences["musicQuality"] as? String ?? ""] ?? 0
        show("prepare","Opening music")
        run {
            let plex=library.service == .plex
            let detail=try await library.get(plex ? "/library/metadata/"+id:"/Users/"+Library.escape(library.user)+"/Items/"+id)
            let row=plex ? (detail["Metadata"] as? [Row])?.first ?? [:] : detail
            guard row[plex ? "type":"Type"] as? String == (plex ? "track":"Audio") else { throw Problem.empty }
            let path:String
            if plex && rate>0 {
                let profile=Library.escape("add-transcode-target(type=musicProfile&context=streaming&protocol=http&container=mp3&audioCodec=mp3)")
                path="/music/:/transcode/universal/start.mp3?hasMDE=1&protocol=http&mediaIndex=0&partIndex=0&directPlay=0&directStream=0&path="+Library.escape("/library/metadata/"+id)+"&musicBitrate="+String(rate)+"&session="+UUID().uuidString+"&X-Plex-Client-Profile-Extra="+profile
            } else if plex {
                guard let media=Self.media(row), let part=(media["Part"] as? [Row])?.first,
                      let key=part["key"] as? String,key.hasPrefix("/library/parts/"),!key.contains("..") else { throw Problem.empty }
                path=key
            } else {
                path="/Audio/"+id+(rate==0 ? "/stream?Static=true":"/stream.mp3?AudioCodec=mp3&AudioBitRate="+String(rate*1000))
            }
            let resume="song-"+self.cacheKey(self.layoutKey(library)+":"+id)
            self.songPositionKey=resume
            self.songRow=["title":row[plex ? "title":"Name"] ?? "Music","type":"track","ratingKey":id]
            self.position=0
            self.pendingPosition=fromStart || self.preferences["resumeMusic"] as? Bool == false ? 0:UserDefaults.standard.integer(forKey:resume)
            self.seeking=self.pendingPosition
            self.seekSerial+=1
            self.lastReport=self.pendingPosition
            self.previousSecond = -1
            self.issuedSeek = -1
            self.sourceTracks=[]
            self.episodeQueue=[]
            self.queueIndex = -1
            self.progressSeen=false
            self.videoReady=false
            self.retried=true
            self.mode="Music"
            self.started=ProcessInfo.processInfo.systemUptime
            self.present(library.base+path,direct:true)
        }
    }

    private func refreshWatching(_ library:Library,completed:String?=nil) {
        if homeConfig(library).contains("all"){startService(service);return}
        watchingRefresh?.cancel()
        let initial=shelf.scope,serial=directory?["serial"] as? String
        let lastReport=reports,owner=library.homeIdentity
        watchingRefresh=Task { @MainActor in
            defer { if !Task.isCancelled { self.watchingRefresh=nil } }
            await lastReport?.value
            @MainActor func currentHome() -> Bool {
                !Task.isCancelled && self.page=="dashboard" && !self.listing &&
                self.library?.homeIdentity==owner && self.shelf.scope==initial &&
                self.directory?["serial"] as? String == serial
            }
            guard currentHome(),var resume=try? await library.resume(),currentHome() else { return }
            // A server may briefly return the old hub after acknowledging the stop.
            if let completed,resume.items.contains(where:{ $0["ratingKey"] as? String == completed }) {
                try? await Task.sleep(nanoseconds:750_000_000)
                guard currentHome() else { return }
                if let updated=try? await library.resume() { resume=updated }
                guard currentHome() else { return }
            }
            let watching=self.watchingItems(library,resume.items)
            let next=self.shelf.replacingWatching(watching)
            self.pendingWatching=nil
            self.shelf=next
            self.homeSnapshot=next
            self.directory=nil
            self.displayDashboard()
        }
    }

    private func dashboardAction(_ key:String) {
        guard let library else { return }
        let index = Int(key.split(separator:":").last ?? "") ?? -1
        if key.hasPrefix("songStart:"){openSong(String(key.dropFirst(10)),library,fromStart:true);return}
        if key.hasPrefix("song:"){openSong(String(key.dropFirst(5)),library);return}
        #if os(iOS)
        if key.hasPrefix("external:"), shelf.items.indices.contains(index),
           let id=shelf.items[index]["ratingKey"] as? String, let root=TVPoster.window?.rootViewController {
            let file=originalDirectory(library).appendingPathComponent(cacheKey(id)+".media")
            let fm=FileManager.default
            let temp=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            do {
                guard fm.fileExists(atPath:file.path) else { throw Problem.empty }
                let details=try? Data(contentsOf:file.deletingPathExtension().appendingPathExtension("json"))
                let stored=details.flatMap { try? JSONSerialization.jsonObject(with:$0) as? Row }
                let ext=stored?["container"] as? String ?? "mkv"
                let shared=temp.appendingPathExtension(["mp4","mkv","mov","m4v","avi","webm"].contains(ext) ? ext:"mkv")
                try fm.linkItem(at:file,to:shared)
                let sheet=UIActivityViewController(activityItems:[shared],applicationActivities:nil)
                sheet.popoverPresentationController?.sourceView=root.view
                sheet.popoverPresentationController?.sourceRect=CGRect(x:root.view.bounds.midX,y:root.view.bounds.midY,width:1,height:1)
                sheet.completionWithItemsHandler={ _,_,_,_ in try? fm.removeItem(at:shared) }
                root.present(sheet,animated:true)
            }catch{
                let alert=UIAlertController(title:"Download this title first",message:"Open a downloaded file in another player without sharing your server address.",preferredStyle:.alert)
                alert.addAction(UIAlertAction(title:"OK",style:.default))
                root.present(alert,animated:true)
            }
            return
        }
        if key=="castPicker",let root=TVPoster.window?.rootViewController {
            castSession.show(root,library,"")
            return
        }
        #endif
        if key.hasPrefix("cast:"), shelf.items.indices.contains(index),
           let id=shelf.items[index]["ratingKey"] as? String, Library.safe(id),
           let root=TVPoster.window?.rootViewController {
            castSession.show(root,library,id)
            return
        }
        if key.hasPrefix("local:") { localAction(key,index,library);return }
        switch key {
        case "refreshLibraries":
            let currentScope = shelf.scope
            Task { @MainActor in
                guard let refreshed = try? await library.sections(),
                      self.shelf.scope == currentScope, self.page == "dashboard" else { return }
                self.applySections(refreshed)
                self.displayDashboard()
            }
        case "libraries": listing = true; displayDashboard()
        case "appIcon:0","appIcon:1":
            let name = index == 1 ? "FelzyClassic" : nil
            guard UIApplication.shared.supportsAlternateIcons, UIApplication.shared.alternateIconName != name else { return }
            Task { @MainActor in
                do { try await UIApplication.shared.setAlternateIconName(name) }
                catch { self.show("error","Could not change app icon") }
            }
        case "clearImages": Self.pictures.removeAllObjects(); startService(service)
        case "refreshHomeSources": startService(service)
        case _ where key.hasPrefix("visit:"): visitHome(key,library)
        case "home": returnHome()
        case "explore" where service == .plex:
            fetch(replace:shelf.explore) { try await self.explorePage(library) }
        case _ where key.hasPrefix("discover:") && service == .plex && shelf.explore:
            guard shelf.items.indices.contains(index),shelf.items[index]["discover"] as? Bool == true,
                  let title=shelf.items[index]["title"] as? String else { return }
            fetch { try await library.search(title) }
        case "options": libraryList()
        case _ where key.hasPrefix("lookup:"):
            let id=String(key.dropFirst(7))
            fetch {
                let row=try await library.info(id)
                return Library.Shelf(title:"Saved Title",path:"",items:[row])
            }
        case "favorites" where service != .plex:
            fetch { try await library.page("Favorites",library.recent.replacingOccurrences(of:"Movie,Episode",with:"Movie,Episode,Series")+"&Filters=IsFavorite") }
        case _ where key.hasPrefix("goShow:") || key.hasPrefix("goSeason:"):
            guard shelf.items.indices.contains(index),shelf.items[index]["type"] as? String=="episode",
                  let id=shelf.items[index]["ratingKey"] as? String else { return }
            let exact=key.hasPrefix("goSeason:")
            run {
                let episode=try await library.info(id)
                try Task.checkCancellation()
                guard let series=episode[library.service == .plex ? "grandparentRatingKey":"seriesId"] as? String,Library.safe(series) else { throw Problem.empty }
                let season=episode[library.service == .plex ? "parentRatingKey":"seasonId"] as? String
                if exact && season?.isEmpty != false { throw Problem.empty }
                self.openSelected(parent:["type":"show","ratingKey":series,"title":episode["grandparentTitle"] ?? "Episodes"],target:exact ? season:nil)
            }
        case _ where key.hasPrefix("season:") && shelf.seasons.indices.contains(index):
            let old=shelf
            fetch(replace:true) { try await library.episodes(old.seriesTitle,old.seasons,index,old.items.filter { $0["type"] as? String != "episode" }) }
        case "collections":
            if let id=shelf.sectionID { fetch { try await library.collections(id) } }
        case "streams":
            if let id=shelf.sectionID,let query=shelf.query {
                let title=shelf.title
                fetch(replace:true) { try await library.section(id,title:title,query:query,streams:true) }
            }
        case "recommended":
            let candidates=shelf.items
            if let id=shelf.sectionID { fetch { try await library.recommended(id,candidates) } }
        case "history": fetch { try await library.history(self.sections) }
        case _ where key.hasPrefix("term:"):
            fetch { try await library.search(String(key.dropFirst(5))) }
        case _ where key=="recordings" || key.hasPrefix("cancelrule:") || key.hasPrefix("guidefind:"):
            let menu=recordingMenu,scope=shelf.scope
            Task { @MainActor in
                let current={ self.page=="dashboard" && self.recordingMenu === menu && self.shelf.scope==scope }
                let id=key.hasPrefix("cancelrule:") ? String(key.dropFirst(11)) : nil
                let labels:[String]
                do {
                    if key.hasPrefix("guidefind:") { labels=try await library.guideWindow(index) }
                    else { labels=try await menu.run(library,id,current:current) }
                } catch Problem.denied { labels=["denied"] }
                catch { labels=[] }
                guard current() else { return }
                if labels.first=="removed" { self.scheduled.removeAll() }
                self.directory=["kind":key,"labels":labels,"serial":UUID().uuidString]
                self.displayDashboard()
            }
        case "syncWatched":
            guard shelf.home, !listing else { return }
            let completed=pendingWatching?.owner==library.homeIdentity ? pendingWatching?.completed : nil
            refreshWatching(library,completed:completed)
        case _ where key.hasPrefix("media:"):
            guard shelf.items.indices.contains(index),let id=shelf.items[index]["ratingKey"] as? String else { return }
            let op=String(key.split(separator:":")[1])
            Task { @MainActor in
                var labels=[String]()
                do {
                    if self.service == .plex && ["watch","unwatch"].contains(op) {
                        let box=try await library.get("/library/metadata/"+id)
                        guard let guid=(box["Metadata"] as? [Row])?.first?["guid"] as? String,
                            guid.hasPrefix("plex://show/") || guid.hasPrefix("plex://movie/"),
                            let last=guid.split(separator:"/").last, Library.safe(String(last)) else { throw Problem.empty }
                        let verb=op=="watch" ? "addToWatchlist":"removeFromWatchlist"
                        let token=try await self.account()
                        _ = try await self.request("https://discover.provider.plex.tv/actions/"+verb+"?ratingKey="+String(last),token,put:true)
                    } else { try await library.changeMedia(id,op) }
                    labels=["Saved"]
                } catch {}
                guard self.page=="dashboard",self.library?.id==library.id else { return }
                if !labels.isEmpty && ["seen","unseen"].contains(op) {
                    if let row=self.shelf.items.first(where:{ $0["ratingKey"] as? String == id }) {
                        self.history(library,row,op=="seen",manual:true)
                    }
                    for i in self.shelf.items.indices where self.shelf.items[i]["ratingKey"] as? String == id {
                        UserDefaults.standard.removeObject(forKey:self.resumeKey(self.shelf.items[i]))
                        self.shelf.items[i]["viewCount"] = op=="seen" ? 1 : 0
                        self.shelf.items[i]["viewOffset"] = 0
                    }
                    if self.shelf.home { self.homeSnapshot = self.shelf }
                }
                self.directory=["kind":key,"labels":labels,"serial":UUID().uuidString]
                self.displayDashboard()
            }
        case "search":
            prompt("Search titles") { term in
                if term.isEmpty { self.browse(); return }
                self.fetch { try await library.search(term) }
            }
        case "account": pickProvider()
        case _ where key.hasPrefix("server:") && serverChoices.indices.contains(index):
            let (target,id)=serverChoices[index]
            if target == .plex && !id.isEmpty { UserDefaults.standard.set(id,forKey:"plexServer") }
            startService(target)
        case _ where key=="signoutall" || key.hasPrefix("forgetserver:"):
            let all=key=="signoutall"
            guard all || serverChoices.indices.contains(index) else { return }
            let targets=all ? Array(Service.allCases) : [serverChoices[index].0]
            for target in targets {
                let status=SecItemDelete(Library.entry(target) as CFDictionary)
                guard status==errSecSuccess || status==errSecItemNotFound else {
                    show("error","Could not remove login");return
                }
                if target == .plex { UserDefaults.standard.removeObject(forKey:"plexServer");servers.removeAll() }
            }
            serverChoices.removeAll()
            if targets.contains(service) { close(chooseServer:true) } else { startService(service) }
        case _ where key.hasPrefix("addserver:") && Service.allCases.indices.contains(index):
            let target=Service.allCases[index]
            if target == .plex { startService(target) }
            else { service=target;credentials() }
        case _ where key.hasPrefix("tasks:"):
            let scope=shelf.scope, controller=admin
            Task { @MainActor in
                let current={ self.admin === controller && self.shelf.scope==scope && self.page=="dashboard" }
                var result=await controller.run(library,key,current:current)
                guard current() else { return }
                result["kind"]=key
                result["serial"]=UUID().uuidString
                self.directory=result
                self.displayDashboard()
            }
        case _ where key=="music" || key.hasPrefix("music:") || key.hasPrefix("subfind:") || key.hasPrefix("subsave:") || key=="servers" || key.hasPrefix("accountprefs") || key == "profiles" || key == "watchlist":
            let scope = shelf.scope
            Task { @MainActor in
                let labels = (try? await self.options(library,key,index)) ?? []
                guard self.shelf.scope == scope,self.page == "dashboard" else { return }
                let keys=self.serverChoices.map { $0.0 == .plex ? "Plex-"+$0.1 : $0.0.rawValue }
                let current=library.service == .plex ? "Plex-"+library.id : library.service.rawValue
                self.directory = ["kind":key,"labels":labels,"keys":keys,"active":keys.firstIndex(of:current) ?? -1,"icons":key=="profiles" ? self.memberIcons : [],"serial":UUID().uuidString]
                self.displayDashboard()
            }
        case _ where key.hasPrefix("member:") && visitOrigin==nil: switchMember(library,index)
        case _ where key.hasPrefix("find:") && titles.indices.contains(index):
            let title = titles[index]
            fetch { try await library.search(title) }
        case "playlists" where service == .plex:
            let scope=shelf.scope
            Task { @MainActor in
                let data=try? await library.get("/playlists?playlistType=video")
                guard self.shelf.scope == scope, self.page == "dashboard" else { return }
                let pairs=(data?["Metadata"] as? [Row] ?? []).compactMap { row -> (String,String)? in
                    guard let id=row["ratingKey"] as? String, Int(id) != nil,
                          let title=row["title"] as? String else { return nil }
                    return (id,title)
                }
                self.playlistIDs=pairs.map { $0.0 }
                self.directory=["kind":key,"labels":pairs.map { $0.1 },"serial":UUID().uuidString]
                self.displayDashboard()
            }
        case _ where key.hasPrefix("playlist:") && service == .plex && playlistIDs.indices.contains(index):
            let id=playlistIDs[index]
            let title=(directory?["labels"] as? [String])?[index] ?? "Playlist"
            fetch { try await library.page(title,"/playlists/"+id+"/items") }
        #if canImport(FelzyKit)
        case _ where key.hasPrefix("service:"):
            let parts=key.split(separator:":",maxSplits:2)
            guard parts.count==3 else { return }
            let owner=prepareServices(library)
            let ticket=String(parts[1])
            integrations?.request(command:String(parts[2])) { [weak self] json in
                guard let self, self.integrationOwner==owner, self.integrations != nil,
                      var result=try? JSONSerialization.jsonObject(with:Data(json.utf8)) as? Row else { return }
                result["ticket"]=ticket
                self.serviceView=result
                if self.page=="dashboard" { self.displayDashboard() }
            }
        #endif
        case _ where key.hasPrefix("preferences:"):
            if let prefs = try? JSONSerialization.jsonObject(with:Data(key.dropFirst(12).utf8)) as? Row,
               PropertyListSerialization.propertyList(prefs,isValidFor:.binary) {
                let prior=preferences["allowCasting"] as? Bool ?? true
                UserDefaults.standard.set(prefs,forKey:"homePreferences")
                UserDefaults.standard.set(true,forKey:"deviceSettingsImported4")
                let allowed=prefs["allowCasting"] as? Bool ?? true
                if prior != allowed {
                    if allowed { listenForCasts() } else { receiver.stop() }
                }
            }
        case _ where key.hasPrefix("layout:"):
            if var layout = try? JSONDecoder().decode([String:[String]].self,from:Data(key.dropFirst(7).utf8)) {
                if let selected=layout.removeValue(forKey:"homeSources"){
                    UserDefaults.standard.set(selected,forKey:"homeSources-"+homeKey(library))
                }
                UserDefaults.standard.set(layout,forKey:layoutKey(library))
            }
        case _ where key.hasPrefix("sidebar:"):
            let ids = key.dropFirst(8).split(separator:",").compactMap { part -> String? in
                guard let i = Int(part),sections.indices.contains(i) else { return nil }
                return sections[i]["key"] as? String
            }
            UserDefaults.standard.set(ids,forKey:"sidebar-"+layoutKey(library))
        case _ where key.hasPrefix("live:") || key.hasPrefix("record:") || key.hasPrefix("recordseries:"):
            guard service == .plex || hasLiveTV,let guide = shelf.guide,guide.indices.contains(index) else { return }
            let row = guide[index]
            if key.hasPrefix("live:"),let path = row["tune"] as? String { tune(path,library) }
            else if !key.hasPrefix("live:"),let guid = row["guid"] as? String {
                let series = key.hasPrefix("recordseries:")
                let allowed = series ? (row["recordSeries"] ?? row["episodic"]) as? Bool : row["record"] as? Bool
                guard allowed ?? (service == .plex && !series),
                      let end = row["end"] as? Int, end > Int(Date().timeIntervalSince1970) else { return }
                let request = [library.base,library.user,guid,series ? "series":"once"].joined(separator:"|")
                guard scheduled.insert(request).inserted else {
                    menu([("Check your DVR for this recording",{ self.browse() })])
                    return
                }
                show("prepare","Scheduling recording")
                run {
                    do {
                        try await library.schedule(guid,series:series)
                        if library.service != .plex { self.scheduled.remove(request) }
                        self.menu([("Recording scheduled",{ self.browse() })])
                    } catch {
                        self.scheduled.remove(request)
                        if !Task.isCancelled { self.menu([("Recording not confirmed. Check your DVR.",{ self.browse() })]) }
                    }
                }
            }
        case _ where key.hasPrefix("guide:") && (service == .plex || hasLiveTV):
            let scope = shelf.scope
            Task { @MainActor [weak self] in
                let programs = (try? await library.nowPlayingGuide(max(0,min(336,index)))) ?? [["title":"Guide unavailable"]]
                guard let self,self.shelf.scope == scope,self.page == "dashboard" else { return }
                self.shelf.guide = programs
                self.displayDashboard()
            }
        case "prev" where shelf.start>0: turnPage(max(0,shelf.start-Library.limit))
        case "next" where shelf.more: turnPage(shelf.start+Library.limit)
        case "back":
            if visitOrigin != nil && parents.isEmpty && !listing { returnHome(); return }
            if shelf.sectionID != nil && !listing { returnHome(); return }
            if listing { listing = false; browse() }
            else if let parent = parents.popLast() {
                listing = shelf.fromPicker
                shelf = parent
                browse()
            } else { close() }
        default:
            if key.hasPrefix("query:"),let id = shelf.sectionID {
                let title = shelf.title
                fetch(replace:true) { try await library.section(id,title:title,query:String(key.dropFirst(6))) }
                return
            }
            if key.hasPrefix("extras:") || key.hasPrefix("metadata:") {
                loadExtras(index,metadataOnly:key.hasPrefix("metadata:"))
                return
            }
            if ((listing && key.hasPrefix("section:")) || key.hasPrefix("library:")) && sections.indices.contains(index) {
                let section = sections[index]
                guard let id = section["key"] as? String,Library.safe(id) else { return }
                let title = section["title"] as? String ?? "Library"
                #if os(tvOS)
                let progressive = true
                #else
                let progressive = false
                #endif
                fetch(openingLibrary:true) { try await library.section(id,title:title,query:"0:0:0",firstRows:progressive) }
            } else if !listing && ["item","play","resume"].contains(String(key.prefix { $0 != ":" })) && shelf.items.indices.contains(index) {
                shelf.selected = index
                let type = current["type"] as? String
                if type == "show" || type == "season" || type == "collection" || key.hasPrefix("item:") { openSelected() }
                else {
                    let args = key.split(separator:":")
                    #if os(iOS)
                    if castSession.connected,type=="movie" || type=="episode" {
                        guard let id=current["ratingKey"] as? String,Library.safe(id) else {return}
                        castSession.confirm(id,start:key.hasPrefix("resume:") ? savedOffset(current)*1000 : 0)
                        return
                    }
                    #endif
                    let choices = args.count == 4 || args.count == 5
                    resolve(key.hasPrefix("resume:") ? savedOffset(current) : 0,
                            audioChoice:choices ? Int(args[1]) ?? -1 : -1,
                            subtitleChoice:choices ? Int(args[2]) ?? -1 : -1,
                            version:args.count==5 ? String(args[3]).removingPercentEncoding:nil)
                }
            }
        }
    }

    fileprivate static func artwork(_ handle:String) async -> UIImage? {
        if let logo=lab.castLogo,logo.handle==handle { return logo.image }
        let parts = handle.split(separator:":")
        if parts.count==2,let id=Int(parts[0]),id<0,id > -Int.max,let active=lab.library {
            if active.service != .plex {
                let index = -id-1
                guard lab.musicImages.indices.contains(index),
                      let bytes=try? await active.image("/Items/"+lab.musicImages[index]+"/Images/Primary?maxWidth=600") else { return nil }
                return UIImage(data:bytes)
            }
            let wide=parts[1]=="hero"
            let path="/library/metadata/"+String(-id)+(wide ? "/art" : "/thumb")
            let key=("music:"+active.id+":"+path) as NSString
            if let image=pictures.object(forKey:key){return image}
            let dims=wide ? "width=960&height=540" : "width=300&height=300"
            guard let bytes=try? await active.image("/photo/:/transcode?"+dims+"&minSize=1&upscale=0&url="+Library.escape(path)),
                  let image=UIImage(data:bytes) else { return nil }
            pictures.setObject(image,forKey:key,cost:bytes.count)
            return image
        }
        if parts.count==4,parts[0]==lab.shelf.scope,let active=lab.library,let i=Int(parts[3]),lab.page=="player",lab.shelf.items.indices.contains(lab.shelf.selected) {
            let rows=parts[2]=="queue" ? lab.episodeQueue : (lab.current["Chapter"] as? [Row] ?? [])
            guard rows.indices.contains(i) else { return nil }
            let path:String
            if lab.service != .plex, parts[2]=="queue", let id=rows[i]["ratingKey"] as? String, Library.safe(id) {
                path="/Items/"+id+"/Images/Primary?maxWidth=400"
            } else if let image=rows[i]["thumb"] as? String, !image.contains(".."),image.hasPrefix(lab.service == .plex ? "/library/" : "/Items/") {
                path=image
            } else { return nil }
            let key=("preview:"+active.id+":"+path) as NSString
            if let image=pictures.object(forKey:key) { return image }
            let endpoint=lab.service == .plex ? "/photo/:/transcode?width=400&height=225&minSize=0&upscale=0&url="+Library.escape(path) : path
            guard let data=try? await active.image(endpoint),
                  let image=UIImage(data:data) else { return nil }
            pictures.setObject(image,forKey:key,cost:Int(image.size.width*image.size.height)*4)
            return image
        }
        if parts.count==3,parts[0]==lab.shelf.scope,parts[2]=="station",let active=lab.library {
            guard let index=Int(parts[1]),let guide=lab.shelf.guide,guide.indices.contains(index),
                  let path=guide[index]["stationPath"] as? String else { return nil }
            let cacheKey=("station:"+active.id+":"+path) as NSString
            if let icon=pictures.object(forKey:cacheKey) { return icon }
            let request = active.service == .plex
                ? "/photo/:/transcode?width=150&height=100&minSize=0&upscale=0&url="+Library.escape(path) : path
            guard let data=try? await active.image(request),
            let icon=UIImage(data:data) else { return nil }
            pictures.setObject(icon,forKey:cacheKey,cost:data.count)
            return icon
        }
        guard parts.count==3,let i=Int(parts[1]) else { return nil }
        let active:Library,item:Row
        if let source=lab.homeSources[String(parts[0])],lab.shelf.home,source.items.indices.contains(i){
            active=source.library
            item=source.items[i]
        } else {
            guard parts[0]==lab.shelf.scope,lab.shelf.items.indices.contains(i),let value=lab.library else {return nil}
            active=value
            item=lab.shelf.items[i]
        }
        let cacheKey = handle as NSString
        if let cached = pictures.object(forKey:cacheKey) { return cached }
        try? await Task.sleep(nanoseconds:90_000_000)
        guard !Task.isCancelled else { return nil }
        let logo = parts[2] == "logo", wide = parts[2] == "hero"
        var bytes:Data?
        if item["discover"] as? Bool == true {
            guard !logo,active.service == .plex else { return nil }
            bytes = try? await Library.discoverImage(item,wide:wide,token:lab.storedPlexToken())
        } else if logo { bytes = try? await active.logo(item) }
        else {
            bytes = try? await active.art(item,wide:wide,posterMode:String(parts[2]))
            if bytes == nil && !Task.isCancelled { bytes = try? await active.art(item,wide:!wide) }
        }
        let size = wide ? CGSize(width:1280,height:720) : logo ? CGSize(width:820,height:300) : CGSize(width:300,height:450)
        guard !Task.isCancelled,let bytes,let image=UIImage(data:bytes),
              let thumb=await image.byPreparingThumbnail(ofSize:size) else { return nil }
        pictures.setObject(thumb,forKey:cacheKey,cost:Int(thumb.size.width*thumb.size.height)*4)
        lab.mark("home-art")
        return thumb
    }
    private static let pictures:NSCache<NSString,UIImage> = {
        let cache = NSCache<NSString,UIImage>()
        cache.totalCostLimit = 14*1024*1024
        return cache
    }()
}

@objc(FelzyHomeArt) @MainActor final class FelzyHomeArt: UIImageView {
    private var spoilerOverlay: UIVisualEffectView?
    @objc var blurred = false {
        didSet {
            guard blurred != oldValue else { return }
            spoilerOverlay?.removeFromSuperview()
            spoilerOverlay = nil
            if blurred {
                let overlay = UIVisualEffectView(effect: UIBlurEffect(style: .dark))
                overlay.frame = bounds
                overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                overlay.isUserInteractionEnabled = false
                addSubview(overlay)
                spoilerOverlay = overlay
            }
        }
    }
    private var request:Task<Void,Never>?
    @objc var onReady: (([String:Any]) -> Void)?
    @objc var handle:String? {
        didSet {
            guard oldValue != handle else { return }
            request?.cancel()
            image = nil
            guard let handle else { return }
            contentMode = handle.hasSuffix(":logo") || handle.hasSuffix(":station") ? .scaleAspectFit : .scaleAspectFill
            clipsToBounds = true
            request = Task { [weak self] in
                let fetched = await FelzyPlex.artwork(handle)
                if !Task.isCancelled && self?.handle == handle {
                    self?.image = fetched
                    if let fetched { self?.onReady?(["ratio":fetched.size.width/max(1,fetched.size.height)]) }
                }
            }
        }
    }
    deinit { request?.cancel() }
}

// Pairing keys are device-only. A media server grant is never stored with them.
private enum CastTrust {
    static func query(_ role:String,_ id:String?=nil)->Row {
        var q:Row=[kSecClass as String:kSecClassGenericPassword,
            kSecAttrService as String:"com.timstephens24.felzy.cast."+role]
        if let id {q[kSecAttrAccount as String]=id}
        return q
    }
    static func load(_ role:String,_ id:String)->SymmetricKey? {
        var q=query(role,id)
        q[kSecReturnData as String]=true
        var result:CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary,&result)==errSecSuccess,
              let bytes=result as? Data,bytes.count==32 else{return nil}
        return SymmetricKey(data:bytes)
    }
    static func save(_ role:String,_ id:String,_ key:SymmetricKey) {
        let q=query(role,id)
        let fields:Row=[kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
                        kSecValueData as String:key.withUnsafeBytes {Data($0)}]
        let result=SecItemAdd(q.merging(fields){_,v in v} as CFDictionary,nil)
        if result==errSecDuplicateItem {SecItemUpdate(q as CFDictionary,fields as CFDictionary)}
    }
    static func proof(_ domain:String,_ challenge:Data,_ nonce:Data,_ receiver:String,_ sender:String)->Data {
        var data=Data((domain+"auth|").utf8)+challenge+nonce
        for id in [receiver,sender] {
            data.append(withUnsafeBytes(of:UInt32(id.utf8.count).bigEndian){Data($0)})
            data.append(Data(id.utf8))
        }
        return data
    }
    static func session(_ domain:String,_ salt:Data,_ secret:SymmetricKey)->SymmetricKey {
        let session=HKDF<SHA256>.deriveKey(inputKeyMaterial:secret,salt:salt,info:Data((domain+"session").utf8),outputByteCount:32)
        return HKDF<SHA256>.deriveKey(inputKeyMaterial:session,salt:Data(),info:Data("encryption".utf8),outputByteCount:32)
    }
}

@MainActor private final class CastChoice:UIButton {
    // A remote Select can arrive without UIButton's primary action in a React TV modal.
    override func pressesBegan(_ presses:Set<UIPress>,with event:UIPressesEvent?) {
        if isFocused,presses.contains(where:{$0.type == .select}) {
            sendActions(for:.primaryActionTriggered)
            return
        }
        super.pressesBegan(presses,with:event)
    }
    override func didUpdateFocus(in context:UIFocusUpdateContext,with coordinator:UIFocusAnimationCoordinator) {
        super.didUpdateFocus(in:context,with:coordinator)
        backgroundColor=isFocused ? .white:UIColor(white:0.14,alpha:1)
        setTitleColor(isFocused ? .black:.white,for:.normal)
        if isFocused,let scroll=superview?.superview as? UIScrollView {
            scroll.scrollRectToVisible(convert(bounds,to:scroll),animated:true)
        }
    }
}

// Use a focusable overlay so discovery, pairing and controls keep the same layout.
@MainActor private final class CastMenu:UIViewController {
    let heading=UILabel()
    var options=[String]()
    var cancelIndex:Int?
    var persistent=Set<Int>()
    var picked:((Int)->Void)?
    private var finished=false
    private var first:CastChoice?
    override var preferredFocusEnvironments:[UIFocusEnvironment] {
        if let first {return [first]}
        return super.preferredFocusEnvironments
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor=UIColor.black.withAlphaComponent(0.54)
        let box=UIView()
        box.backgroundColor=UIColor(white:0.085,alpha:1)
        box.layer.cornerRadius=40
        let scroll=UIScrollView(),list=UIStackView()
        list.axis = .vertical
        list.spacing=8
        view.addSubview(box);box.addSubview(heading);box.addSubview(scroll);scroll.addSubview(list)
        for v in [box,heading,scroll,list] {v.translatesAutoresizingMaskIntoConstraints=false}
        heading.textColor = .white
        let touch=traitCollection.userInterfaceIdiom != .tv
        let rowHeight:CGFloat=touch ? 50:82
        heading.font=UIFont.systemFont(ofSize:touch ? 19:34,weight:.bold)
        heading.numberOfLines=3
        for (i,name) in options.enumerated() {
            let row=CastChoice(frame:.zero)
            row.tag=i
            row.setTitle(name,for:.normal)
            row.titleLabel?.font=UIFont.systemFont(ofSize:touch ? 16:28,weight:.medium)
            row.contentHorizontalAlignment = .left
            row.contentEdgeInsets=UIEdgeInsets(top:0,left:32,bottom:0,right:32)
            row.backgroundColor=UIColor(white:0.14,alpha:1)
            row.layer.cornerRadius=rowHeight/2
            row.addTarget(self,action:#selector(selectRow(_:)),for:.primaryActionTriggered)
            list.addArrangedSubview(row)
            row.heightAnchor.constraint(equalToConstant:rowHeight).isActive=true
            if i==0 {first=row}
        }
        NSLayoutConstraint.activate([
            box.centerXAnchor.constraint(equalTo:view.centerXAnchor),box.centerYAnchor.constraint(equalTo:view.centerYAnchor),
            box.widthAnchor.constraint(equalToConstant:touch ? min(480,view.bounds.width-40):760),
            heading.topAnchor.constraint(equalTo:box.topAnchor,constant:36),
            heading.leadingAnchor.constraint(equalTo:box.leadingAnchor,constant:54),
            heading.trailingAnchor.constraint(equalTo:box.trailingAnchor,constant:-54),
            scroll.topAnchor.constraint(equalTo:heading.bottomAnchor,constant:30),
            scroll.leadingAnchor.constraint(equalTo:box.leadingAnchor,constant:24),
            scroll.trailingAnchor.constraint(equalTo:box.trailingAnchor,constant:-24),
            scroll.bottomAnchor.constraint(equalTo:box.bottomAnchor,constant:-24),
            scroll.heightAnchor.constraint(equalToConstant:min(touch ? max(58,view.bounds.height-250):630,CGFloat(min(7,options.count))*(rowHeight+8)-8)),
            list.widthAnchor.constraint(equalTo:scroll.frameLayoutGuide.widthAnchor),
            list.leadingAnchor.constraint(equalTo:scroll.contentLayoutGuide.leadingAnchor),
            list.trailingAnchor.constraint(equalTo:scroll.contentLayoutGuide.trailingAnchor),
            list.topAnchor.constraint(equalTo:scroll.contentLayoutGuide.topAnchor),
            list.bottomAnchor.constraint(equalTo:scroll.contentLayoutGuide.bottomAnchor)])
    }
    @objc private func selectRow(_ button:CastChoice) {
        if !finished && persistent.contains(button.tag) { picked?(button.tag);return }
        finish(button.tag)
    }
    private func finish(_ index:Int) {
        if finished {return}
        finished=true
        let callback=picked
        dismiss(animated:false) { callback?(index) }
    }
    override func pressesBegan(_ presses:Set<UIPress>,with event:UIPressesEvent?) {
        if presses.contains(where:{$0.type == .menu}) {finish(cancelIndex ?? options.count-1);return}
        super.pressesBegan(presses,with:event)
    }
}

// Both names use the same listener and pairing store. The first entry
// remains the v2 protocol domain, including on an older staged host.
private let castServiceTypes = (Bundle.main.object(forInfoDictionaryKey:"NSBonjourServices") as? [String]) ?? []
private let castPairingService = castServiceTypes.first ?? ""

@MainActor private final class TVCastSession: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
    private var browsers=[NetServiceBrowser]()
    private var peers=[NetService]()
    private var socket:URLSessionWebSocketTask?
    private var key:SymmetricKey?
    private var sequence:UInt64=0
    private var receiverID=""
    private var receiver=""
    private var video=""
    private var library:Library?
    private weak var root:UIViewController?
    private weak var prompt:CastMenu?
    private let service=castPairingService
    private let sender=TVCastReceiver.deviceID

    func close() {
        browsers.forEach { $0.stop() };browsers=[]
        peers.forEach { $0.stop() }; peers=[]
        socket?.cancel(with:.goingAway,reason:nil);socket=nil
        key=nil;sequence=0;library=nil
        prompt?.dismiss(animated:false);prompt=nil
    }
    private func menu(_ title:String,_ options:[String],persistent:Set<Int> = [],_ action:@escaping(Int)->Void) {
        if options.isEmpty, let current=prompt, current.options.count==1, current.presentingViewController != nil {
            current.heading.text=title
            return
        }
        let dialog=CastMenu()
        dialog.modalPresentationStyle = .overFullScreen
        dialog.heading.text=title
        dialog.options=options+["Close"]
        dialog.persistent=persistent
        dialog.picked={ [weak self] index in
            guard let self,self.library != nil else{return}
            if index<options.count {action(index)}
            else if self.key == nil {self.close()}
        }
        let previous=prompt
        prompt=dialog
        if let previous,previous.presentingViewController != nil {
            previous.dismiss(animated:false) { [weak self] in self?.root?.present(dialog,animated:false) }
        } else {
            root?.present(dialog,animated:false)
        }
    }
    func show(_ root:UIViewController,_ library:Library,_ item:String) {
        self.root=root;self.library=library;video=item
        if key != nil { controls();return }
        guard !service.isEmpty else{return}
        browsers.forEach { $0.stop() };browsers=[]
        peers.forEach { $0.stop() };peers=[]
        for type in castServiceTypes {
            let browser=NetServiceBrowser()
            browsers.append(browser);browser.delegate=self
            browser.searchForServices(ofType:type+".",inDomain:"local.")
        }
        let first=browsers.first
        menu("Searching for Felzy Receivers…",[]) {_ in}
        DispatchQueue.main.asyncAfter(deadline:.now()+3) { [weak self] in
            guard let self,let first,self.browsers.first === first else{return}
            self.browsers.forEach { $0.stop() };self.browsers=[]
            var seen=Set<String>()
            self.peers=self.peers.filter { peer in
                guard let data=peer.txtRecordData(),
                      let raw=NetService.dictionary(fromTXTRecord:data)["id"],
                      let id=String(data:raw,encoding:.utf8),!id.isEmpty,id != self.sender,
                      peer.port>0,peer.addresses?.isEmpty==false else{return false}
                return seen.insert(id).inserted
            }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            var options=self.peers.map{$0.name}
            if SecItemCopyMatching(CastTrust.query("sender") as CFDictionary,nil)==errSecSuccess {
                options.append("Forget Paired Senders")
            }
            let count=self.peers.count
            #if os(iOS)
            options.insert("This device",at:0)
            #endif
            self.menu(count==0 ? "No Receivers Found":"Cast to Device",options) { [weak self] choice in
                #if os(iOS)
                let i=choice-1
                #else
                let i=choice
                #endif
                if i<0 {self?.close();return}
                if i==count {
                    self?.menu("Forget All Paired Senders?",["Cancel","Forget"]) { choice in
                        if choice==1 {
                            SecItemDelete(CastTrust.query("sender") as CFDictionary)
                            NotificationCenter.default.post(name:.init("FelzyForgetSenders"),object:nil)
                        }
                    }
                    return
                }
                guard let self,self.peers.indices.contains(i) else{return}
                let peer=self.peers[i]
                self.peers=[peer];self.connect(peer)
            }
        }
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didFind service:NetService,moreComing:Bool) {
        guard browsers.contains(where:{$0 === browser}),peers.count<32*castServiceTypes.count else{return}
        peers.append(service)
        service.delegate=self;service.resolve(withTimeout:2.8)
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didRemove service:NetService,moreComing:Bool) {
        if browsers.contains(where:{$0 === browser}) {peers.removeAll { $0 == service }}
    }
    private func connect(_ peer:NetService) {
        let addresses=(peer.addresses ?? []).compactMap { data -> String? in
            guard data.count >= MemoryLayout<sockaddr_in>.size else{return nil}
            return data.withUnsafeBytes { bytes -> String? in
                guard let addr=bytes.baseAddress?.assumingMemoryBound(to:sockaddr.self),Int32(addr.pointee.sa_family)==AF_INET else{return nil}
                var host=[CChar](repeating:0,count:Int(NI_MAXHOST))
                guard getnameinfo(addr,socklen_t(data.count),&host,socklen_t(host.count),nil,0,NI_NUMERICHOST)==0 else{return nil}
                return String(cString:host)
            }
        }
        guard let host=addresses.first,peer.port>0,
              let url=URL(string:"ws://"+host+":"+String(peer.port)+"/cast") else{fail();return}
        menu("Connecting to Receiver…",[]) {_ in}
        let task=Library.http.webSocketTask(with:url)
        socket=task;task.maximumMessageSize=262144;task.resume()
        DispatchQueue.main.asyncAfter(deadline:.now()+65) { [weak self] in
            if let self,self.socket === task,self.key == nil {self.fail()}
        }
        Task {
            do { try await self.pair(task) }
            catch { if task === self.socket { self.fail() } }
        }
    }
    private func fail() {
        close();menu("Could Not Connect to Receiver",[]) {_ in}
    }
    private func frame(_ task:URLSessionWebSocketTask,_ type:String) async throws -> Row {
        guard case let .string(text)=try await task.receive(),socket === task,
              let msg=try JSONSerialization.jsonObject(with:Data(text.utf8)) as? Row,
              msg["type"] as? String == type else{throw Problem.denied}
        return msg
    }
    private func counter(_ direction:UInt32,_ n:UInt64)->Data {
        withUnsafeBytes(of:direction.bigEndian){Data($0)} + withUnsafeBytes(of:n.bigEndian){Data($0)}
    }
    private func pair(_ task:URLSessionWebSocketTask) async throws {
        let hello=try await frame(task,"hello")
        menu("Checking Receiver…",[]) {_ in}
        guard hello["v"] as? Int == 2,let device=hello["device"] as? Row,
              let id=device["id"] as? String,id != sender,let name=device["name"] as? String,
              let nonce=Data(base64Encoded:hello["nonce"] as? String ?? ""),nonce.count==32 else{throw Problem.denied}
        guard let peer=peers.first,let txt=peer.txtRecordData(),
              NetService.dictionary(fromTXTRecord:txt)["id"]==Data(id.utf8) else{throw Problem.denied}
        receiver=name;receiverID=id
        let domain=String(service.dropFirst().prefix(while:{$0 != "."}))+"-"
        let client:Row=["id":sender,"name":appleCastName,"platform":applePlatform,"kind":appleCastKind]
        if let saved=CastTrust.load("receiver",id) {
            let random=Data((0..<32).map{ _ in UInt8.random(in:0...255) })
            let proof=CastTrust.proof(domain,nonce,random,id,sender)
            let tag=HMAC<SHA256>.authenticationCode(for:proof,using:saved).map {String(format:"%02x",$0)}.joined()
            let auth:Row=["type":"auth","nonce":random.base64EncodedString(),"device":client,"tag":tag]
            try await task.send(.string(String(decoding:try JSONSerialization.data(withJSONObject:auth),as:UTF8.self)))
            let reply=try await task.receive()
            guard socket === task else{throw Problem.offline}
            if case let .data(data)=reply {
                try await receive(task,CastTrust.session(domain,nonce+random,saved),data,nil)
                return
            }
            guard case let .string(text)=reply,
                  let message=try JSONSerialization.jsonObject(with:Data(text.utf8)) as? Row,
                  message["type"] as? String=="unknown" else{throw Problem.denied}
        }
        let own=P256.KeyAgreement.PrivateKey()
        let pub=own.publicKey.x963Representation
        let random=Data((0..<32).map{ _ in UInt8.random(in:0...255) })
        let request:Row=["type":"pair","nonce":random.base64EncodedString(),"key":pub.base64EncodedString(),
                         "device":["id":sender,"name":appleCastName,"platform":applePlatform,"kind":appleCastKind]]
        try await task.send(.string(String(decoding:try JSONSerialization.data(withJSONObject:request),as:UTF8.self)))
        let response=try await frame(task,"pairKey")
        guard let other=Data(base64Encoded:response["key"] as? String ?? "") else{throw Problem.denied}
        let shared=try own.sharedSecretFromKeyAgreement(with:P256.KeyAgreement.PublicKey(x963Representation:other))
        var input=Data((domain+"pair|").utf8)+nonce+random
        for value in [pub,other,Data(id.utf8),Data(sender.utf8)] {
            input.append(withUnsafeBytes(of:UInt32(value.count).bigEndian){Data($0)})
            input.append(value)
        }
        let salt=Data(SHA256.hash(data:input))
        func derive(_ label:String)->SymmetricKey {
            shared.hkdfDerivedSymmetricKey(using:SHA256.self,salt:salt,sharedInfo:Data((domain+label).utf8),outputByteCount:32)
        }
        let code=derive("code").withUnsafeBytes { bytes in bytes.prefix(4).reduce(0){ $0*256+Int($1) } % 10000 }
        menu("Confirm on "+name+" · "+String(format:"%04d",code),[]) {_ in}
        let secret=derive("secret")
        guard case let .data(first)=try await task.receive() else{throw Problem.denied}
        try await receive(task,CastTrust.session(domain,nonce+random,secret),first,secret)
    }
    private func receive(_ task:URLSessionWebSocketTask,_ k:SymmetricKey,_ first:Data,_ secret:SymmetricKey?) async throws {
        var n:UInt64=0
        var data=first
        while socket === task {
            let box=try AES.GCM.SealedBox(combined:counter(1,n)+data)
            let plain=try AES.GCM.open(box,using:k)
            guard let msg=try JSONSerialization.jsonObject(with:plain) as? Row else{throw Problem.denied}
            if n==0 {
                guard msg["type"] as? String=="welcome" else{throw Problem.denied}
                if let secret {CastTrust.save("receiver",receiverID,secret)}
                key=k;controls()
            } else if msg["type"] as? String=="failed" {menu("Receiver Could Not Play This Title",[]) {_ in}}
            n+=1
            guard case let .data(next)=try await task.receive() else{throw Problem.denied}
            data=next
        }
        throw Problem.offline
    }
    private func send(_ message:Row) {
        guard let key,let task=socket else{return}
        do {
            let nonce=try AES.GCM.Nonce(data:counter(2,sequence))
            sequence+=1
            let sealed=try AES.GCM.seal(JSONSerialization.data(withJSONObject:message),using:key,nonce:nonce)
            task.send(.data(sealed.ciphertext+sealed.tag)) { [weak self] error in
                if error != nil {Task { @MainActor in if self?.socket === task {self?.fail()} }}
            }
        } catch { fail() }
    }
    var connected:Bool {key != nil}
    private func controls() {
        var actions=["Play on Receiver","Play / Pause","Stop Playback","Disconnect","Forget Receiver"]
        if video.isEmpty {actions[0]="This device"}
        menu("Cast to "+receiver,actions,persistent:[1,2]) { [weak self] i in
            guard let self else{return}
            if i==4 {
                SecItemDelete(CastTrust.query("receiver",self.receiverID) as CFDictionary)
                self.close();return
            }
            if i==3 {self.close();return}
            if i>0 {
                self.send(["type":"control","command":["type":i==1 ? "togglePause":"stop"]])
                return
            }
            if self.video.isEmpty {self.close();return}
            self.confirm(self.video,start:nil)
        }
    }
    func confirm(_ id:String,start:Int?) {
        guard let peer=socket else{return}
        menu("Share this server account with "+receiver+" for playback?",["Cancel","Play"]) { [weak self] choice in
            guard let self,choice==1,self.socket === peer,let server=self.library else{return}
            var access:Row=["kind":server.service.rawValue.uppercased(),"serverId":server.id,"name":server.service.rawValue,
                            "baseUrls":[server.base],"token":server.token,"deviceId":server.client]
            if server.service != .plex {access["userId"]=server.user}
            var item:Row=["type":"video","itemId":id]
            if let start {item["startMs"]=start}
            self.send(["type":"load","access":access,"item":item])
            self.controls()
        }
    }
}

// One foreground pairing at a time. Do not persist a sender's server grant.
@MainActor private final class TVCastReceiver {
    static let deviceID:String = {
        let key="FelzyCastDeviceID"
        if let saved=UserDefaults.standard.string(forKey:key),UUID(uuidString:saved) != nil {return saved}
        let id=UUID().uuidString
        UserDefaults.standard.set(id,forKey:key)
        return id
    }()
    private let id=TVCastReceiver.deviceID
    private var listener:NWListener?
    private var connection:NWConnection?
    private var key:SymmetricKey?
    private var incoming:UInt64=0
    private var outgoing:UInt64=0
    var connected:Bool { approved && connection != nil }
    private var approved=false
    private var pending=false
    private var name=""
    private var challenge=Data()
    private let service=castPairingService
    private var aliases=[NetService]()
    private weak var prompt:CastMenu?
    var open:((Row,Row) async throws -> Void)?
    var command:((Row)->Void)?
    var status:(()->Row?)?
    private var heartbeat:Task<Void,Never>?
    private var lastPrompt=Date.distantPast

    // Backgrounding closes the transport. Signing out also revokes the request to listen.
    private var enabled=false
    init() {
        NotificationCenter.default.addObserver(forName:.init("FelzyForgetSenders"),object:nil,queue:.main) { [weak self] _ in
            Task { @MainActor in self?.drop() }
        }
        NotificationCenter.default.addObserver(forName:UIApplication.didEnterBackgroundNotification,object:nil,queue:.main) { [weak self] _ in
            Task { @MainActor in self?.suspendListener() }
        }
        NotificationCenter.default.addObserver(forName:UIApplication.didBecomeActiveNotification,object:nil,queue:.main) { [weak self] _ in
            Task { @MainActor in self?.advertiseIfActive() }
        }
    }
    func stop() {
        enabled=false
        suspendListener()
    }
    private func suspendListener() {
        aliases.forEach { $0.stop() };aliases=[]
        listener?.cancel();listener=nil
        drop()
    }
    private func drop() {
        heartbeat?.cancel();heartbeat=nil
        connection?.cancel();connection=nil
        prompt?.dismiss(animated:false);prompt=nil
        key=nil;incoming=0;outgoing=0;approved=false;pending=false
    }
    func start() {
        enabled=true
        advertiseIfActive()
    }
    private func advertiseIfActive() {
        guard enabled,UIApplication.shared.applicationState == .active,listener==nil,!service.isEmpty else{return}
        let params=NWParameters.tcp
        let ws=NWProtocolWebSocket.Options()
        ws.autoReplyPing=true
        params.defaultProtocolStack.applicationProtocols.insert(ws,at:0)
        guard let server=try? NWListener(using:params) else{return}
        listener=server
        let info=["id":id,"name":appleCastName,"platform":applePlatform,"kind":appleCastKind]
        let record=NetService.data(fromTXTRecord:info.mapValues { Data($0.utf8) })
        server.service=NWListener.Service(name:appleCastName,type:service,domain:"local.",txtRecord:record)
        server.stateUpdateHandler={ [weak self,weak server] state in
            Task { @MainActor in
                guard let self,let server,self.listener === server else{return}
                self.aliases.forEach { $0.stop() };self.aliases=[]
                guard case .ready=state,let port=server.port else{return}
                for type in castServiceTypes.dropFirst() {
                    let alias=NetService(domain:"local.",type:type+".",name:appleCastName,port:Int32(port.rawValue))
                    guard alias.setTXTRecord(record) else{continue}
                    self.aliases.append(alias)
                    alias.publish()
                }
            }
        }
        server.newConnectionHandler={ [weak self] peer in
            Task { @MainActor in
                guard let self,self.listener === server,self.connection==nil,UIApplication.shared.applicationState == .active else {peer.cancel();return}
                self.accept(peer)
            }
        }
        server.start(queue:.main)
    }
    private func accept(_ peer:NWConnection) {
        connection=peer
        peer.stateUpdateHandler={ [weak self] state in
            Task { @MainActor in
                guard let self,self.connection === peer else{return}
                switch state {
                case .ready:
                    self.challenge=Data((0..<32).map{ _ in UInt8.random(in:0...255) })
                    self.send(["type":"hello","v":2,"nonce":self.challenge.base64EncodedString(),
                        "device":["id":self.id,"name":appleCastName,"platform":applePlatform,"kind":appleCastKind]],plain:true)
                    self.read(peer)
                case .failed,.cancelled:self.drop()
                default:break
                }
            }
        }
        peer.start(queue:.main)
        DispatchQueue.main.asyncAfter(deadline:.now()+12) { [weak self] in
            if let self,self.connection === peer,!self.pending && !self.approved {self.drop()}
        }
    }
    private func read(_ peer:NWConnection) {
        peer.receiveMessage { [weak self] data,_,_,error in
            Task { @MainActor in
                guard let self,self.connection === peer else{return}
                guard let data,data.count<=65536,error==nil else{self.drop();return}
                do {
                    if self.approved,let k=self.key {
                        let box=try AES.GCM.SealedBox(combined:self.iv(2,self.incoming)+data)
                        let content=try AES.GCM.open(box,using:k)
                        self.incoming+=1
                        guard let msg=try JSONSerialization.jsonObject(with:content) as? Row else{throw Problem.denied}
                        if msg["type"] as? String=="control",let cmd=msg["command"] as? Row {self.command?(cmd)}
                        if msg["type"] as? String=="load",let access=msg["access"] as? Row,let item=msg["item"] as? Row {
                            do { try await self.open?(access,item) }
                            catch { self.send(["type":"failed","failure":"PLAYBACK_FAILED"]) }
                        }
                    } else {
                        guard !self.pending,let msg=try JSONSerialization.jsonObject(with:data) as? Row else{throw Problem.denied}
                        if msg["type"] as? String=="auth" {try self.authenticate(msg,peer)}
                        else {try self.pair(msg,peer)}
                    }
                    if self.connection === peer {self.read(peer)}
                } catch {self.drop()}
            }
        }
    }
    private func iv(_ direction:UInt32,_ n:UInt64)->Data {
        withUnsafeBytes(of:direction.bigEndian){Data($0)} + withUnsafeBytes(of:n.bigEndian){Data($0)}
    }
    private func send(_ value:Row,plain:Bool=false) {
        guard let peer=connection else{return}
        do {
            var data=try JSONSerialization.data(withJSONObject:value)
            if !plain {
                guard let key,approved else{return}
                let sealed=try AES.GCM.seal(data,using:key,nonce:AES.GCM.Nonce(data:iv(1,outgoing)))
                data=sealed.ciphertext+sealed.tag;outgoing+=1
            }
            let meta=NWProtocolWebSocket.Metadata(opcode:plain ? .text:.binary)
            let ctx=NWConnection.ContentContext(identifier:"cast",metadata:[meta])
            peer.send(content:data,contentContext:ctx,isComplete:true,completion:.contentProcessed { _ in })
        } catch {drop()}
    }
    private func authenticate(_ msg:Row,_ peer:NWConnection)throws {
        guard let device=msg["device"] as? Row,let remote=device["id"] as? String,remote != id,
              let label=device["name"] as? String,label.count<=64,
              let random=Data(base64Encoded:msg["nonce"] as? String ?? ""),random.count==32,
              let hex=msg["tag"] as? String,hex.utf8.count==64,hex.count==64 else{throw Problem.denied}
        guard let saved=CastTrust.load("sender",remote) else{send(["type":"unknown"],plain:true);return}
        let domain=String(service.dropFirst().prefix(while:{$0 != "."}))+"-"
        var tag=Data()
        for offset in stride(from:0,to:64,by:2) {
            guard let byte=UInt8(hex.dropFirst(offset).prefix(2),radix:16) else{throw Problem.denied}
            tag.append(byte)
        }
        let proof=CastTrust.proof(domain,challenge,random,id,remote)
        guard HMAC<SHA256>.isValidAuthenticationCode(tag,authenticating:proof,using:saved) else{throw Problem.denied}
        key=CastTrust.session(domain,challenge+random,saved)
        name=label
        welcome(peer)
    }
    private func pair(_ msg:Row,_ peer:NWConnection)throws {
        guard msg["type"] as? String=="pair",Date().timeIntervalSince(lastPrompt)>5,
              let root=TVPoster.window?.rootViewController,root.presentedViewController==nil,
              let device=msg["device"] as? Row,let remote=device["id"] as? String,
              let label=device["name"] as? String,label.count<=64,
              let random=Data(base64Encoded:msg["nonce"] as? String ?? ""),random.count==32,
              let pub=Data(base64Encoded:msg["key"] as? String ?? "") else {throw Problem.denied}
        let own=P256.KeyAgreement.PrivateKey()
        let other=own.publicKey.x963Representation
        let shared=try own.sharedSecretFromKeyAgreement(with:P256.KeyAgreement.PublicKey(x963Representation:pub))
        let domain=String(service.dropFirst().prefix(while:{$0 != "."}))+"-"
        var input=Data((domain+"pair|").utf8)+challenge+random
        for value in [pub,other,Data(id.utf8),Data(remote.utf8)] {
            input.append(withUnsafeBytes(of:UInt32(value.count).bigEndian){Data($0)})
            input.append(value)
        }
        let salt=Data(SHA256.hash(data:input))
        func derive(_ label:String)->SymmetricKey {
            shared.hkdfDerivedSymmetricKey(using:SHA256.self,salt:salt,sharedInfo:Data((domain+label).utf8),outputByteCount:32)
        }
        let code=derive("code").withUnsafeBytes { bytes in bytes.prefix(4).reduce(0){ $0*256+Int($1) } % 10000 }
        let secret=derive("secret")
        key=CastTrust.session(domain,challenge+random,secret)
        pending=true;name=label;lastPrompt=Date()
        send(["type":"pairKey","key":other.base64EncodedString()],plain:true)
        let question=CastMenu()
        question.modalPresentationStyle = .overFullScreen
        question.heading.text="Allow "+label+" to Cast?\nMatch the code on both devices · "+String(format:"%04d",code)
        question.options=["Refuse","Allow Once","Allow & Remember"]
        question.cancelIndex=0
        question.picked={ [weak self] index in
            guard let self,self.connection === peer else{return}
            guard index==1 || index==2 else{self.send(["type":"refused"],plain:true);self.drop();return}
            if index==2 {CastTrust.save("sender",remote,secret)}
            self.welcome(peer)
        }
        prompt=question;root.present(question,animated:false)
        DispatchQueue.main.asyncAfter(deadline:.now()+60) { [weak self] in
            if let self,self.connection === peer,self.pending {self.drop()}
        }
    }
    private func welcome(_ peer:NWConnection) {
        self.approved=true;self.pending=false
        self.send(["type":"welcome"])
        self.heartbeat=Task { @MainActor [weak self] in
            while !Task.isCancelled {
                guard let self,self.connection === peer else{return}
                var msg:Row=["type":"state"]
                if var state=self.status?() {state["from"]=self.name;msg["state"]=state}
                self.send(msg)
                try? await Task.sleep(nanoseconds:1000000000)
            }
        }
    }
}
