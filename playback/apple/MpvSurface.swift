import UIKit
import AVKit
import Libmpv

// libmpv consumes a seekable byte stream. Keep authentication and server trust
// in URLSession, and never forward credentials across a redirect.
private final class MediaReader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let request:URLRequest
    private lazy var http=URLSession(configuration:.ephemeral,delegate:self,delegateQueue:nil)
    private let gate=NSCondition()
    private var active:URLSessionDataTask?
    private var end:Int64 = -1
    private var cancelled=false
    private var data=Data()
    private var cursor:Int64=0, base:Int64=0, length:Int64 = -1
    #if os(iOS)
    private let streamChunks=true
    #else
    private let streamChunks=false
    #endif
    init(url:URL,headers:[String:String]) {
        var req=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:16)
        req.allHTTPHeaderFields=headers
        req.setValue("identity",forHTTPHeaderField:"Accept-Encoding")
        request=req
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping (URLRequest?)->Void) {
        completionHandler(nil)
    }
    func urlSession(_ session:URLSession,dataTask:URLSessionDataTask,didReceive response:URLResponse,completionHandler:@escaping (URLSession.ResponseDisposition)->Void) {
        gate.lock();defer { gate.unlock() }
        guard dataTask === active,!cancelled else { completionHandler(.cancel);return }
        if let r=response as? HTTPURLResponse,r.statusCode==200,base==0,
           request.url?.path.contains("/library/streams/")==true,
           r.expectedContentLength>0,r.expectedContentLength<=4194304 {
            length=r.expectedContentLength
            completionHandler(.allow)
            return
        }
        guard let r=response as? HTTPURLResponse,r.statusCode==206,
              let range=r.value(forHTTPHeaderField:"Content-Range"),range.hasPrefix("bytes \(base)-"),
              let size=Int64(range.split(separator:"/").last ?? ""),size>base else {
            NSLog("FelzyMPV range refused %d",(response as? HTTPURLResponse)?.statusCode ?? 0)
            completionHandler(.cancel);return
        }
        length=size
        completionHandler(.allow)
    }
    func urlSession(_ session:URLSession,dataTask:URLSessionDataTask,didReceive chunk:Data) {
        gate.lock();defer { gate.unlock() }
        guard dataTask === active,!cancelled else { return }
        guard data.count+chunk.count<=4194304 else { dataTask.cancel();return }
        data.append(chunk)
        if streamChunks { gate.signal() }
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,didCompleteWithError error:Error?) {
        gate.lock();defer { gate.unlock() }
        guard task === active else { return }
        active=nil
        if let error {
            NSLog("FelzyMPV read error %d",(error as NSError).code)
            data.removeAll()
        }
        gate.broadcast()
    }
    func cancel() {
        gate.lock();defer { gate.unlock() }
        if !cancelled {
            cancelled=true
            gate.broadcast()
            http.invalidateAndCancel()
        }
    }
    // Called with gate held. A seek may replace a range while its callbacks
    // are in flight. Only the current task may append bytes or wake the reader.
    private func fetch()->Bool {
        if cancelled { return false }
        if cursor>=base && cursor-base<Int64(data.count) { return true }
        if active == nil || cursor<base || cursor>end {
            active?.cancel()
            let sequential = !data.isEmpty && cursor == base+Int64(data.count)
            let count:Int64 = streamChunks && !sequential ? 262144:4194304
            base=cursor; data.removeAll(keepingCapacity:true)
            var r=request
            end=min(length>0 ? length-1:Int64.max,base+count-1)
            r.setValue("bytes=\(base)-\(end)",forHTTPHeaderField:"Range")
            active=http.dataTask(with:r)
            active?.resume()
        }
        // On mobile let mpv demux the first bytes while URLSession continues
        // filling this bounded range. Keep TV's whole-range behavior.
        while !cancelled && active != nil && (!streamChunks || cursor-base>=Int64(data.count)) {
            gate.wait()
        }
        return !cancelled && cursor>=base && cursor-base<Int64(data.count)
    }
    func register(_ h:OpaquePointer,scheme:String="felzymedia")->Bool {
        mpv_stream_cb_add_ro(h,scheme,Unmanaged.passUnretained(self).toOpaque()) { opaque,_,info in
            guard let opaque,let info else { return -1 }
            let reader=Unmanaged<MediaReader>.fromOpaque(opaque).takeUnretainedValue()
            info.pointee.cookie=opaque
            info.pointee.read_fn={ ctx,buf,n in
                guard let ctx,let buf else { return -1 }
                let r=Unmanaged<MediaReader>.fromOpaque(ctx).takeUnretainedValue()
                r.gate.lock();defer { r.gate.unlock() }
                if r.cursor==r.length { return 0 }
                guard r.fetch() else { return -1 }
                let offset=Int(r.cursor-r.base)
                let count=min(Int(clamping:n),r.data.count-offset)
                r.data.withUnsafeBytes { bytes in
                    if let ptr=bytes.baseAddress { memcpy(buf,ptr.advanced(by:offset),count) }
                }
                r.cursor+=Int64(count)
                return Int64(count)
            }
            info.pointee.seek_fn={ ctx,pos in
                guard let ctx,pos>=0 else { return -1 }
                let r=Unmanaged<MediaReader>.fromOpaque(ctx).takeUnretainedValue()
                r.gate.lock();defer { r.gate.unlock() }
                guard pos<=r.length else { return -1 }
                r.cursor=pos;return pos
            }
            info.pointee.size_fn={ ctx in
                let r=Unmanaged<MediaReader>.fromOpaque(ctx!).takeUnretainedValue()
                r.gate.lock();defer { r.gate.unlock() }
                return r.length
            }
            info.pointee.cancel_fn={ ctx in Unmanaged<MediaReader>.fromOpaque(ctx!).takeUnretainedValue().cancel() }
            info.pointee.close_fn={ _ in }
            reader.gate.lock();defer { reader.gate.unlock() }
            return reader.fetch() ? 0:-1
        } >= 0
    }
}

