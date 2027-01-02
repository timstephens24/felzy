#if canImport(UIKit)
import UIKit
#else
import Foundation
#endif
import Security
import CryptoKit
import ImageIO

typealias Row = [String:Any]
enum Problem: Error { case denied, expired, empty, offline, keychain, address, rejected }
enum Service: String, CaseIterable { case plex = "Plex", jellyfin = "Jellyfin", emby = "Emby" }

final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// A session is replaced on every account change. Never take paths or task IDs from UI input.
@MainActor final class ServerAdmin {
    private struct Entry {
        let id,name,state:String
        let progress:Int?
    }
    private var tickets=[String:Entry]()
    private var busy=false

    func run(_ library:Library,_ key:String,current:()->Bool) async -> Row {
        guard !busy else { return ["failed":true] }
        busy=true
        defer { busy=false }
        let previous=tickets
        tickets=[:]
        var submitted=false
        do {
            let parts=key.components(separatedBy:":")
            let plex=library.service == .plex
            let server=plex ? "Plex-"+library.id : library.service.rawValue
            guard current(),[2,4].contains(parts.count),parts[0]=="tasks" else { throw Problem.expired }
            let butler=plex && parts[1]=="Butler-"+library.id
            guard parts[1]==server || butler else { throw Problem.expired }
            if plex {
                // /library/sections alone is also readable by shared users.
                let root=try await library.get("/library")
                guard root["Directory"] is [Row] else { throw Problem.denied }
            } else {
                guard Library.safe(library.user) else { throw Problem.denied }
                let account=try await library.get("/Users/"+library.user)
                guard account["Id"] as? String == library.user,let policy=account["Policy"] as? Row,
                      let admin=policy["IsAdministrator"] as? NSNumber,
                      CFGetTypeID(admin)==CFBooleanGetTypeID(),admin.boolValue,
                      policy["IsDisabled"] as? Bool != true else { throw Problem.denied }
            }
            func list() async throws -> [Entry] {
                if butler {
                    let response=try await library.get("/butler")
                    let supported=["BackupDatabase","OptimizeDatabase","RefreshLibraries","RefreshEpgGuides","GenerateChapterThumbs","DeepMediaAnalysis"]
                    let tasks=response["ButlerTasks"] as? Row ?? response
                    guard let rows=tasks["ButlerTask"] as? [Row] else { throw Problem.offline }
                    return rows.compactMap { row in
                        guard let name=row["name"] as? String,supported.contains(name) else { return nil }
                        return Entry(id:name,name:row["title"] as? String ?? name,state:"Butler",progress:nil)
                    }
                }
                let response=try await library.get(plex ? "/library/sections" : "/ScheduledTasks")
                guard let rows=response[plex ? "Directory":"Items"] as? [Row] else { throw Problem.offline }
                return rows.compactMap { row in
                    guard let name=row[plex ? "title":"Name"] as? String,!name.isEmpty else { return nil }
                    if plex {
                        guard let raw=row["key"] else { return nil }
                        let id=String(describing:raw)
                        guard !id.isEmpty,id.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
                        return Entry(id:id,name:name,state:"",progress:nil)
                    }
                    guard let id=row["Id"] as? String,Library.safe(id),
                          row["IsHidden"] as? Bool != true,row["IsEnabled"] as? Bool != false else { return nil }
                    return Entry(id:id,name:name,state:row["State"] as? String ?? "",
                                 progress:(row["CurrentProgressPercentage"] as? NSNumber)?.intValue)
                }
            }
            var rows=try await list()
            if parts.count==4 {
                let verb=parts[2]
                guard let item=previous[parts[3]],current(),
                      rows.filter({ $0.id==item.id }).count==1,
                      rows.contains(where:{ $0.id==item.id && $0.name==item.name && $0.state==item.state })
                else { throw Problem.expired }
                if butler {
                    guard ["start","stop"].contains(verb) else { throw Problem.rejected }
                    _=try await library.get("/butler/"+item.id,adminMethod:verb=="start" ? "POST":"DELETE")
                } else if plex {
                    guard let suffix=["scan":"refresh","analyze":"analyze","metadata":"refresh?force=1"][verb]
                    else { throw Problem.rejected }
                    _=try await library.get("/library/sections/"+item.id+"/"+suffix,adminMethod:"GET")
                } else {
                    guard (verb=="start" && item.state=="Idle") || (verb=="stop" && item.state=="Running")
                    else { throw Problem.rejected }
                    _=try await library.get("/ScheduledTasks/Running/"+item.id,adminMethod:verb=="start" ? "POST":"DELETE")
                }
                submitted=true
                if !plex { rows=try await list() }
            }
            guard current() else { throw Problem.expired }
            let tasks:[Row]=rows.map { item in
                let ticket=UUID().uuidString
                tickets[ticket]=item
                var summary:Row=["ticket":ticket,"name":item.name,"state":item.state]
                if let progress=item.progress { summary["progress"]=progress }
                return summary
            }
            return ["server":library.service.rawValue+" · "+(URL(string:library.base)?.host ?? library.id),
                    "submitted":submitted,"tasks":tasks]
        } catch {
            if submitted { return ["refreshFailed":true] }
            if case Problem.denied=error { return ["denied":true] }
            return ["failed":true]
        }
    }
}

struct RecordingEntry: Equatable {
    let id,type,name,status:String
    let start:Int
}

@MainActor final class RecordingMenu {
    private var tickets=[String:RecordingEntry]()
    private var busy=false
    func run(_ library:Library,_ ticket:String?,current:()->Bool) async throws -> [String] {
        guard !busy,current() else { throw Problem.expired }
        busy=true
        defer { busy=false }
        let previous=tickets
        tickets=[:]
        let rows=try await library.recordingRows()
        guard current() else { throw Problem.expired }
        if let ticket {
            guard let entry=previous[ticket],
                  rows.filter({ $0.type==entry.type && $0.id==entry.id }) == [entry] else { throw Problem.expired }
            let path=library.service == .plex ?
                (entry.type=="air" ? "/media/grabbers/operations/" : "/media/subscriptions/") :
                (entry.type=="air" ? "/LiveTv/Timers/" : "/LiveTv/SeriesTimers/")
            _=try await library.get(path+entry.id,adminMethod:"DELETE")
            let updated=try await library.recordingRows()
            guard !updated.contains(where:{ $0.type==entry.type && $0.id==entry.id }) else { throw Problem.rejected }
            return ["removed"]
        }
        return ["rules"] + (try rows.map { entry in
            let key=UUID().uuidString
            tickets[key]=entry
            let item:Row=["ticket":key,"type":entry.type,"name":entry.name,"status":entry.status,"start":entry.start]
            return String(decoding:try JSONSerialization.data(withJSONObject:item),as:UTF8.self)
        })
    }
}

// Each app keeps its own server sessions. Never persist a password or use
// one server's authorization header for another host.
struct Library {
    static let plexProduct = (Bundle.main.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String)
        ?? "Felzy"
    static let appVersion = (Bundle.main.object(forInfoDictionaryKey:"FelzyBetaVersion") as? String)
        ?? (Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String) ?? "unknown"
    // Lexicographic comparison keeps source order on exact ties.
    static var preferQuality:Bool {
        let prefs=UserDefaults.standard.dictionary(forKey:"homePreferences")
        #if os(tvOS)
        return prefs?["versionChoice"] as? String != "Server Default"
        #else
        return prefs?["versionChoice"] as? String == "Highest Bitrate"
        #endif
    }
    static func versionLabel(_ row:Row,_ id:String) -> Row {
        let video=(row["MediaStreams"] as? [Row])?.first { $0["Type"] as? String=="Video" }
        let plex=(row["Part"] as? [Row])?.first?["Stream"] as? [Row]
        let profile=plex?.first { $0["streamType"] as? Int==1 }?["DOVIProfile"] as? Int ?? video?["DvProfile"] as? Int
        let h=row["height"] as? Int ?? video?["Height"] as? Int ?? 0
        let codec=row["videoCodec"] as? String ?? video?["Codec"] as? String ?? ""
        let score=quality(row)
        return ["id":id,"size":h>0 ? String(h)+"p":"","codec":codec.uppercased(),"range":profile.map { "DV P"+String($0) } ?? "",
                "pixels":score.0,"bitrate":video == nil ? score.1 : score.1/1000]
    }
    static func quality(_ source:Row) -> (Int,Int) {
        let video=(source["MediaStreams"] as? [Row])?.first { $0["Type"] as? String=="Video" }
        let h=source["height"] as? Int ?? video?["Height"] as? Int ?? 0
        let w=source["width"] as? Int ?? video?["Width"] as? Int ?? 0
        let bitrate=source["bitrate"] as? Int ?? source["Bitrate"] as? Int ?? video?["BitRate"] as? Int ?? 0
        guard (1...65536).contains(w),(1...65536).contains(h) else { return (0,bitrate) }
        return (w*h,bitrate)
    }

