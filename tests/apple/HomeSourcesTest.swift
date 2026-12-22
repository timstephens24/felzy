import Foundation

// Run with python3 tests/apple/test_home_sources.py on macOS.
@main struct HomeSourcesTest {
    static func main() async throws {
        let base=CommandLine.arguments[1]
        var identities=Set<String>()
        for service in Service.allCases {
            for user in ["parent","child"] {
                let label=service.rawValue+"-"+user
                let source=Library(service:service,base:base+"/"+label,token:"test-"+label,
                                   user:user,id:"same-server-id",client:"fixture")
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