// libmpv's AVFoundation output can synchronously visit the main queue.
// All handle access, including teardown, stays on this serial worker.
private final class MpvSession: @unchecked Sendable {
    static let queue = DispatchQueue(label:"Felzy.tvOS.mpv",qos:.userInitiated)
    private var reader:MediaReader?
    private var subtitleReader:MediaReader?
    private var handle: OpaquePointer?
    private var timer: DispatchSourceTimer?
    private var observer:NSObjectProtocol?
    private var loaded = false
    private var previous = [String:String]()
    private var ids = [String:[String]]()
    private var reported = false
    private var nextStats:TimeInterval = 0
    private var lastCPU:(time:Double,cpu:Double)?
    private var lastTransfer=0.0
    private static let diagnosticKeys=[
            "width","height","container-fps","video-format",
            "hwdec-current","current-vo","video-bitrate","video-params/aspect",
            "video-params/gamma","video-params/primaries","video-params/colormatrix","video-params/pixelformat",
            "video-params/max-cll","video-params/max-fall","video-params/min-luma","video-params/max-luma",
            "current-tracks/video/dolby-vision-profile","current-tracks/video/dolby-vision-level","current-tracks/audio/codec","current-tracks/audio/lang",
            "current-tracks/audio/demux-channel-count","current-tracks/audio/demux-samplerate","audio-codec-name","audio-params/hr-channels",
            "audio-params/samplerate","audio-out-params/format","current-ao","frame-drop-count",
            "decoder-frame-drop-count","demuxer-cache-duration","demuxer-cache-state/fw-bytes","display-fps",
            "video-target-params/gamma"
    ]
    private func diagnostics(_ now:Double) -> [String:Any] {
        var values=[String:Any]()
        for key in Self.diagnosticKeys {
            let value=read(key)
            if !value.isEmpty && !value.contains("://") { values[key]=value }
        }
        if let rate=Double(read("cache-speed")),rate>0,rate.isFinite { lastTransfer=rate }
        values["rate"]=lastTransfer
        var system=[String]()
        var usage=rusage()
        if getrusage(RUSAGE_SELF,&usage)==0 {
            func seconds(_ t:timeval)->Double { Double(t.tv_sec)+Double(t.tv_usec)/1e6 }
            let cpu=seconds(usage.ru_utime)+seconds(usage.ru_stime)
            if let last=lastCPU,now>last.time {
                system.append(String(format:"App CPU · %.0f%%",100*(cpu-last.cpu)/(now-last.time)))
            }
            lastCPU=(now,cpu)
        }
        var info=mach_task_basic_info()
        var count=mach_msg_type_number_t(MemoryLayout.size(ofValue:info)/MemoryLayout<integer_t>.size)
        let status=withUnsafeMutablePointer(to:&info) {
            $0.withMemoryRebound(to:integer_t.self,capacity:Int(count)) {
                task_info(mach_task_self_,task_flavor_t(MACH_TASK_BASIC_INFO),$0,&count)
            }
        }
        if status==KERN_SUCCESS { system.append("App Memory · "+String(info.resident_size>>20)+" MiB") }
        system.append("System RAM · "+String(ProcessInfo.processInfo.physicalMemory>>20)+" MiB")
        values["system"]=system
        return values
    }
    private var settling = true
    private var audioDeadline:TimeInterval?
    private var ready = false
    let output: AVSampleBufferDisplayLayer
    let receive: @MainActor ([String:Any])->Void
    init(_ output:AVSampleBufferDisplayLayer, receive:@escaping @MainActor ([String:Any])->Void) {
        self.output = output
        self.receive = receive
    }
    private func emit(_ event:[String:Any]) {
        DispatchQueue.main.async { self.receive(event) }
    }
    private func read(_ key:String)->String {
        guard let value=mpv_get_property_string(handle,key) else { return "" }
        defer { mpv_free(value) }
        return String(cString:value)
    }
    private func command(_ args:[String]) -> Int32 {
        let strings=args.map { strdup($0) }
        defer { strings.forEach { free($0) } }
        var values:[UnsafePointer<CChar>?]=strings.map { UnsafePointer($0) } + [nil]
        return mpv_command(handle,&values)
    }
    func open(_ url:String,subtitle:String?=nil,headers:[String:String],prefs:[String:Any],initial:[String:String]) {
        Self.queue.async { [self] in
            guard let h=mpv_create() else { emit(["failed":true]); return }
            handle=h
            var wid=Int64(Int(bitPattern:Unmanaged.passUnretained(output).toOpaque()))
            mpv_set_option(h,"wid",MPV_FORMAT_INT64,&wid)
            var options=[
                "config":"no","terminal":"no","load-scripts":"no",
                "vo":"avfoundation","avfoundation-composite-osd":"no","avfoundation-presentation":"host",
                "hwdec":prefs["hardware"] as? Bool == false ? "no":"videotoolbox",
                "audio-channels":"auto","demuxer-max-bytes":"64MiB","demuxer-max-back-bytes":"16MiB",
                "tls-verify":"yes","osd-level":"0","keep-open":"yes","idle":"yes",

                "volume":initial["volume"] ?? "100","mute":initial["mute"] ?? "no",
                "speed":initial["speed"] ?? "1","pause":"yes",
                "audio-delay":initial["audio-delay"] ?? "0","sub-delay":initial["sub-delay"] ?? "0",
                "aid":"auto","sid":"no","sub-font-size":String(prefs["font"] as? Int ?? 38)
            ]
            let colors=["White":"#ffffff","Yellow":"#ffe467","Cyan":"#80eeff","Black":"#000000","Grey":"#777777","Medium Grey":"#808080"]
            func number(_ key:String,_ fallback:Int) -> Int { prefs[key] as? Int ?? fallback }
            func flag(_ key:String,_ fallback:Bool=false) -> String { (prefs[key] as? Bool ?? fallback) ? "yes":"no" }
            #if os(tvOS)
            if prefs["disableDolbyVision"] as? Bool == true {
                options["vf"]="format:dolbyvision=no"
            }
            #endif
            options["sub-font-size"]=String(Double(number("font",38))*720/Double(max(1,number("renderSize",720))))
            let textColor = prefs["text"] as? String ?? "White"
            options["sub-color"] = textColor.range(of: "^#[a-fA-F0-9]{6}$", options: .regularExpression) != nil
                ? textColor : (colors[textColor] ?? "#ffffff")
            options["sub-bold"]=flag("bold")
            options["sub-italic"]=flag("italic")
            options["sub-border-size"]=String(number("border",2))
            options["sub-border-color"]=colors[prefs["outline"] as? String ?? "Black"]
            let background=colors[prefs["background"] as? String ?? "Black"] ?? "#000000"
            let alpha=min(100,max(0,number("opacity",0)))
            options["sub-back-color"]=String(format:"#%02x",(alpha*255+50)/100)+String(background.dropFirst())
            options["sub-use-margins"]=flag("margins",true)
            options["sub-align-y"]=(prefs["position"] as? String ?? "Bottom").lowercased()
            options["sub-ass-override"]=(prefs["ass"] as? String ?? "No").lowercased()
            options["sub-pos"]=String(number("subtitlePos",100))
            options["sub-spacing"]=String(number("subtitleSpacing",0))
            options["sub-scale"]=String(Double(number("subtitleScale",100))/100)
            options["sub-shadow-offset"]=String(number("subtitleShadow",0))
            options["audio-normalize-downmix"]=flag("normalize")
            if let mode=prefs["deinterlaceMode"] as? String, mode != "Off" {
                options["deinterlace"]=mode=="Film" ? "ivtc" : "auto"
            }
            options["volume-max"]=String(min(300,max(100,number("maxVolume",100))))
            if flag("loudness")=="yes" {
                options["af"]="loudnorm=I=-14:TP=-3:LRA=4,format=srate=48000:format=floatp"
            }
            let channels=prefs["channels"] as? String ?? "Auto"
            let boost=min(12,max(0,number("centerBoost",0)))
            if channels=="Stereo" && boost>0 {
                options["audio-swresample-o"]="center_mix_level="+String(pow(10.0,Double(boost-3)/20.0))
            }
            if ["Stereo","5.1","7.1"].contains(channels) { options["audio-channels"]=channels.lowercased() }
            let allowed=#"^(?:(?:deband|deinterlace|temporal-dither|correct-downscaling|linear-downscaling|sigmoid-upscaling)=(?:yes|no)|(?:brightness|contrast|saturation|hue|gamma|sharpness)=-?(?:100|[0-9]{1,2})|demuxer-readahead-secs=[1-9][0-9]?|(?:scale|cscale|dscale)=(?:bilinear|bicubic|lanczos|spline36))$"#
            for line in (prefs["mpvConfig"] as? String ?? "").prefix(768).split(separator:"\n") {
                let text=String(line)
                guard text.range(of:allowed,options:.regularExpression) != nil else { continue }
                let pair=text.components(separatedBy:"=")
                options[pair[0]]=pair[1]
            }
            #if os(tvOS)
            if #available(tvOS 26.0,*) {
                options["ao"]="spatial,"
                // High-bitrate remuxes can exhaust 64 MiB while the spatial
                // output fills. This is a ceiling, not a startup threshold.
                options["demuxer-max-bytes"]="256MiB"
                options["audio-buffer"]="2"
                options["cache"]="yes"
                if flag("passthrough",true)=="yes" && channels=="Auto" && flag("normalize")=="no" && flag("loudness")=="no" {
                    options["audio-spdif"]="ac3,eac3,truehd,dts-hd"
                }
            }
            #endif
            #if os(iOS)
            if URL(string:url)?.isFileURL == false {
                options["cache"]="yes"
                options["cache-pause-wait"]="3"
            }
            #endif
            if let buffer=prefs["bufferSeconds"] as? Int,buffer>0 { options["cache-secs"]=String(buffer) }
            if let offset=initial["seek"],offset != "0" { options["start"]=offset }
            for (k,v) in options where mpv_set_option_string(h,k,v)<0 {
                NSLog("FelzyMPV unsupported %@",k)
            }
            guard mpv_initialize(h)>=0 else { mpv_destroy(h);handle=nil;emit(["failed":true]);return }
            previous=initial
            guard let address=URL(string:url) else { emit(["failed":true]);return }
            if address.isFileURL {
                let root=Library.originalsRoot
                guard address.resolvingSymlinksInPath().path.hasPrefix(root.resolvingSymlinksInPath().path+"/"),
                      address.pathExtension=="media",command(["loadfile",address.path,"replace"])>=0 else { emit(["failed":true]);return }
            } else {
                if let subtitle,let url=URL(string:subtitle),url.scheme==address.scheme,
                   url.host==address.host,url.port==address.port,url.path.contains("/library/streams/") {
                    let sub=MediaReader(url:url,headers:headers)
                    if sub.register(h,scheme:"felzycaption") { subtitleReader=sub }
                }
                let stream=MediaReader(url:address,headers:headers)
                reader=stream
                guard stream.register(h),command(["loadfile","felzymedia://original","replace"])>=0 else { emit(["failed":true]);return }
            }
            let t=DispatchSource.makeTimerSource(queue:Self.queue)
            timer=t
            t.schedule(deadline:.now(),repeating:.milliseconds(250))
            t.setEventHandler { [weak self] in self?.tick() }
            t.resume()
        }
    }
    private func select(_ key:String,_ index:String) {
        guard let i=Int(index) else { return }
        let tracks=ids[key] ?? []
        if tracks.indices.contains(i) { mpv_set_property_string(handle,key,tracks[i]) }
        else if key=="sid" { mpv_set_property_string(handle,key,"no") }
    }
    func update(_ next:[String:String]) {
        Self.queue.async { [self] in
            guard let handle else { return }
            if next["serial"] != previous["serial"],let target=next["seek"] {
                _=command(["seek",target,"absolute+exact"])
            }
            #if os(iOS)
            if next["listening"] != previous["listening"] {
                mpv_set_property_string(handle,"vid",next["listening"] == "yes" ? "no":"auto")
            }
            #endif
            for key in ["pause","speed","mute","volume","aid","sid","audio-delay","sub-delay"] {
                if key=="pause" && settling { continue }
                guard let value=next[key],previous[key] != value else { continue }
                if key=="aid" || key=="sid" { select(key,value) }
                else { mpv_set_property_string(handle,key,value) }
            }
            if next["diagnostics"] != previous["diagnostics"] { nextStats=0;lastCPU=nil }
            previous=next
        }
    }
    func displayReady() {
        Self.queue.async { [self] in
            guard handle != nil,settling,audioDeadline == nil else { return }
            // tvOS can accept rate 1 while the spatial timebase stays frozen at
            // its initial timestamp. Recheck after each start, including a seek or
            // track switch. Anchor only a stationary clock, without
            // pausing mpv or moving the media position.
            observer=NotificationCenter.default.addObserver(forName:AVSampleBufferRenderSynchronizer.rateDidChangeNotification,object:nil,queue:nil) { [weak self] note in
                guard let sync=note.object as? AVSampleBufferRenderSynchronizer, sync.rate==1,
                      sync.renderers.contains(where: { $0 is AVSampleBufferAudioRenderer }) else { return }
                let anchor=sync.currentTime()
                Self.queue.asyncAfter(deadline:.now()+0.12) { [weak self, weak sync] in
                    guard let self,self.observer != nil,let sync,self.handle != nil else { return }
                    guard anchor.isNumeric, self.read("pause")=="no",self.read("seeking") != "yes",
                          self.read("paused-for-cache") != "yes",
                          self.previous["pause"]=="no",self.read("current-ao")=="spatial",
                          sync.rate==1,sync.currentTime()==anchor else { return }
                    NSLog("FelzyMPV anchor spatial clock")
                    sync.setRate(1,time:anchor,atHostTime:CMClockGetTime(CMClockGetHostTimeClock()))
                }
            }

            // Bound the wait for the selected output after display matching.
            audioDeadline=ProcessInfo.processInfo.systemUptime + 1.5
        }
    }
    private func tracks() {
        var labels=["aid":[String](),"sid":[String]()]
        let count=Int(read("track-list/count")) ?? 0
        for i in 0..<count {
            let path="track-list/\(i)/"
            let type=read(path+"type")
            guard type=="audio" || type=="sub" else { continue }
            let key=type=="audio" ? "aid":"sid"
            ids[key,default:[]].append(read(path+"id"))
            let name=["lang","title","codec"].map { read(path+$0) }.filter { !$0.isEmpty }.joined(separator:" · ")
            labels[key]?.append(name.isEmpty ? "Track \(i+1)":name)
        }
        // Include audio in the initial demux cache during HDMI matching.
        if let v=previous["aid"],let i=Int(v),let choices=ids["aid"],choices.indices.contains(i),read("aid") != choices[i] {
            select("aid",v)
        }
        if let v=previous["sid"] { select("sid",v) }
        emit(["audio":labels["aid"]!,"subs":labels["sid"]!])
    }
    private func tick() {
        guard let handle else { return }
        while let event=mpv_wait_event(handle,0),event.pointee.event_id != MPV_EVENT_NONE {
            switch event.pointee.event_id {
            case MPV_EVENT_FILE_LOADED:
                loaded=true
                if subtitleReader != nil { _=command(["sub-add","felzycaption://selected","select","External subtitles"]) }
                tracks()
            case MPV_EVENT_END_FILE:
                let reason=event.pointee.data.assumingMemoryBound(to:mpv_event_end_file.self).pointee.reason
                if reason == MPV_END_FILE_REASON_ERROR { NSLog("FelzyMPV file error %d",event.pointee.data.assumingMemoryBound(to:mpv_event_end_file.self).pointee.error);emit(["failed":true]) }
                return
            default: break
            }
        }
        guard loaded else { return }
        if read("eof-reached")=="yes" { loaded=false;emit(["end":true]);return }
        guard let time=Double(read("time-pos")) else { return }
        let width=Int(read("width")) ?? 0
        guard width>0 || (ready && previous["listening"]=="yes") else { return }
        let ao=read("current-ao")
        if !reported {
            reported=true
            let dv=read("track-list/0/dolby-vision-profile")
            let format=read("audio-out-params/format")
            let codec=read("audio-codec-name")
            let hw=read("hwdec-current")
            NSLog("FelzyMPV width=%d ao=%@ codec=%@ format=%@ hw=%@ sourceDV=%@",width,ao,codec,format,hw,dv)
            emit(["ao":ao,"codec":codec,"hw":hw,"width":width,"dv":dv,"height":Int(read("height")) ?? 0,
                  "fps":Double(read("container-fps")) ?? 0,"gamma":read("video-params/gamma")])
        }
        if settling {
            guard let deadline=audioDeadline else { return }
            let hasAudio = !(ids["aid"] ?? []).isEmpty
            guard !hasAudio || (!ao.isEmpty && !read("audio-out-params/format").isEmpty)
                    || ProcessInfo.processInfo.systemUptime>=deadline else { return }
            settling=false
            mpv_set_property_string(handle,"pause",previous["pause"] ?? "no")
        }
        if !ready {
            ready=true
            NSLog("FelzyMPV audio ao=%@ codec=%@ format=%@",ao,read("audio-codec-name"),read("audio-out-params/format"))
            emit(["ready":true,"output":ao])
        }
        var event:[String:Any]=["time":time,"width":width,"buffering":read("paused-for-cache")=="yes"]
        let now=ProcessInfo.processInfo.systemUptime
        if now >= nextStats {
            nextStats=now+1
            var measurement:[String:Any]=["position":time,"paused":read("pause")=="yes",
                "buffering":event["buffering"] as? Bool ?? false]
            measurement["dropped"]=Int(read("frame-drop-count"))
            measurement["refresh"]=Double(read("display-fps"))
            event["measurement"]=measurement
            let fields=[
                ("Video","video-format"),("Frame Rate","container-fps"),("Decoder","hwdec-current"),
                ("Renderer","current-vo"),("Audio","audio-codec-name"),("Channels","audio-params/hr-channels"),
                ("Sample Rate","audio-params/samplerate"),("Output","audio-out-params/format"),
                ("Transfer","video-params/gamma"),("Primaries","video-params/primaries"),
                ("DV Profile","track-list/0/dolby-vision-profile"),("Dropped Frames","frame-drop-count")]
            var lines=fields.compactMap { label,key -> String? in
                let value=read(key)
                return value.isEmpty ? nil : label+" · "+value
            }
            if let buffered=Double(read("demuxer-cache-duration")) {
                lines.append(String(format:"Buffer · %.1f s",buffered))
            }
            event["stats"]=lines
            if previous["diagnostics"]=="yes" { event["diagnostics"]=diagnostics(now) }
        }
        emit(event)
    }
    func close() {
        Self.queue.async { [self] in
            timer?.cancel();timer=nil
            reader?.cancel()
            subtitleReader?.cancel()
            if let observer { NotificationCenter.default.removeObserver(observer);self.observer=nil }
            if let handle { mpv_terminate_destroy(handle);self.handle=nil }
            DispatchQueue.main.async { [output] in output.removeFromSuperlayer() }
        }
    }
}

