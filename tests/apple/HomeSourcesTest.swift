import Foundation

// Run with python3 tests/apple/test_home_sources.py on macOS.
@main struct HomeSourcesTest {
    @MainActor static func main() async throws {
        var home=Library.Shelf(title:"Home",path:"")
        home.home=true
        home.watching=1
        home.items=[["ratingKey":"finished"],["ratingKey":"recent"],["ratingKey":"extra"]]
        home.homeRows=[("Recently Added",1..<2)]
        home.extrasStart=2
        home.extrasOwner=0
        let updated=home.replacingWatching([["ratingKey":"next"],["ratingKey":"other"]])
        precondition(updated.items.compactMap{$0["ratingKey"] as? String} == ["next","other","recent"])
        precondition(updated.watching==2 && updated.homeRows[0].indices == 2..<3)
        precondition(updated.extrasOwner==nil && updated.extrasStart==nil)
        let empty=updated.replacingWatching([])
        precondition(empty.items.count==1 && empty.homeRows[0].indices == 0..<1)
        print("PASS refreshed Continue Watching and retained Recently Added")
        let base=CommandLine.arguments[1]
        var identities=Set<String>()
        for service in Service.allCases {
            for user in ["parent","child"] {
                let label=service.rawValue+"-"+user
                let source=Library(service:service,base:base+"/"+label,token:"test-"+label,
                                   user:user,id:"same-server-id",client:"fixture")
                if service == .plex {
                    let product = Bundle.main.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String ?? "Felzy"
                    precondition(source.headers["X-Plex-Product"] == product)
                    precondition(source.headers["X-Plex-Device-Name"] == product)
                    precondition(source.headers["X-Plex-Client-Identifier"] == "fixture")
                }
                let window=try await source.guideWindow(96)
                precondition(window.count==2 && window[1].contains("Channel · News") && !window[1].contains("private"))
                let dvr=RecordingMenu()
                func schedule(_ ticket:String?=nil) async throws -> [String] {
                    try await dvr.run(source,ticket,current:{true})
                }
                if user=="child" {
                    do { _=try await schedule();fatalError("Unexpected DVR access") }
                    catch Problem.denied {}
                } else {
                    let entries=try await schedule().dropFirst().map {
                        try JSONSerialization.jsonObject(with:Data($0.utf8)) as! Row
                    }
                    precondition(entries.count==2)
                    let ticket=entries.first { $0["type"] as? String=="air" }!["ticket"] as! String
                    let removed=try await schedule(ticket)
                    precondition(removed==["removed"])
                    do { _=try await schedule(ticket);fatalError("Replayed cancellation") }
                    catch Problem.expired {}
                    let remaining=try await schedule()
                    precondition(remaining.count==2)
                }
                let admin=ServerAdmin()
                let root="tasks:"+(service == .plex ? "Plex-"+source.id : service.rawValue)
                func run(_ key:String) async -> Row { await admin.run(source,key,current:{true}) }
                let menu=await run(root)
                if user=="child" {
                    precondition(menu["denied"] as? Bool == true)
                } else {
                    let tasks=menu["tasks"] as! [Row]
                    precondition(tasks.count==(service == .plex ? 2 : 1))
                    let command=root+(service == .plex ? ":analyze:" : ":start:")+(tasks[0]["ticket"] as! String)
                    let submitted=await run(command)
                    precondition(submitted["submitted"] as? Bool == true)
                    let replay=await run(command)
                    precondition(replay["failed"] as? Bool == true)
                }
                if service == .plex {
                    let tasks="tasks:Butler-"+source.id
                    let menu=await run(tasks)
                    if user=="child" {
                        precondition(menu["denied"] as? Bool == true)
                    } else {
                        var rows=menu["tasks"] as! [Row]
                        for action in ["start","stop"] {
                            precondition(rows.count==1)
                            let result=await run(tasks+":"+action+":"+(rows[0]["ticket"] as! String))
                            precondition(result["submitted"] as? Bool == true)
                            rows=result["tasks"] as! [Row]
                        }
                    }
                }
                precondition(identities.insert(source.homeIdentity).inserted)
                precondition(!source.homeIdentity.contains(user))
                let sections=try await source.sections()
                precondition(sections.count==2)
                let (all,count)=try await source.combinedRows(sections,[])
                precondition(count==2 && all.count==4,"\(label) got \(count) in progress, \(all.count) total")
                let (filtered,resume)=try await source.combinedRows(sections,["2"])
                precondition(resume==1 && filtered.count==2)
                for row in filtered {
                    precondition(row["title"] as? String==label)
                    precondition(row["ratingKey"] as? String=="123")
                }
            }
        }
        print("PASS Apple Plex, Emby and Jellyfin combined feeds, library filters, account isolation")
    }
}