    static var originalsRoot:URL {
        #if os(iOS)
        let root=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
        #else
        let root=FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask)[0]
        #endif
        return root.appendingPathComponent("originals")
    }
    let service: Service
    let base, token, user, id, client: String
    static let http = URLSession(configuration:.ephemeral,delegate:NoRedirect(),delegateQueue:nil)
    static func entry(_ service:Service) -> Row {
        [kSecClass as String:kSecClassGenericPassword,kSecAttrAccount as String:"account",
         kSecAttrService as String:Bundle.main.bundleIdentifier! + "." + service.rawValue.lowercased()]
    }
    static func saved(_ service:Service, client:String) throws -> Library? {
        var query = entry(service)
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary,&result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess,let data = result as? Data,
              let fields = try? JSONDecoder().decode([String].self,from:data),fields.count == 4
        else { throw Problem.keychain }
        return Library(service:service,base:fields[0],token:fields[1],user:fields[2],id:fields[3],client:client)
    }
    func save() throws {
        precondition(service != .plex)
        var item = Self.entry(service)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let data = try JSONEncoder().encode([base,token,user,id])
        item[kSecValueData as String] = data
        var rc = SecItemAdd(item as CFDictionary,nil)
        if rc == errSecDuplicateItem {
            rc = SecItemUpdate(Self.entry(service) as CFDictionary,[kSecValueData as String:data] as CFDictionary)
        }
        guard rc == errSecSuccess else { throw Problem.keychain }
    }
    static func ipAddress(_ host:String) -> Bool {
        var v4 = in_addr(), v6 = in6_addr()
        return inet_pton(AF_INET,host,&v4)==1 || inet_pton(AF_INET6,host.trimmingCharacters(in:CharacterSet(charactersIn:"[]")),&v6)==1
    }
    static func connectEndpoint(_ address:String) -> Bool {
        guard let u=URLComponents(string:address),let host=u.host,!host.isEmpty,
              u.user==nil,u.password==nil,u.query==nil,u.fragment==nil,
              (1...65535).contains(u.port ?? 443) else { return false }
        if u.scheme=="https" { return true }
        let ip=host.trimmingCharacters(in:CharacterSet(charactersIn:"[]"))
        return u.scheme=="http" && ipAddress(ip) && localAddress(ip) && ip != "::1" && ip != "127.0.0.1"
    }
    static func localAddress(_ host:String) -> Bool {
        let h = host.lowercased().trimmingCharacters(in:CharacterSet(charactersIn:"[]"))
        if h == "localhost" || h.hasSuffix(".local") || h == "::1" || h == "127.0.0.1" { return true }
        guard ipAddress(h) else { return false }
        if h.contains(":") { return h.hasPrefix("fc") || h.hasPrefix("fd") }
        let octets = h.split(separator:".")
        return h.hasPrefix("10.") || h.hasPrefix("192.168.") || (h.hasPrefix("172.") && (16...31).contains(Int(octets[1]) ?? 0))
    }
    static func login(_ service:Service,_ address:String,_ name:String,_ password:String,client:String,quick:((String)->Void)? = nil) async throws -> Library {
        guard let url = URLComponents(string:address),let host=url.host,!host.isEmpty,
              url.scheme == "https" || (url.scheme == "http" && localAddress(host)),
              (1...65535).contains(url.port ?? 1),
              url.user == nil,url.password == nil,url.query == nil,url.fragment == nil,(!name.isEmpty || quick != nil) else { throw Problem.address }
        var root = address
        while root.hasSuffix("/") { root.removeLast() }
        let server = Library(service:service,base:root,token:"",user:"",id:"",client:client)
        let info:Row
        do { info = try await server.get("/System/Info/Public") }
        catch { throw Problem.address }
        guard let machine = info["Id"] as? String,!machine.isEmpty else { throw Problem.address }
        if let product = info["ProductName"] as? String,!product.isEmpty,
           !product.localizedCaseInsensitiveContains(service.rawValue) { throw Problem.address }
        let result:Row
        do {
            if let quick,service == .jellyfin {
                let start=try await server.get("/QuickConnect/Initiate",post:[:])
                guard let code=start["Code"] as? String,let secret=start["Secret"] as? String,
                      let encoded=secret.addingPercentEncoding(withAllowedCharacters:.alphanumerics) else { throw Problem.rejected }
                quick(code)
                var approved=false
                for _ in 0..<150 {
                    try await Task.sleep(nanoseconds:2_000_000_000)
                    let state=try await server.get("/QuickConnect/Connect?secret="+encoded)
                    if state["Authenticated"] as? Bool == true { approved=true;break }
                }
                guard approved else { throw Problem.expired }
                result=try await server.get("/Users/AuthenticateWithQuickConnect",post:["Secret":secret])
            } else {
                result=try await server.get("/Users/AuthenticateByName",post:["Username":name,"Pw":password])
            }
        }
        catch Problem.denied { throw Problem.rejected }
        guard let token = result["AccessToken"] as? String,!token.isEmpty,
              let u = result["User"] as? Row,let uid = u["Id"] as? String, Self.safe(uid) else { throw Problem.rejected }
        return Library(service:service,base:root,token:token,user:uid,id:machine,client:client)
    }
    struct ConnectChoice {
        let name:String, address:String, machine:String, user:String, key:String
    }
    static func connectServers(_ name:String,_ password:String) async throws -> [ConnectChoice] {
        let root="https://connect.emby.media/service"
        func cloud(_ path:String,token:String?=nil) async throws -> Any {
            guard let url=URL(string:root+path) else { throw Problem.address }
            var req=URLRequest(url:url,timeoutInterval:15)
            req.setValue("Felzy/"+appVersion,forHTTPHeaderField:"X-Application")
            if let token { req.setValue(token,forHTTPHeaderField:"X-Connect-UserToken") }
            else {
                req.httpMethod="POST"
                req.setValue("application/x-www-form-urlencoded; charset=UTF-8",forHTTPHeaderField:"Content-Type")
                var fields=URLComponents()
                fields.queryItems=[URLQueryItem(name:"nameOrEmail",value:name),URLQueryItem(name:"rawpw",value:password)]
                req.httpBody=fields.percentEncodedQuery?.replacingOccurrences(of:"+",with:"%2B").data(using:.utf8)
            }
            let (data,response)=try await http.data(for:req)
            guard (response as? HTTPURLResponse)?.statusCode==200 else { throw Problem.rejected }
            return try JSONSerialization.jsonObject(with:data)
        }
        guard let auth=try await cloud("/user/authenticate") as? Row,
              let token=(auth["AccessToken"] ?? auth["ConnectAccessToken"]) as? String,!token.isEmpty,
              let user=((auth["User"] as? Row)?["Id"] ?? auth["ConnectUserId"]) as? String,safe(user),
              let list=try await cloud("/servers?userId="+user,token:token) as? [Row] else { throw Problem.rejected }
        var choices=[ConnectChoice]()
        for row in list {
            guard let machine=row["SystemId"] as? String,safe(machine),let key=row["AccessKey"] as? String,!key.isEmpty else { continue }
            for field in ["Url","LocalAddress"] {
                guard var address=row[field] as? String,connectEndpoint(address) else { continue }
                while address.hasSuffix("/") { address.removeLast() }
                if choices.contains(where:{$0.address==address}) { continue }
                choices.append(ConnectChoice(name:row["Name"] as? String ?? "Emby",address:address,machine:machine,user:user,key:key))
            }
        }
        guard !choices.isEmpty else { throw Problem.empty }
        return choices
    }
    static func exchange(_ choice:ConnectChoice,client:String) async throws -> Library {
        guard connectEndpoint(choice.address) else { throw Problem.address }
        let server=Library(service:.emby,base:choice.address,token:"",user:"",id:choice.machine,client:client)
        let info=try await server.get("/System/Info/Public")
        guard info["Id"] as? String == choice.machine else { throw Problem.address }
        let grant=Library(service:.emby,base:choice.address,token:choice.key,user:"",id:choice.machine,client:client)
        let result=try await grant.get("/Connect/Exchange?format=json&ConnectUserId="+choice.user)
        guard let uid=result["LocalUserId"] as? String,safe(uid),let token=result["AccessToken"] as? String,!token.isEmpty else { throw Problem.rejected }
        return Library(service:.emby,base:choice.address,token:token,user:uid,id:choice.machine,client:client)
    }
    static func safe(_ value:String) -> Bool {
        !value.isEmpty && value.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }
    private static func id(_ value:Any?) -> String? {
        let key = value as? String ?? (value as? Int).map(String.init)
        return key.flatMap { safe($0) ? $0 : nil }
    }
    var headers:[String:String] {
        if service == .plex { return ["X-Plex-Product":Library.plexProduct,"X-Plex-Device-Name":Library.plexProduct,"X-Plex-Token":token,"X-Plex-Client-Identifier":client,"X-Plex-Version":Self.appVersion] }
        #if os(iOS)
        let device="iOS"
        #else
        let device="Apple TV"
        #endif
        var auth = "MediaBrowser Client=\"\(Self.escape(Self.plexProduct))\", Device=\"\(device)\", DeviceId=\"\(client)\", Version=\"\(Self.appVersion)\""
        if !token.isEmpty { auth += ", Token=\"\(token)\"" }
        var h = ["Authorization":auth,"X-Emby-Authorization":auth]
        if !token.isEmpty { h["X-Emby-Token"] = token }
        return h
    }
    func get(_ path:String,post:Row? = nil,timeout:Double? = nil,adminMethod:String? = nil) async throws -> Row {
        guard path.hasPrefix("/"),let url = URL(string:base+path) else { throw Problem.offline }
        // Large Jellyfin library reads can exceed 15 seconds even on the LAN.
        let libraryRead = service == .jellyfin && post == nil && path.hasPrefix("/Users/")
        var request = URLRequest(url:url,timeoutInterval:timeout ?? ((libraryRead || path.contains("/tune?") || path.contains("/PlaybackInfo?")) ? 45:15))
        request.allHTTPHeaderFields = headers
        request.setValue("application/json",forHTTPHeaderField:"Accept")
        if let adminMethod { request.httpMethod=adminMethod }
        if post?.isEmpty == true { request.httpMethod = "POST" } else if let post {
            request.httpMethod = "POST"
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject:post)
        }
        let (data,response) = try await Self.http.data(for:request)
        try Task.checkCancellation()
        let status = (response as? HTTPURLResponse)?.statusCode
        if status == 401 || status == 403 { throw Problem.denied }
        if let status,(200...299).contains(status),data.isEmpty || adminMethod != nil { return [:] }
        guard status == 200 else { throw Problem.offline }
        let decoded=try JSONSerialization.jsonObject(with:data)
        if path.contains("/Ancestors?") || path=="/ScheduledTasks",let list=decoded as? [Row] { return ["Items":list] }
        guard let result=decoded as? Row else { throw Problem.offline }
        return result["MediaContainer"] as? Row ?? result
    }
    static func escape(_ value:String) -> String {
        value.addingPercentEncoding(withAllowedCharacters:.alphanumerics) ?? ""
    }
    struct Shelf {
        var title:String
        var path:String
        var start = 0
        var items = [Row]()
        var selected = 0
        var more = false
        var home = false
        var explore = false
        var pendingHubs = [(String,String)]()
        mutating func appendHub(_ title:String,_ rows:[Row]) {
            guard !rows.isEmpty else { return }
            let start=extrasStart ?? items.count
            items.insert(contentsOf:rows,at:start)
            if extrasStart != nil { extrasStart=start+rows.count }
            homeRows.append((title,start..<(start+rows.count)))
        }
        var fromPicker = false
        var metadata: (index:Int, fields:Row)?
        var seasons = [Row]()
        var seriesTitle = ""
        var seasonIndex = 0
        var streamFields=false
        var sectionID:String?
        var nextOffset:Int?
        var fillFailed=false
        var query:String?
        var guide:[Row]?
        var watching = 0
        var extrasStart:Int?
        var extrasOwner:Int?
        var homeRows = [(title:String,indices:Range<Int>)]()
        let scope = UUID().uuidString
        func replacingWatching(_ rows:[Row]) -> Shelf {
            // Metadata and extras refer to the old item indices.
            let delta=rows.count-watching
            var next=Shelf(title:title,path:path)
            next.home=true
            next.watching=rows.count
            next.items=rows+Array(items.prefix(extrasStart ?? items.count).dropFirst(watching))
            next.homeRows=homeRows.map { row in
                (row.title,(row.indices.lowerBound+delta)..<(row.indices.upperBound+delta))
            }
            return next
        }
    }
    static let limit = 40
    func sections() async throws -> [Row] {
        if service == .plex {
            let body = try await get("/library/sections")
            return (body["Directory"] as? [Row] ?? []).filter {
                Int($0["key"] as? String ?? "") != nil && ["movie","show","artist"].contains($0["type"] as? String ?? "")
            }
        }
        let body = try await get("/Users/\(user)/Views")
        return (body["Items"] as? [Row] ?? []).compactMap { item -> Row? in
            guard let key = Self.id(item["Id"]) else { return nil }
            let kind=(item["CollectionType"] as? String)?.lowercased()
            return ["key":key,"title":item["Name"] as? String ?? "Library","type":kind=="music" ? "artist" : (kind=="livetv" ? "livetv":"video")]
        }
    }
    var recent:String {
        "/Users/\(user)/Items?Recursive=true&IncludeItemTypes=Movie,Episode&SortBy=DateCreated&SortOrder=Descending"
    }
    var homeIdentity:String {
        let fields=[service.rawValue,id,user,token].joined(separator:"\u{0}")
        return SHA256.hash(data:Data(fields.utf8)).map { String(format:"%02x",$0) }.joined()
    }

    func combinedRows(_ views:[Row],_ excluded:Set<String>) async throws -> ([Row],Int) {
        var progress=[Row](),recent=[Row]()
        if excluded.isEmpty || self.service == .plex {
            async let resume=try? self.resume()
            let path=self.service == .plex ? "/library/recentlyAdded?includeGuids=1" : self.recent
            let additions=try? await self.page("Recently Added",path)
            let watching=await resume
            guard additions != nil || watching != nil else { throw Problem.offline }
            func allowed(_ row:Row)->Bool {
                if excluded.isEmpty { return true }
                guard let raw=row["librarySectionID"] else { return false }
                return !excluded.contains(String(describing:raw))
            }
            progress=(watching?.items ?? []).filter(allowed)
            recent=(additions?.items ?? []).filter(allowed)
        } else {
            // Global MediaBrowser feeds do not reliably identify the top-level library.
            for section in views where section["type"] as? String == "video" {
                guard let id=section["key"] as? String,Library.safe(id),!excluded.contains(id) else { continue }
                let parent="&ParentId="+id
                let path="/Users/"+self.user+"/Items/Resume?MediaTypes=Video"+parent
                async let resume=try? self.page("Continue Watching",path)
                let additions=try? await self.page("Recently Added",self.recent+parent)
                recent += additions?.items ?? []
                progress += await resume?.items ?? []
                if self.service == .jellyfin {
                    let next=try? await self.page("Next Up","/Shows/NextUp?UserId="+self.user+parent)
                    progress += next?.items ?? []
                }
                try Task.checkCancellation()
            }
        }
        var offsets=[String:Int](),watching=[Row]()
        for row in progress {
            guard let id=row["ratingKey"] as? String,!id.isEmpty else {continue}
            let series=(row["grandparentRatingKey"] ?? row["seriesId"]) as? String ?? ""
            let key=series.isEmpty ? "item:"+id:"series:"+series
            if let i=offsets[key] {
                if (watching[i]["viewOffset"] as? Int ?? 0)==0 && (row["viewOffset"] as? Int ?? 0)>0 {watching[i]=row}
            } else {
                offsets[key]=watching.count
                watching.append(row)
            }
        }
        return (watching+recent,watching.count)
    }

    func firstShelf(_ views:[Row]) async throws -> Shelf {
        // Keep either successful shelf. If both fail, preserve the network error
        // so a slow catalog does not invalidate a verified server address.
        async let movies = page("Recently Added Movies",recent.replacingOccurrences(of:"Movie,Episode",with:"Movie")+"&EnableTotalRecordCount=false")
        async let episodes = page("Recently Added TV",recent.replacingOccurrences(of:"Movie,Episode",with:"Episode")+"&EnableTotalRecordCount=false")
        let film = try? await movies
        let tv: Shelf?
        do { tv = try await episodes }
        catch { if film == nil { throw error }; tv=nil }
        try Task.checkCancellation()
        guard var home = film ?? tv else { throw Problem.empty }
        home.items = (film?.items ?? []) + (tv?.items ?? [])
        if !home.items.isEmpty { return home }
        // Some servers expose videos only when queried under a library.
        for view in views {
            try Task.checkCancellation()
            guard let id = view["key"] as? String,Self.safe(id) else { continue }
            if let list = try? await page(view["title"] as? String ?? "Library",recent+"&ParentId="+id),
               !list.items.isEmpty { return list }
        }
        return home
    }
    func normalize(_ item:Row) -> Row? { normalize(item,version:nil) }
    private func normalize(_ item:Row,version:String?) -> Row? {
        if service == .plex {
            guard Int(item["ratingKey"] as? String ?? "") != nil,
                  ["movie","episode","show","season","clip","collection"].contains(item["type"] as? String ?? "") else { return nil }
            return item
        }
        guard let key = Self.id(item["Id"]) else { return nil }
        let data = item["UserData"] as? Row
        var seen=Set<String>()
        let sources = ((item["MediaSources"] as? [Row] ?? []) + (item["AlternateMediaSources"] as? [Row] ?? [])).filter {
            guard let id=$0["Id"] as? String,!id.isEmpty else { return true }
            return seen.insert(id).inserted
        }
        let valid=sources.filter { ($0["Id"] as? String)?.isEmpty==false }
        let selected:Row?
        if let version {
            guard let match=valid.first(where:{ $0["Id"] as? String==version }) else { return nil }
            selected=match
        } else {
            selected=Self.preferQuality ? valid.max { Self.quality($0)<Self.quality($1) } ?? sources.first : sources.first
        }
        let versions:[Row]=valid.count>1 ? valid.map { Self.versionLabel($0,$0["Id"] as? String ?? "") } : []
        let primary = selected?["MediaStreams"] as? [Row] ?? []
        let streams = primary.isEmpty ? (item["MediaStreams"] as? [Row] ?? []) : primary
        let video = streams.first { ($0["Type"] as? String) == "Video" }
        let audio = streams.first { ($0["Type"] as? String) == "Audio" }
        // Emby source IDs can include prefixes and punctuation. They belong
        // in a query parameter, never in the item's URL path.
        let source = selected?["Id"] as? String ?? key
        let range = (video?["VideoRangeType"] as? String ?? "").uppercased()
        let transfer = video?["ColorTransfer"] as? String ?? ""
        let profile = video?["DvProfile"] as? Int ?? video?["DoviProfile"] as? Int ?? video?["DOVIProfile"] as? Int ?? 0
        let tags=["VideoRangeType","VideoRange","VideoDoViTitle"].compactMap { video?[$0] as? String }.joined().lowercased()
        let dv=tags.contains("dovi") || tags.contains("dolby vision") || tags.contains("dolbyvision")
        let info:Row = ["streamType":1,"DOVIProfile":profile,"dv":dv,
                        "colorTrc":range.contains("HDR10") ? "smpte2084" : transfer]
        // Preserve source indexes when the selected HLS rendition omits its
        // alternate tracks. These indexes are local to this media source.
        let alternatives:[Row] = streams.compactMap { entry in
            guard entry["IsExternal"] as? Bool != true, entry["DeliveryMethod"] as? String != "External",
                  let index = entry["Index"] as? Int,index >= 0,
                  let type = entry["Type"] as? String,type == "Audio" || type == "Subtitle" else { return nil }
            let title = entry["DisplayTitle"] as? String ?? entry["Language"] as? String ?? "Track \(index+1)"
            let preferred = selected?["Default"+type+"StreamIndex"] as? Int
            let active = preferred.map { $0 == index } ?? (entry["IsDefault"] as? Bool == true)
            return ["streamType":type == "Audio" ? 2 : 3,"id":index,"selected":active,"displayTitle":title,"language":entry["Language"] as? String ?? ""]
        }
        let media:Row = ["bitrate":(video?["BitRate"] as? Int ?? 0)/1000,"size":selected?["Size"] ?? 0,"audioChannels":audio?["Channels"] as? Int ?? 0,
            "container":selected?["Container"] as? String ?? item["Container"] as? String ?? "",
            "videoCodec":video?["Codec"] as? String ?? "","audioCodec":audio?["Codec"] as? String ?? "",
            "width":video?["Width"] as? Int ?? 0,"height":video?["Height"] as? Int ?? 0,
            "Part":[["Stream":[info]+alternatives,"key":"/Videos/\(key)/stream?Static=true&MediaSourceId=\(Self.escape(source))"]]]
        let kind = ["Series":"show","Season":"season","Episode":"episode","BoxSet":"collection"][item["Type"] as? String ?? ""] ?? "movie"
        let people = item["People"] as? [Row] ?? []
        func credits(_ role:String) -> [Row] {
            people.compactMap { person -> Row? in
                guard person["Type"] as? String == role, let name = person["Name"] as? String else { return nil }
                return ["tag":name]
            }
        }
        var normalized:Row = ["title":item["Name"] as? String ?? "Video","ratingKey":key,"type":kind,
                "Role":credits("Actor"),"Director":credits("Director"),
                "grandparentTitle":item["SeriesName"] as? String as Any,
                "originallyAvailableAt":item["PremiereDate"] ?? "","year":item["ProductionYear"] ?? 0,"contentRating":item["OfficialRating"] ?? "",
                "seriesId":item["SeriesId"] ?? "", "seasonId":item["SeasonId"] ?? "", "genres":item["Genres"] ?? [],
                "ratingIds":item["ProviderIds"] ?? NSNull(),
                "rating":item["CommunityRating"] ?? NSNull(), "criticPercent":item["CriticRating"] ?? NSNull(), "unwatchedCount":data?["UnplayedItemCount"] ?? NSNull(), "viewCount":(data?["Played"] as? Bool == true ? 1 : 0),
                "parentIndex":item["ParentIndexNumber"] ?? 0,"index":item["IndexNumber"] ?? 0,
                "summary":item["Overview"] as? String ?? "","Media":[media],"versions":versions,"source":source,
                "duration":(item["RunTimeTicks"] as? Int ?? 0)/10000,
                "lastPlayedDate":data?["LastPlayedDate"] ?? "",
                "viewOffset":(data?["PlaybackPositionTicks"] as? Int ?? 0)/10000]
        normalized["studio"]=(item["Studios"] as? [Row])?.first?["Name"]
        normalized["Country"]=(item["ProductionLocations"] as? [String])?.map { ["tag":$0] }
        normalized["SortName"]=item["SortName"]
        normalized["playCount"]=data?["PlayCount"]
        if let score=data?["Rating"] as? Double,(0...10).contains(score) { normalized["userRating"]=score }
        normalized["addedAt"]=Self.timestamp(item["DateCreated"])
        normalized["lastViewedAt"]=Self.timestamp(data?["LastPlayedDate"])
        return normalized
    }
    private static func timestamp(_ value:Any?) -> Int? {
        guard let text=value as? String else { return nil }
        let iso=ISO8601DateFormatter()
        if text.contains(".") { iso.formatOptions.insert(.withFractionalSeconds) }
        return iso.date(from:text).map { Int($0.timeIntervalSince1970) }
    }
    private var ratingFields:String { ",ProviderIds" + (service == .emby ? ",CommunityRating,CriticRating,AlternateMediaSources" : "") }
    func page(_ title:String,_ path:String,_ start:Int = 0) async throws -> Shelf {
        let plex = service == .plex
        let paging = plex ? "X-Plex-Container-Start=\(start)&X-Plex-Container-Size=40" :
            "StartIndex=\(start)&Limit=40&Fields=Overview,Genres,MediaSources,MediaStreams,UserData,PremiereDate,Studios,ProductionLocations,SortName,DateCreated" + ratingFields
        let body = try await get(path + (path.contains("?") ? "&" : "?") + paging)
        let raw = body[plex ? "Metadata" : "Items"] as? [Row] ?? []
        let count = body[plex ? "totalSize" : "TotalRecordCount"] as? Int
        let items = raw.compactMap(normalize)
        let more = !raw.isEmpty && (count.map { start+raw.count < $0 } ?? (raw.count == Self.limit))
        return Shelf(title:title,path:path,start:start,items:items,more:more)
    }
    func section(_ id:String, title:String, query:String, streams:Bool=false, firstRows:Bool=false, start:Int=0) async throws -> Shelf {
        let parts = query.components(separatedBy:":")
        guard parts.count == 3, let filter = Int(parts[0]), (0...2).contains(filter),
              let sort = Int(parts[1]), (0...3).contains(sort),
              parts[2].range(of:"^[0A-Z]$",options:.regularExpression) != nil else { throw Problem.address }
        let letter = parts[2]
        let path:String
        if service == .plex {
            let order = ["titleSort:asc","titleSort:asc","titleSort:desc","year:desc"][sort]
            let watched = ["","&unwatched=1","&unwatched!=1"][filter]
            path = "/library/sections/\(id)/all?includeCollections=1&sort="+order+watched+(letter == "0" ? "" : "&title%3C="+letter)
        } else {
            let order = (sort == 3 ? "ProductionYear" : "SortName") + "&SortOrder=" + (sort > 1 ? "Descending" : "Ascending")
            let watched = ["","&IsPlayed=false","&IsPlayed=true"][filter]
            path = "/Users/\(user)/Items?ParentId=\(id)&Recursive=true&IncludeItemTypes=Movie,Series,Video&SortBy="+order+watched+(letter == "0" ? "" : "&NameStartsWith="+letter)
        }
        var list = Shelf(title:title,path:path)
        var offset = start
        let limit = firstRows ? 120 : 500
        while true {
            try Task.checkCancellation()
            let paging = service == .plex ? "&X-Plex-Container-Start=\(offset)&X-Plex-Container-Size=\(limit)" :
                "&StartIndex=\(offset)&Limit=\(limit)&Fields=SortName,Genres,UserData,Studios,ProductionLocations,DateCreated" + ratingFields
            let extra = streams ? (service == .plex ? "&includeStreams=1" : ",MediaStreams,MediaSources") : ""
            let body = try await get(path+paging+extra)
            let raw = body[service == .plex ? "Metadata":"Items"] as? [Row] ?? []
            list.items.append(contentsOf:raw.compactMap(normalize))
            offset += raw.count
            if raw.isEmpty || offset >= (body[service == .plex ? "totalSize":"TotalRecordCount"] as? Int ?? offset) { break }
            if firstRows && !list.items.isEmpty { list.nextOffset=offset; break }
        }
        list.streamFields=streams
        list.sectionID = id
        list.query = query
        return list
    }

    func recordingRows() async throws -> [RecordingEntry] {
        var entries=[RecordingEntry]()
        if service != .plex {
            let profile=try await get("/Users/"+user)
            guard permitsRecording(profile) else { throw Problem.denied }
            let iso=ISO8601DateFormatter(),fractional=ISO8601DateFormatter()
            fractional.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
            for type in ["air","series"] {
                let box=try await get(type=="air" ? "/LiveTv/Timers" : "/LiveTv/SeriesTimers")
                guard let rows=box["Items"] as? [Row] else { throw Problem.offline }
                for row in rows {
                    let status=row["Status"] as? String ?? "Scheduled"
                    guard let id=Self.id(row["Id"]),!["Completed","Cancelled","Canceled"].contains(status) else { continue }
                    let date=row["StartDate"] as? String ?? ""
                    let start=(fractional.date(from:date) ?? iso.date(from:date))?.timeIntervalSince1970 ?? 0
                    entries.append(RecordingEntry(id:id,type:type,name:row["Name"] as? String ?? "Recording "+id,
                                                  status:status,start:type=="air" ? Int(start):0))
                }
            }
            return entries
        }
        func detail(_ value:Any?) -> Row {
            (value as? Row) ?? (value as? [Row])?.first ?? [:]
        }
        let rules=try await get("/media/subscriptions")
        let scheduled=try await get("/media/subscriptions/scheduled")
        guard rules["MediaSubscription"] is [Row] || rules["size"] as? Int == 0,
              scheduled["MediaGrabOperation"] is [Row] || scheduled["size"] as? Int == 0 else { throw Problem.offline }
        for row in rules["MediaSubscription"] as? [Row] ?? [] {
            guard let key=Self.id(row["key"]),Int(key) != nil else { continue }
            let media=detail(row["Video"] ?? row["Directory"] ?? row["Playlist"])
            let name=(row["title"] ?? media["title"]) as? String ?? "Recording "+key
            entries.append(RecordingEntry(id:key,type:"rule",name:name,status:"",start:0))
        }
        for row in scheduled["MediaGrabOperation"] as? [Row] ?? [] {
            let status=row["status"] as? String ?? "scheduled"
            let key=(row["key"] as? String) ?? Self.id(row["id"]) ?? ""
            let id=key.replacingOccurrences(of:"^/?media/grabbers/operations/",with:"",options:.regularExpression)
            guard Self.safe(id),!["complete","completed","cancelled","canceled"].contains(status) else { continue }
            let media=detail(row["Metadata"] ?? row["Video"])
            let airings=media["Media"] as? [Row] ?? []
            let i=row["mediaIndex"] as? Int ?? 0
            let start=media["beginsAt"] as? Int ?? (airings.indices.contains(i) ? airings[i]["beginsAt"] as? Int : nil)
            entries.append(RecordingEntry(id:id,type:"air",name:media["title"] as? String ?? "Recording "+id,
                                          status:status,start:start ?? 0))
        }
        return entries
    }
    private func permitsRecording(_ profile:Row) -> Bool {
        guard profile["Id"] as? String == user,let policy=profile["Policy"] as? Row,
              let flag=policy["EnableLiveTvManagement"] as? NSNumber,CFGetTypeID(flag)==CFBooleanGetTypeID()
        else { return false }
        return flag.boolValue && policy["IsDisabled"] as? Bool != true && policy["EnableLiveTvAccess"] as? Bool != false
    }
    private func canManageRecordings() async -> Bool {
        guard let profile = try? await get("/Users/"+user) else { return false }
        return permitsRecording(profile)
    }

    // Match JellyfinLiveTvDvr. A series rule may skip an individual airing.
    static func recordingOptions(_ item:Row) -> (once:Bool, series:Bool) {
        let once = id(item["TimerId"]) == nil
        let series = item["IsSeries"] as? Bool == true && id(item["SeriesTimerId"]) == nil
        return (once, series)
    }

    func schedule(_ guid:String,series:Bool) async throws {
        if service != .plex {
            guard Self.safe(guid), await canManageRecordings() else { throw Problem.denied }
            let current = try await get("/LiveTv/Programs/"+guid+"?UserId="+user)
            let options = Self.recordingOptions(current)
            guard Self.id(current["Id"]) == guid, series ? options.series : options.once else { throw Problem.rejected }
            let defaults = try await get("/LiveTv/Timers/Defaults?programId="+guid)
            let iso = ISO8601DateFormatter()
            let endText = current["EndDate"] as? String ?? ""
            let whole = iso.date(from:endText)
            iso.formatOptions.insert(.withFractionalSeconds)
            guard Self.id(defaults["ProgramId"]) == guid,
                  let end = whole ?? iso.date(from:endText), end > Date() else { throw Problem.rejected }
            try Task.checkCancellation()
            _ = try await get(series ? "/LiveTv/SeriesTimers" : "/LiveTv/Timers",post:defaults)
            return
        }
        let box = try await get("/media/subscriptions/template?guid="+Self.escape(guid))
        let choices = (box["SubscriptionTemplate"] as? [Row] ?? []).flatMap { $0["MediaSubscription"] as? [Row] ?? [] }
        let selected = choices.first(where:{ $0["selected"] as? Bool == true }) ?? (choices.count == 1 ? choices.first:nil)
        guard let row = series ? choices.first(where:{ $0["type"] as? Int == 2 }) : selected,
              var query = row["parameters"] as? String,!query.isEmpty,row["targetLibrarySectionID"] != nil,
              let settings = row["Setting"] as? [Row],settings.contains(where:{ $0["id"] as? String == "oneShot" }) else { throw Problem.offline }
        for key in ["type","targetLibrarySectionID","targetSectionLocationID"] {
            if let value = row[key] { query += "&"+key+"="+Self.escape(String(describing:value)) }
        }
        for setting in settings {
            if let key = setting["id"] as? String,key != "oneShot",let value = setting["value"] ?? setting["default"] {
                query += "&prefs%5B"+Self.escape(key)+"%5D="+Self.escape(String(describing:value))
            }
        }
        let result = try await get("/media/subscriptions?"+query+"&prefs%5BoneShot%5D="+(series ? "false":"true"),post:[:])
        guard (result["MediaSubscription"] as? [Row])?.first?["key"] != nil else { throw Problem.offline }
    }
    func guideWindow(_ slot:Int) async throws -> [String] {
        guard (0...336).contains(slot),slot%24==0 else { throw Problem.rejected }
        let rows=try await nowPlayingGuide(slot,search:true)
        let fields=["title","episode","number","start","end","summary","seasonNumber","episodeNumber"]
        return ["guide"] + (try rows.filter { $0["start"] != nil }.map { row in
            String(decoding:try JSONSerialization.data(withJSONObject:row.filter { fields.contains($0.key) }),as:UTF8.self)
        })
    }
    func nowPlayingGuide(_ slot:Int,search:Bool=false) async throws -> [Row] {
        // Query the same half-hour boundary that the guide draws, not the cursor.
        let windowStart=(Int(Date().timeIntervalSince1970)/1800+slot)*1800
        if service != .plex {
            let iso=ISO8601DateFormatter()
            let fractional=ISO8601DateFormatter()
            fractional.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
            func stamp(_ t:Int)->String { Self.escape(iso.string(from:Date(timeIntervalSince1970:Double(t)))) }
            func seconds(_ value:Any?)->Int? {
                guard let date=value as? String else { return nil }
                return (fractional.date(from:date) ?? iso.date(from:date)).map { Int($0.timeIntervalSince1970) }
            }
            async let permission = search ? false : canManageRecordings()
            guard let channels=try await get("/LiveTv/Channels?UserId="+user)["Items"] as? [Row] else { throw Problem.offline }
            let query="&MinEndDate="+stamp(windowStart)+"&MaxStartDate="+stamp(windowStart+(search ? 43200:14400))+"&Fields=Overview"
            let programs:[Row]
            do {
                guard let items=try await get("/LiveTv/Programs?UserId="+user+query)["Items"] as? [Row] else { throw Problem.offline }
                programs=items
            } catch { if search { throw error }; programs=[] }
            let canRecord = await permission
            let grouped=Dictionary(grouping:programs) { $0["ChannelId"] as? String ?? "" }
            var rows=[Row]()
            for channel in channels {
                guard let id=Self.id(channel["Id"]) else { continue }
                let name=channel["Name"] as? String ?? "Live TV"
                let tag = (channel["ImageTags"] as? Row)?["Primary"] as? String
                let station = tag.map { "/Items/"+id+"/Images/Primary?maxWidth=180&maxHeight=154&tag="+Self.escape($0) }
                for item in grouped[id] ?? (search ? [] : [[:]]) {
                    let title=item["Name"] as? String ?? "No program information"
                    let end = seconds(item["EndDate"])
                    var row:Row = ["title":name+" · "+title,"number":channel["Number"] ?? "",
                                 "start":seconds(item["StartDate"]) ?? windowStart,"end":end ?? windowStart+7200,
                                 "summary":item["Overview"] ?? "","tune":id,"episodic":item["IsSeries"] as? Bool == true]
                    row["episode"]=item["EpisodeTitle"]
                    row["seasonNumber"]=item["ParentIndexNumber"]
                    row["episodeNumber"]=item["IndexNumber"]
                    row["stationPath"] = station
                    if canRecord, let program = Self.id(item["Id"]), end != nil {
                        let options = Self.recordingOptions(item)
                        if options.once || options.series { row["guid"] = program }
                        row["record"] = options.once
                        row["recordSeries"] = options.series
                    }
                    rows.append(row)
                }
            }
            return rows
        }
        let dvrs:[Row] = search ? [] : (try? await get("/livetv/dvrs")["Dvr"] as? [Row]) ?? []
        let dvr = dvrs.count == 1 ? dvrs.first?["key"] as? String:nil
        let providers = try await get("/media/providers")["MediaProvider"] as? [Row] ?? []
        var programs = [Row]()
        var stations=[String:String]()
        var seen = Set<String>()
        for provider in providers where (provider["protocols"] as? String)?.contains("livetv") == true {
            if !search,let id=provider["identifier"] as? String,!id.contains(".."),id.range(of:"^[a-zA-Z0-9_.:-]+$",options:.regularExpression) != nil {
                var paths=["/"+id+"/lineups/dvr/channels"]
                if id.hasPrefix("tv.plex.providers.epg") { paths.insert("/lineups/plex/channels",at:0) }
                for path in paths {
                    guard let data=try? await get(path) else {continue}
                    for c in (data["Channel"] ?? data["Metadata"]) as? [Row] ?? [] {
                        guard let image=(c["thumb"] ?? c["art"]) as? String else {continue}
                        for k in ["key","identifier","callSign"] {
                            if let value=c[k] { stations[String(describing:value)]=image }
                        }
                    }
                }
            }
            for feature in provider["Feature"] as? [Row] ?? [] {
                guard feature["type"] as? String == "grid",let path = feature["key"] as? String,
                      path.range(of:"^/[a-zA-Z0-9_./:-]+$",options:.regularExpression) != nil,!path.contains("..") else { continue }
                let guide:Row
                do { guide=try await get(path+"?endsAt%3E=\(windowStart)&beginsAt%3C=\(windowStart+(search ? 43200:14400))") }
                catch { if search { throw error }; continue }
                let hubs = guide["Hub"] as? [Row] ?? []
                for group in [guide]+hubs {
                    for row in group["Metadata"] as? [Row] ?? [] {
                        guard let title = row["title"] as? String else { continue }
                        let airings = row["Media"] as? [Row] ?? []
                        for airing in airings.isEmpty ? [Row()] : airings {
                            let channel = (airing["channelCallSign"] ?? row["channelCallSign"]) as? String
                            let series=row["grandparentTitle"] as? String
                            let display=series ?? title
                            let label = channel.map { $0+" · "+display } ?? display
                            if seen.insert(label+String(describing:airing["beginsAt"])).inserted {
                                var program:Row = ["title":label,"summary":String((row["summary"] as? String ?? "").prefix(480))]
                                let id=airing["channelIdentifier"].map { String(describing:$0) } ?? ""
                                program["stationPath"]=stations[id] ?? stations[channel ?? ""] ?? (airing["channelThumb"] as? String)
                                if series != nil { program["episode"]=title }
                                program["seasonNumber"]=row["parentIndex"]
                                program["episodeNumber"]=row["index"]
                                program["premiere"] = ["1","true"].contains(String(describing: airing["premiere"] ?? "").lowercased())
                                program["number"] = airing["channelNumber"]
                                program["start"] = airing["beginsAt"]
                                program["end"] = airing["endsAt"]
                                if let dvr,Int(dvr) != nil,let id = airing["channelIdentifier"] as? String,Int(id) != nil {
                                    program["tune"] = "/livetv/dvrs/"+dvr+"/channels/"+id+"/tune"
                                    program["guid"] = row["guid"]
                                    program["episodic"] = (row["type"] as? String) == "episode"
                                }
                                programs.append(program)
                            }

                        }
                    }
                }
            }
        }
        return programs.isEmpty ? [["title":"No current listings"]] : programs
    }

    func hubs(_ path:String, title:String) async throws -> Shelf {
        let body = try await get(path)
        let groups = body["Hub"] as? [Row] ?? [body]
        var seen = Set<String>()
        let items = groups.flatMap { $0["Metadata"] as? [Row] ?? [] }.compactMap(normalize)
            .filter { seen.insert($0["ratingKey"] as? String ?? "").inserted }
        return Shelf(title:title,path:"",items:items)
    }
    func nextUpPreference(_ value:Bool?=nil) async throws -> Bool {
        guard service == .jellyfin else { throw Problem.offline }
        let path="/DisplayPreferences/usersettings?userId="+Self.escape(user)+"&client=Felzy"
        var row=try await get(path)
        let key="enableRewatchingInNextUp"
        guard row["CustomPrefs"] == nil || row["CustomPrefs"] is NSNull || row["CustomPrefs"] is Row else { throw Problem.offline }
        var prefs=row["CustomPrefs"] as? Row ?? [:]
        if let value {
            prefs[key]=String(value)
            row["CustomPrefs"]=prefs
            _ = try await get(path,post:row)
            return value
        }
        return (prefs[key] as? Bool ?? false) || prefs[key] as? String == "true"
    }
    func resume() async throws -> Shelf {
        if service != .plex {
            let path = "/Users/\(user)/Items/Resume?MediaTypes=Video"
            if service == .emby { return try await page("Continue watching",path) }
            let rewatch=(try? await nextUpPreference()) ?? false
            async let next = try? page("Next Up","/Shows/NextUp?UserId=\(user)"+(rewatch ? "&EnableRewatching=true":""))
            var combined = try await page("Continue watching",path)
            if let episodes = await next { combined.items += episodes.items }
            return combined
        }
        if let list = try? await hubs("/hubs/continueWatching/items?X-Plex-Container-Size=100",title:"Continue watching"),
           !list.items.isEmpty { return list }
        return try await hubs("/hubs?identifier=home.continue,home.ondeck&count=100",title:"Continue watching")
    }
    // A Discover rating key belongs to Plex's catalog, never to the local server.
    static func discoverGuid(_ row:Row) -> String? {
        guard let type=row["type"] as? String, ["movie","show"].contains(type) else { return nil }
        let prefix="plex://"+type+"/"
        if let guid=row["guid"] as? String,guid.hasPrefix(prefix),safe(String(guid.dropFirst(prefix.count))) { return guid }
        guard let key=row["ratingKey"] as? String,key.count==24,key.allSatisfy({ $0.isHexDigit }) else { return nil }
        return prefix+key
    }

    func resolveDiscover(_ rows:[Row]) async -> [Row] {
        let ids=Set(rows.compactMap(Self.discoverGuid))
        var local=[String:Row]()
        await withTaskGroup(of:[Row].self) { group in
            for (type,code) in [("movie",1),("show",2)] {
                let keys=ids.filter { $0.hasPrefix("plex://"+type+"/") }.sorted()
                for start in stride(from:0,to:keys.count,by:40) {
                    let batch=keys.dropFirst(start).prefix(40).map(Self.escape).joined(separator:",")
                    group.addTask {
                        let path="/library/all?type="+String(code)+"&includeGuids=1&guid="+batch
                        return (try? await self.get(path,timeout:4)["Metadata"] as? [Row]) ?? []
                    }
                }
            }
            for await matches in group {
                for match in matches {
                    guard let guid=match["guid"] as? String,ids.contains(guid),local[guid]==nil,
                          Self.discoverGuid(match)==guid,let normalized=normalize(match) else { continue }
                    local[guid]=normalized
                }
            }
        }
        return rows.map { row in
            if let guid=Self.discoverGuid(row),let match=local[guid] { return match }
            var card=row.filter { ["type","title","art","thumb","summary","year","duration","contentRating","Genre"].contains($0.key) }
            card["discover"]=true
            return card
        }
    }

    func search(_ query:String) async throws -> Shelf {
        let text = Self.escape(query)
        if service != .plex { return try await page("Search · "+query,recent.replacingOccurrences(of:"Movie,Episode",with:"Movie,Episode,Series,Season")+"&SearchTerm="+text) }
        let path = "/library/search?query=\(text)&limit=60&searchTypes=movies,tv,otherVideos&X-Plex-Container-Size=60"
        let body = try await get(path)
        let results = body["SearchResult"] as? [Row] ?? []
        let items = results.compactMap { $0["Metadata"] as? Row }.compactMap(normalize)
        return Shelf(title:"Search · "+query,path:"",items:items)
    }
    func changeMedia(_ id:String,_ operation:String) async throws {
        guard Self.safe(id) else { throw Problem.empty }
        let path:String, method:String
        if service == .plex {
            let action:String
            switch operation {
            case "seen": action="scrobble"
            case "unseen": action="unscrobble"
            default:
                guard let rating=Int(operation),(1...10).contains(rating) else { throw Problem.empty }
                action="rate"
            }
            path="/:/"+action+"?key="+id+"&identifier=com.plexapp.plugins.library"+(action=="rate" ? "&rating="+operation : "")
            method="PUT"
        } else {
            let root="/Users/"+user+"/"
            switch operation {
            case "seen","unseen": path=root+"PlayedItems/"+id
            case "star","unstar": path=root+"FavoriteItems/"+id
            case "like","dislike": path=root+"Items/"+id+"/Rating?Likes="+(operation=="like" ? "true":"false")
            case "clear": path=root+"Items/"+id+"/Rating"
            default: throw Problem.empty
            }
            method=["seen","star","like","dislike"].contains(operation) ? "POST":"DELETE"
        }
        guard let url=URL(string:base+path) else { throw Problem.offline }
        var req=URLRequest(url:url)
        req.allHTTPHeaderFields=headers
        req.httpMethod=method
        let (_,response)=try await Self.http.data(for:req)
        guard let http=response as? HTTPURLResponse,(200...299).contains(http.statusCode) else { throw Problem.offline }
    }

    func collections(_ id:String, members:Bool=false, title:String="Collections") async throws -> Shelf {
        guard Self.safe(id) else { throw Problem.empty }
        let plex=service == .plex
        let path=plex ? (members ? "/library/collections/"+id+"/children" : "/library/sections/"+id+"/collections") :
            "/Items?UserId="+user+(members ? "&ParentId="+id : "&IncludeItemTypes=BoxSet&Recursive=true&SortBy=SortName")
        var shelf=Shelf(title:title,path:path)
        var offset=0
        var seen=Set<String>()
        while true {
            let paging=plex ? "?X-Plex-Container-Size=120&X-Plex-Container-Start=" : "&Limit=120&StartIndex="
            let data=try await get(path+paging+String(offset))
            let raw=data[plex ? "Metadata":"Items"] as? [Row] ?? []
            guard let first=raw.first,let key=Self.id(first[plex ? "ratingKey":"Id"]),seen.insert(key).inserted else { break }
            shelf.items += raw.compactMap(normalize)
            offset += raw.count
            if offset >= (data[plex ? "totalSize":"TotalRecordCount"] as? Int ?? offset) { break }
        }
        return shelf
    }
    func relatedShows(_ id:String) async -> [Row] {
        guard Self.safe(id) else { return [] }
        let path = service == .plex ? "/hubs/metadata/"+id+"/related?count=10" :
            "/Items/"+id+"/Similar?UserId="+user+"&Limit=10"
        guard let data = try? await get(path) else { return [] }
        let hubs = data["Hub"] as? [Row] ?? []
        let raw = service == .plex ? hubs.flatMap { $0["Metadata"] as? [Row] ?? [] } : data["Items"] as? [Row] ?? []
        var seen:Set<String> = [id]
        var extras=[Row]()
        if service == .plex, let data=try? await get("/library/metadata/"+id+"/extras") {
            extras=Array((data["Metadata"] as? [Row] ?? []).compactMap(normalize).prefix(12))
        }
        return extras + Array(raw.compactMap(normalize).filter {
            guard $0["type"] as? String == "show", let key=$0["ratingKey"] as? String else { return false }
            return seen.insert(key).inserted
        }.prefix(10))
    }

    func episodes(_ title:String,_ seasons:[Row],_ index:Int,_ related:[Row]) async throws -> Shelf {
        guard seasons.indices.contains(index),let id=seasons[index]["ratingKey"] as? String,Self.safe(id) else { throw Problem.empty }
        let name=seasons[index]["title"] as? String ?? "Episodes"
        let path=service == .plex ? "/library/metadata/"+id+"/children" :
            "/Users/"+user+"/Items?ParentId="+id+"&Recursive=false&IncludeItemTypes=Episode&SortBy=ParentIndexNumber,IndexNumber"
        var result=try await page(name,path)
        while result.more && !result.items.isEmpty {
            let part=try await page(name,path,result.items.count)
            if part.items.isEmpty || part.items.first?["ratingKey"] as? String == result.items.first?["ratingKey"] as? String { break }
            result.items += part.items
            result.more=part.more
        }
        result.more=false
        result.seriesTitle=title
        result.seasons=seasons
        result.seasonIndex=index
        if !related.isEmpty && !result.items.isEmpty {
            let count=result.items.count
            result.items += related
            let split=count+related.prefix { $0["type"] as? String != "show" }.count
            result.homeRows=[(name,0..<count)]
            if split>count { result.homeRows.append(("Trailers & Extras",count..<split)) }
            if split<result.items.count { result.homeRows.append(("Related Shows",split..<result.items.count)) }
        }
        return result
    }
    func recommended(_ id:String,_ candidates:[Row]) async throws -> Shelf {
        guard Self.safe(id) else { throw Problem.empty }
        if service == .plex { return try await hubs("/hubs/sections/"+id+"?count=16",title:"Recommended") }
        let filter=service == .emby ? "&Type=Movie,Series&ParentId="+id : ""
        let data=try? await get("/Users/"+user+"/Suggestions?Limit=100"+filter)
        try Task.checkCancellation()
        let suggestions=data?["Items"] as? [Row] ?? []
        var ranks=[String:Int]()
        for (i,row) in suggestions.enumerated() {
            if let key=Self.id(row["Id"]) { ranks[key]=i }
        }
        func rank(_ row:Row)->Int { ranks[row["ratingKey"] as? String ?? ""] ?? Int.max }
        let picks=candidates.filter { row in
            ["show","movie"].contains(row["type"] as? String ?? "") &&
                (rank(row)<Int.max || (row["viewCount"] as? Int ?? 0)==0)
        }.sorted { a,b in
            if rank(a) != rank(b) { return rank(a)<rank(b) }
            return (a["rating"] as? Double ?? 0) > (b["rating"] as? Double ?? 0)
        }
        return Shelf(title:"Recommended",path:"",items:Array(picks.prefix(40)))
    }
    func history(_ sections:[Row]) async throws -> Shelf {
        if service != .plex {
            return try await page("Watch history",recent.replacingOccurrences(of:"DateCreated",with:"DatePlayed")+"&Filters=IsPlayed")
        }
        var items = [Row]()
        for section in sections {
            guard let key = section["key"] as? String else { continue }
            let type = section["type"] as? String == "movie" ? 1 : 4
            let page = try await page("Recent","/library/sections/\(key)/all?type=\(type)&sort=lastViewedAt:desc")
            items += page.items.filter { ($0["lastViewedAt"] as? Int ?? 0) > 0 }
        }
        items.sort { ($0["lastViewedAt"] as? Int ?? 0) > ($1["lastViewedAt"] as? Int ?? 0) }
        return Shelf(title:"Watch history",path:"",items:Array(items.prefix(40)))
    }
    func info(_ key:String) async throws -> Row { try await info(key,version:nil) }
    func info(_ key:String,version:String?) async throws -> Row {
        guard Self.safe(key) else { throw Problem.offline }
        if service == .plex {
            let body = try await get("/library/metadata/"+key+"?includeMarkers=1&includeChapters=1&includeGuids=1")
            if var row = (body["Metadata"] as? [Row])?.first {
                row["chosenVersion"]=version
                return row
            }
         } else {
            let item = try await get("/Users/\(user)/Items/\(key)")
            if var row = normalize(item,version:version) {
                if service == .jellyfin,let body=try? await get("/MediaSegments/"+key) {
                    row["Marker"]=(body["Items"] as? [Row] ?? []).compactMap { segment -> Row? in
                        guard let kind=segment["Type"] as? String,["Intro","Outro","Credits"].contains(kind),
                              let start=segment["StartTicks"] as? Int,let end=segment["EndTicks"] as? Int,
                              start>=0,end>start else { return nil }
                        return ["type":kind=="Intro" ? "intro":"credits","startTimeOffset":start/10000,"endTimeOffset":end/10000]
                    }
                }
                row["Chapter"] = (item["Chapters"] as? [Row] ?? []).enumerated().map { i,c -> Row in
                    var chapter:Row=["startTimeOffset":(c["StartPositionTicks"] as? Int ?? 0)/10000]
                    chapter["title"]=c["Name"]
                    if let tag=c["ImageTag"] as? String {
                        chapter["thumb"]="/Items/\(key)/Images/Chapter/\(i)?maxWidth=400&tag="+Self.escape(tag)
                    }
                    return chapter
                }
                return row
            }
        }
        throw Problem.empty
    }
    static func orderedEpisodes(_ rows:[Row],_ order:String) -> [Row] {
        guard order == "Air date" || order == "Specials last" else { return rows }
        func key(_ row:Row) -> (String,Int,Int) {
            let season = row["parentIndex"] as? Int ?? 0
            let date = String((row["originallyAvailableAt"] as? String ?? "").prefix(10))
            return (order == "Air date" && date.count == 10 ? date : "9999-12-31",
                    season == 0 ? Int.max : season,row["index"] as? Int ?? 0)
        }
        return rows.sorted { key($0) < key($1) }
    }
    func episodes(_ season:String, series:Bool = false) async throws -> [Row] {
        guard Self.safe(season) else { return [] }
        let box=try await get("/Users/\(user)/Items?ParentId=\(season)&IncludeItemTypes=Episode&SortBy=IndexNumber"+(series ? "&Recursive=true" : ""))
        return (box["Items"] as? [Row] ?? []).compactMap(normalize)
    }
    func logo(_ item:Row) async throws -> Data {
        guard let key = item["ratingKey"] as? String, Self.safe(key) else { throw Problem.empty }
        if service != .plex {
            let owner = (item["seriesId"] as? String).flatMap { Self.safe($0) ? $0 : nil } ?? key
            return try await image("/Items/\(owner)/Images/Logo?maxWidth=820&format=png")
        }
        func path(_ row:Row) -> String? {
            let images = row["Image"] as? [Row] ?? []
            let image = images.first { $0["type"] as? String == "clearLogo" }
            guard let logo = (image?["url"] ?? row["clearLogo"]) as? String,
                  logo.hasPrefix("/library/metadata/"), !logo.contains("..") else { return nil }
            return logo
        }
        if let logo = path(item) { return try await image(logo) }
        let owner = item["grandparentRatingKey"] as? String ?? key
        guard let logo = path(try await info(owner)) else { throw Problem.empty }
        return try await image(logo)
    }
    func art(_ item:Row,wide:Bool = false,posterMode:String = "Series") async throws -> Data {
        let path:String
        if service == .plex {
            let preferred = (posterMode == "Season" || (posterMode == "Series" && item["type"] as? String == "season")) ? item["parentThumb"] : posterMode == "Thumbnail" ? item["thumb"] : nil
            let poster = preferred ?? item["grandparentThumb"] ?? item["thumb"]
            let image = wide && item["type"] as? String != "clip" ? (item["art"] ?? item["grandparentArt"] ?? item["thumb"]) : poster
            guard let thumb = image as? String,thumb.hasPrefix("/library/metadata/"),
                  !thumb.contains("..") else { throw Problem.empty }
            let size = wide ? "width=1280&height=720" : "width=270&height=405"
            path = "/photo/:/transcode?"+size+"&minSize=1&upscale=0&url="+Self.escape(thumb)
        } else {
            guard let key = item["ratingKey"] as? String,Self.safe(key) else { throw Problem.empty }
            let series = (item["seriesId"] as? String).flatMap { Self.safe($0) ? $0 : nil } ?? key
            let season = (item["seasonId"] as? String).flatMap { Self.safe($0) ? $0 : nil } ?? series
            let owner = posterMode == "Season" ? season : posterMode == "Thumbnail" ? key : series
            path = "/Items/\(owner)/Images/"+(wide ? "Backdrop?maxWidth=1280&maxHeight=720" : "Primary?maxWidth=270&maxHeight=405")
        }
        return try await image(path)
    }
    func image(_ path:String) async throws -> Data {
        guard let url = URL(string:base+path) else { throw Problem.offline }
        var req = URLRequest(url:url,timeoutInterval:6)
        req.allHTTPHeaderFields = headers
        return try await Self.readImage(req)
    }
    static func discoverImage(_ item:Row,wide:Bool,token:String?) async throws -> Data {
        guard let path=(wide ? item["art"] ?? item["thumb"] : item["thumb"] ?? item["art"]) as? String,
              let url=URL(string:path.hasPrefix("/") ? "https://discover.provider.plex.tv"+path : path),
              url.scheme=="https",url.user==nil,url.password==nil,url.port==nil,let host=url.host,
              host.hasSuffix(".plex.tv") || host=="image.tmdb.org" else { throw Problem.empty }
        var req=URLRequest(url:url,timeoutInterval:6)
        if host=="discover.provider.plex.tv" { req.setValue(token,forHTTPHeaderField:"X-Plex-Token") }
        return try await readImage(req)
    }
    private static func readImage(_ req:URLRequest) async throws -> Data {
        let (bytes,res) = try await Self.http.bytes(for:req)
        guard (res as? HTTPURLResponse)?.statusCode == 200,res.expectedContentLength <= 4194304 else { throw Problem.empty }
        var data = Data()
        for try await byte in bytes {
            if data.count >= 4194304 { throw Problem.empty }
            data.append(byte)
        }
        return data
    }
    func stream(_ row:Row,session:String,original:Bool,audio:Int?,subtitle:Int?=nil,copyAudio:Bool = true,limit:Int = 8,minSegments:Int = 1) throws -> String {
        guard let key = row["ratingKey"] as? String,let source = row["source"] as? String,
              Self.safe(key),!source.isEmpty else { throw Problem.empty }
        var master = base+"/Videos/\(key)/master.m3u8?MediaSourceId=\(Self.escape(source))&DeviceId=\(client)&PlaySessionId=\(session)"
        if let audio { master += "&AudioStreamIndex=\(audio)" }
        if let subtitle { master += "&SubtitleStreamIndex=\(subtitle)&SubtitleMethod=Encode" }
        if original {
            if service == .emby {
                // Request a single AC-3 rendition for surround output.
                return master+"&VideoCodec=hevc,h264&AudioCodec=ac3&VideoBitrate=80000000&AudioBitrate=640000&MaxWidth=3840&MaxHeight=2160&TranscodingMaxAudioChannels=6&SegmentContainer=mp4&MinSegments=1&AllowVideoStreamCopy=true&AllowAudioStreamCopy=false"
            }
            return master+"&VideoCodec=hevc,h264&AudioCodec=ac3,eac3,aac&VideoBitrate=120000000&AudioBitrate=768000&MaxWidth=3840&MaxHeight=2160&TranscodingMaxAudioChannels=6&SegmentContainer=mp4&MinSegments=1&AllowVideoStreamCopy=true&AllowAudioStreamCopy="+(copyAudio ? "true":"false")
        }
        let size = limit <= 4 ? "MaxWidth=1280&MaxHeight=720" : "MaxWidth=1920&MaxHeight=1080"
        return master+"&VideoCodec=h264&AudioCodec=aac&VideoBitrate=\(limit*1000000)&AudioBitrate=256000&\(size)&TranscodingMaxAudioChannels=2&SegmentContainer=ts&MinSegments=\(minSegments)&AllowVideoStreamCopy=false&AllowAudioStreamCopy=false"
    }
    func closeChannel(_ id:String) async {
        _=try? await get("/LiveStreams/Close?liveStreamId="+Self.escape(id),post:[:])
    }
    func openChannel(_ id:String) async throws -> (address:String,session:String,stream:String?) {
        guard service != .plex,Self.safe(id) else {throw Problem.empty}
        #if os(iOS)
        let segments = service == .emby ? 3 : 1
        #else
        let segments = 1
        #endif
        let hls:Row=["Type":"Video","Context":"Streaming","Protocol":"hls","Container":"ts",
                     "VideoCodec":"h264","AudioCodec":"aac","MaxAudioChannels":"2","MinSegments":segments]
        let profile:Row=["Name":"Felzy","MaxStreamingBitrate":8000000,"DirectPlayProfiles":[Row](),
                         "TranscodingProfiles":[hls]]
        let body:Row=["UserId":user,"DeviceProfile":profile,"AutoOpenLiveStream":true,
                      "EnableDirectPlay":false,"EnableDirectStream":false,"EnableTranscoding":true,
                      "AllowVideoStreamCopy":false,"AllowAudioStreamCopy":false,"MaxStreamingBitrate":8000000]
        let options="&AutoOpenLiveStream=true&EnableDirectPlay=false&EnableDirectStream=false&EnableTranscoding=true&MaxStreamingBitrate=8000000"
        let info=try await get("/Items/"+id+"/PlaybackInfo?UserId="+user+options,post:body)
        guard let source=(info["MediaSources"] as? [Row])?.first else { throw Problem.empty }
        let stream=source["LiveStreamId"] as? String
        let sid=info["PlaySessionId"] as? String ?? UUID().uuidString
        guard Self.safe(sid),let key=source["Id"] as? String,!key.isEmpty else {
            if let stream {await closeChannel(stream)}
            throw Problem.empty
        }
        var address=try self.stream(["ratingKey":id,"source":key],session:sid,original:false,audio:nil,minSegments:segments)
        if let stream {address+="&LiveStreamId="+Self.escape(stream)}
        #if os(iOS)
        if service == .emby,let master=URL(string:address) { await prepareLivePlaylist(master) }
        #endif
        return (address,sid,stream)
    }
    #if os(iOS)
    // AVPlayer can request the same new Emby playlist twice while the tuner
    // is starting. Let one request finish first. Keep AVPlayer as fallback.
    private func prepareLivePlaylist(_ master:URL) async {
        func playlist(_ url:URL) async throws -> String {
            var req=URLRequest(url:url,timeoutInterval:15)
            req.allHTTPHeaderFields=headers
            let (data,response)=try await Self.http.data(for:req)
            guard (response as? HTTPURLResponse)?.statusCode==200 else {throw Problem.offline}
            return String(decoding:data,as:UTF8.self)
        }
        guard let text=try? await playlist(master),text.contains("#EXT-X-STREAM-INF:"),
              let line=text.split(whereSeparator:{ $0.isNewline }).first(where:{ !$0.hasPrefix("#") }),
              let media=URL(string:String(line),relativeTo:master)?.absoluteURL,
              media.scheme==master.scheme,media.host==master.host,media.port==master.port,
              media.user==nil,media.password==nil,!Task.isCancelled else {return}
        _=try? await playlist(media)
    }
    #endif
    func endStream(_ sid:String) async {
        guard let url = URL(string:base+"/Videos/ActiveEncodings?DeviceId=\(client)&PlaySessionId=\(sid)") else { return }
        var req = URLRequest(url:url)
        req.allHTTPHeaderFields = headers
        req.httpMethod = "DELETE"
        _ = try? await Self.http.data(for:req)
    }
    // Plex uses the part preference for embedded tracks even when a stream
    // ID is also present in the HLS request. Only explicit user picks write it.
    func selectStream(part:Int, audio:Bool, id:Int) async throws {
        let name = audio ? "audioStreamID" : "subtitleStreamID"
        guard service == .plex,part > 0,id >= 0,
              let url = URL(string:base+"/library/parts/\(part)?\(name)=\(id)&allParts=1") else { throw Problem.empty }
        var request = URLRequest(url:url,timeoutInterval:8)
        request.httpMethod = "PUT"
        request.allHTTPHeaderFields = headers
        let (_,response) = try await Self.http.data(for:request)
        try Task.checkCancellation()
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem.offline }
    }
    static func playedAfter(_ row:Row,_ stamp:Double)->Bool {
        if let viewed=row["lastViewedAt"] as? Int { return viewed>Int(stamp) }
        guard let text=row["lastPlayedDate"] as? String,!text.isEmpty else { return false }
        let iso=ISO8601DateFormatter()
        let whole=iso.date(from:text)
        iso.formatOptions.insert(.withFractionalSeconds)
        guard let date=whole ?? iso.date(from:text) else {return false}
        return date.timeIntervalSince1970>stamp
    }
    @discardableResult func timeline(_ item:Row,_ position:Int,_ state:String) async ->Bool {
        guard service == .plex,let key = item["ratingKey"] as? String,Int(key) != nil,
              let duration = item["duration"] as? Int,duration > 0,
              let url = URL(string:base+"/:/timeline?ratingKey=\(key)&key=/library/metadata/\(key)&state=\(state)&time=\(min(position*1000,duration))&duration=\(duration)") else { return false }
        var req = URLRequest(url:url,timeoutInterval:5)
        req.allHTTPHeaderFields = headers
        guard let (_,response)=try? await Self.http.data(for:req),let http=response as? HTTPURLResponse else {return false}
        return (200...299).contains(http.statusCode)
    }
}