@objc(FelzyMpv) final class FelzyMpv: UIView {
    #if os(iOS)
    private var pip:AVPictureInPictureController?
    static weak var current:FelzyMpv?
    func startPiP() {
        if pip?.isPictureInPicturePossible == true { pip?.startPictureInPicture() }
    }
    #endif
    private var session:MpvSession?
    private var token=""
    @objc var config:NSDictionary? { didSet { apply() } }
    @objc var onDiagnostics: (([String:Any])->Void)?
    @objc var onFinish: (([String:Any])->Void)?
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() } else { apply() }
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        session?.output.frame=bounds
        session?.output.contentsScale=window?.screen.scale ?? 1
    }
    private func stop() {
        #if os(iOS)
        pip?.stopPictureInPicture()
        pip=nil
        if Self.current === self { Self.current=nil }
        #endif
        session?.output.isHidden=true
        session?.close()
        session=nil
        token=""
    }
    private var autoPip=true
    private func apply() {
        guard window != nil,let c=config as? [String:String],let key=c["token"] else { return }
        if token != key {
            stop()
            let s=FelzyPlex.snapshot()
            guard s["mpv"] as? String == key,let url=s["url"] as? String,let headers=s["headers"] as? [String:String] else { return }
            token=key
            let audio=AVAudioSession.sharedInstance()
            try? audio.setCategory(.playback,mode:.moviePlayback,policy:.longFormAudio,options:[])
            try? audio.setActive(true)
            let display=AVSampleBufferDisplayLayer()
            layer.addSublayer(display)
            #if os(iOS)
            if AVPictureInPictureController.isPictureInPictureSupported() {
                Self.current=self
                let source=AVPictureInPictureController.ContentSource(sampleBufferDisplayLayer:display,playbackDelegate:self)
                pip=AVPictureInPictureController(contentSource:source)
                autoPip=(s["preferences"] as? [String:Any])?["autoPip"] as? Bool ?? true
            }
            #endif
            let engine=MpvSession(display) { [weak self] event in
                guard let self,self.token==key,FelzyPlex.snapshot()["mpv"] as? String == key else { return }
                if event["failed"] != nil { self.stop();FelzyPlex.command("failed-1") }
                else if event["ready"] != nil {
                    FelzyPlex.mpvAudio(event["output"] as? String ?? "")
                    FelzyPlex.command("ready")
                }
                else if event["end"] != nil { self.onFinish?([:]) }
                else if let audio=event["audio"] as? [String],let subs=event["subs"] as? [String] {
                    FelzyPlex.tracks(audio,captions:subs)
                } else if let time=event["time"] as? Double,let width=event["width"] as? Int {
                    if let measurement=event["measurement"] as? [String:Any] {
                        self.onDiagnostics?(["token":key,"measurement":measurement])
                    }
                    if var data=event["diagnostics"] as? [String:Any],let screen=self.window?.screen {
                        let size=screen.nativeBounds.size
                        data["display"]=String(Int(size.width))+" × "+String(Int(size.height))
                        data["refresh"]=data["display-fps"]
                        let route=AVAudioSession.sharedInstance().currentRoute.outputs.map { $0.portType.rawValue }
                        if !route.isEmpty { data["route"]=route.joined(separator:", ") }
                        self.onDiagnostics?(["token":key,"values":data])
                    }
                    if let stats=event["stats"] as? [String] { FelzyPlex.mpvStats(stats) }
                    FelzyPlex.mpvBuffering(event["buffering"] as? Bool ?? false)
                    FelzyPlex.progress(time,width:width)
                } else {
                    FelzyPlex.mpvOutput(event)
                    // Give tvOS time to report the HDMI switch before starting the audio clock.
                    Task { @MainActor [weak self] in
                        #if os(tvOS)
                        try? await Task.sleep(nanoseconds:500_000_000)
                        var switching=false
                        for _ in 0..<75 {
                            guard self?.token==key else { return }
                            if self?.window?.avDisplayManager.isDisplayModeSwitchInProgress != true { break }
                            if !switching { self?.onDiagnostics?(["token":key,"switching":true]) }
                            switching=true
                            try? await Task.sleep(nanoseconds:100_000_000)
                        }
                        let delay=(s["preferences"] as? [String:Any])?["switchDelay"] as? Int ?? 0
                        let extra=switching ? UInt64(min(10,max(0,delay))) : 0
                        try? await Task.sleep(nanoseconds:200_000_000 + extra*1_000_000_000)
                        if switching && self?.token==key { self?.onDiagnostics?(["token":key,"switching":false]) }
                        #endif
                        if self?.token==key { self?.session?.displayReady() }
                    }
                }
            }
            session=engine
            setNeedsLayout()
            engine.open(url,subtitle:s["subtitleFile"] as? String,headers:headers,prefs:s["preferences"] as? [String:Any] ?? [:],initial:c)
        } else { session?.update(c) }
        #if os(iOS)
        let listening=c["listening"]=="yes"
        session?.output.isHidden=listening
        pip?.canStartPictureInPictureAutomaticallyFromInline = !listening && autoPip
        #endif
        session?.output.videoGravity=c["fit"]=="Cover" ? .resizeAspectFill:.resizeAspect
    }
}

