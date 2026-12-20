
#if os(tvOS) && canImport(FelzyKit)
extension FelzyPlex {
    static func openShelf(_ url:URL) {
        guard url.scheme=="felzy", url.host=="play",
              let id=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first(where:{$0.name=="content_id"})?.value,
              id.hasPrefix("felzy_"), id.count<180 else { return }
        guard lab.page != "player" else { return }
        lab.pendingShelf=id
        if lab.page=="dashboard" { lab.returnHome() }
    }

    private func resetShelf() {
        shelfTask?.cancel()
        shelfSignature=nil
        guard let file=TopShelfContent.payloadURL() else { return }
        try? FileManager.default.removeItem(at:file)
        if let root=TopShelfContent.artworkRoot() { try? FileManager.default.removeItem(at:root) }
        TVTopShelfContentProvider.topShelfContentDidChange()
    }

    private func publishShelf(_ count:Int) {
        guard let active=library else { return }
        let owner=TopShelfContent.sha256(layoutKey(active))
        var items=[HomeScreenItem]()
        var posters=[(String,Row)]()
        for (index,row) in shelf.items.prefix(min(count,12)).enumerated() {
            guard let key=row["ratingKey"] as? String,Library.safe(key),
                  let name=row["title"] as? String else { continue }
            let episode=row["type"] as? String=="episode"
            guard episode || row["type"] as? String=="movie" else { continue }
            let id="felzy_"+owner+"_"+key
            if pendingShelf==id {
                pendingShelf=nil
                Task { @MainActor in
                    guard self.page=="dashboard",self.shelf.home,!self.listing,
                          let current=self.library,self.layoutKey(current)==self.layoutKey(active),
                          self.shelf.items.indices.contains(index),
                          self.shelf.items[index]["ratingKey"] as? String==key else { return }
                    self.dashboardAction("resume:"+String(index))
                }
            }
            let series=episode ? row["grandparentTitle"] as? String : nil
            items.append(HomeScreenItem(contentId:id,kind:episode ? .episode : .movie,title:series ?? name,
                episodeTitle:episode ? name : nil,description:nil,posterSource:nil,
                durationMillis:(row["duration"] as? NSNumber)?.int64Value ?? 0,
                positionMillis:Int64(savedOffset(row))*1000,lastEngagedMillis:0,seriesTitle:series,
                seasonNumber:nil,episodeNumber:nil))
            posters.append((id,row))
        }
        pendingShelf=nil
        guard let file=TopShelfContent.payloadURL(),let folder=TopShelfContent.artworkFolder(owner:owner) else { return }
        let signature=owner+items.map { $0.contentId+":"+String($0.positionMillis) }.joined(separator:"|")
        guard signature != shelfSignature else { return }
        shelfTask?.cancel()
        shelfSignature=signature
        shelfTask=Task {
            let fm=FileManager.default
            var files=[String:String]()
            do {
                try fm.createDirectory(at:folder,withIntermediateDirectories:true)
                for (id,row) in posters {
                    try Task.checkCancellation()
                    let name=TopShelfContent.sha256(id)+".jpg"
                    let url=folder.appendingPathComponent(name)
                    if !fm.fileExists(atPath:url.path) {
                        guard let bytes=try? await active.art(row),let jpeg=UIImage(data:bytes)?.jpegData(compressionQuality:0.82) else { continue }
                        try Task.checkCancellation()
                        try jpeg.write(to:url,options:.atomic)
                    }
                    files[id]=name
                }
                try Task.checkCancellation()
                let model=HomeScreenShelf(ownerId:owner,generation:0,sectionTitle:"Continue Watching",items:items)
                let json=TopShelfPayload.shared.json(shelf:model,imageFiles:files)
                try Data(json.utf8).write(to:file,options:.atomic)
                TVTopShelfContentProvider.topShelfContentDidChange()
                for old in try fm.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil) where !files.values.contains(old.lastPathComponent) {
                    try? fm.removeItem(at:old)
                }
            } catch { if !Task.isCancelled { self.shelfSignature=nil } }
        }
    }
}
#endif