#if canImport(UIKit)
@MainActor final class TVPoster {
    private let view = UIImageView()
    private var task:Task<Void,Never>?
    private var identity = ""
    static var window:UIWindow? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }.first { $0.isKeyWindow } ?? UIApplication.shared.delegate?.window ?? nil
    }
    func clear() {
        task?.cancel()
        identity = ""
        view.image = nil
        view.removeFromSuperview()
    }
    func display(_ library:Library,_ item:Row,ready:@escaping ()->Void) {
        let key = library.id + ":" + (item["ratingKey"] as? String ?? "")
        if identity == key { return }
        clear()
        identity = key
        task = Task {
            try? await Task.sleep(nanoseconds:100_000_000)
            guard !Task.isCancelled,let data = try? await library.art(item),!Task.isCancelled,
                  let src = CGImageSourceCreateWithData(data as CFData,nil),
                  let picture = CGImageSourceCreateThumbnailAtIndex(src,0,[
                    kCGImageSourceCreateThumbnailFromImageAlways:true,
                    kCGImageSourceCreateThumbnailWithTransform:true,
                    kCGImageSourceThumbnailMaxPixelSize:810
                  ] as CFDictionary),let window = Self.window else { return }
            let scale = min(window.bounds.width/960,window.bounds.height/540)
            view.frame = CGRect(x:678*scale,y:56*scale,width:222*scale,height:322*scale)
            view.contentMode = .scaleAspectFit
            view.isUserInteractionEnabled = false
            view.image = UIImage(cgImage:picture)
            view.alpha = 0
            window.addSubview(view)
            UIView.animate(withDuration:UIAccessibility.isReduceMotionEnabled ? 0 : 0.16) { self.view.alpha = 1 }
            ready()
        }
    }
}
#endif