#if os(iOS)
extension FelzyMpv: AVPictureInPictureSampleBufferPlaybackDelegate {
    func pictureInPictureController(_ controller:AVPictureInPictureController,setPlaying playing:Bool) {
        FelzyPlex.command(playing ? "play":"pause")
    }
    func pictureInPictureControllerTimeRangeForPlayback(_ controller:AVPictureInPictureController) -> CMTimeRange {
        let seconds=(FelzyPlex.snapshot()["duration"] as? NSNumber)?.doubleValue ?? 0
        return CMTimeRange(start:.zero,duration:seconds>0 ? CMTime(seconds:seconds,preferredTimescale:600):.positiveInfinity)
    }
    func pictureInPictureControllerIsPlaybackPaused(_ controller:AVPictureInPictureController) -> Bool {
        FelzyPlex.snapshot()["paused"] as? Bool ?? true
    }
    func pictureInPictureController(_ controller:AVPictureInPictureController,didTransitionToRenderSize size:CMVideoDimensions) {}
    func pictureInPictureController(_ controller:AVPictureInPictureController,skipByInterval interval:CMTime,completion done:@escaping ()->Void) {
        defer { done() }
        guard interval.seconds.isFinite else { return }
        let position=(FelzyPlex.snapshot()["position"] as? NSNumber)?.doubleValue ?? 0
        FelzyPlex.command("jump:"+String(max(0,Int(position+interval.seconds))))
    }
}
#endif
