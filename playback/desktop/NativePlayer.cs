using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class NativePlayer {
    const string dll="libmpv-2.dll";
    [DllImport(dll)] static extern IntPtr mpv_create();
    [DllImport(dll)] static extern int mpv_initialize(IntPtr ctx);
    [DllImport(dll)] static extern int mpv_set_option_string(IntPtr ctx,string key,string value);
    [DllImport(dll)] static extern int mpv_set_property_string(IntPtr ctx,string key,string value);
    [DllImport(dll)] static extern IntPtr mpv_get_property_string(IntPtr ctx,string key);
    [DllImport(dll)] static extern void mpv_free(IntPtr data);
    [DllImport(dll)] static extern IntPtr mpv_wait_event(IntPtr ctx,double timeout);
    [DllImport(dll)] static extern int mpv_command_string(IntPtr ctx,string command);
    [DllImport(dll)] static extern void mpv_terminate_destroy(IntPtr ctx);
    [DllImport("user32")] static extern IntPtr SetParent(IntPtr child,IntPtr parent);
    [DllImport("user32")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,int flags);
    [DllImport("user32")] static extern bool GetClientRect(IntPtr h,out RECT rect);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int x,y,right,bottom; }
    static IntPtr player,owner;
    static Form surface;
    static DisplaySession display=new DisplaySession();
    static bool matchRange;
    static JavaScriptSerializer json=new JavaScriptSerializer();
    static int switchDelay;
    static DateTime resumeDisplay;
    static DateTime matchDeadline;
    static bool startingPaused;
    static bool fromBeginning;
    static DateTime redrawAfter;
    static bool loaded,matched,matchRate,matchSize,exiting;
    static string codecs="";
    static int footer,activity;
    static Point pointer;
    static void Send(object value) { Console.WriteLine(json.Serialize(value)); }
    static string Read(string key) {
        IntPtr ptr=mpv_get_property_string(player,key);
        if(ptr==IntPtr.Zero) return "";
        try {
            int n=0;while(Marshal.ReadByte(ptr,n)!=0)n++;
            byte[] data=new byte[n];Marshal.Copy(ptr,data,0,n);
            return System.Text.Encoding.UTF8.GetString(data);
        } finally {mpv_free(ptr);}
    }
    static double Number(string key) {
        double n;return double.TryParse(Read(key),NumberStyles.Float,CultureInfo.InvariantCulture,out n)&&!double.IsNaN(n)&&!double.IsInfinity(n)?n:0;
    }
    static void Opt(string key,string value) {
        if(mpv_set_option_string(player,key,value)<0) Send(new{unsupported=key});
    }
    static int effect;
    static string effectError="";
    static readonly string[] shaders={"","nvscaler/NVScaler.glsl","artcnn/ArtCNN_C4F16.glsl",
        "artcnn/ArtCNN_C4F16_DN.glsl","anime4k/Anime4K_Upscale_CNN_x2_M.glsl","ambient.glsl",
        "Sharpen.glsl","Denoise.glsl","anime4k/Anime4K_Restore_CNN_M.glsl"};
    static string[] ShaderFiles(int index) {
        string root=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"shaders");
        if(index==29||index==30)return new[]{Path.Combine(root,"anime4k",index==29?"Anime4K_Restore_CNN_S.glsl":"Anime4K_Upscale_CNN_x2_S.glsl")};
        if(index<shaders.Length)return new[]{Path.Combine(root,shaders[index])};
        string dir=Path.Combine(root,"anime4k");
        string row=File.ReadLines(Path.Combine(dir,"presets.txt")).ElementAt(index-11);
        return row.Split(' ').Select(name=>Path.Combine(dir,"Anime4K_"+name+".glsl")).ToArray();
    }
    static void SetEffect(int index) {
        if(index<0||index>30||(index>=shaders.Length&&index<11))return;
        effectError="";
        if(effect==5){
            mpv_set_property_string(player,"keepaspect","yes");
            mpv_set_property_string(player,"sub-video-rect-aspect","no");
        }
        effect=0;
        mpv_set_property_string(player,"glsl-shaders","");
        if(index==0)return;
        string gamma=Read("video-params/gamma");
        if(index!=0&&(gamma=="pq"||gamma=="hlg"||Number("current-tracks/video/dolby-vision-profile")>0)){
            effectError="Shaders require SDR video";return;
        }
        string[] files;
        try { files=ShaderFiles(index); }
        catch(Exception){effectError="Shader preset unavailable";return;}
        double aspect=Number("video-params/aspect");
        if(!files.All(File.Exists)||
           (index==5&&(aspect<=0||mpv_set_property_string(player,"sub-video-rect-aspect",aspect.ToString(CultureInfo.InvariantCulture))<0))||
           mpv_set_property_string(player,"glsl-shaders",String.Join(";",files))<0||
           (index==5&&mpv_set_property_string(player,"keepaspect","no")<0)){
            mpv_set_property_string(player,"glsl-shaders","");
            if(index==5)mpv_set_property_string(player,"sub-video-rect-aspect","no");
            effectError="Effect unavailable on this output";
            return;
        }
        effect=index;
    }
    static void Layout() {
        RECT r;
        if(GetClientRect(owner,out r)&&r.right>0&&r.bottom>footer)
            SetWindowPos(surface.Handle,IntPtr.Zero,0,0,r.right,r.bottom-footer,0x50);
    }
    static void Finish(string status) {
        if(exiting) return;
        exiting=true;
        if(loaded&&display.Changed)mpv_set_property_string(player,"pause","yes");
        display.Restore();
        surface.Hide();
        Send(new{status=status});
        Application.ExitThread();
    }
    static void Input(string line) {
        if(exiting) return;
        if(line==null||line=="stop") { Finish("closed");return; }
        string[] parts=line.Split(' ');
        if(parts.Length!=2) return;
        int n;
        if(!int.TryParse(parts[1],out n)) return;
        switch(parts[0]) {
            case "diagnostics":
                sampling=n==1;sample=null;nextSample=0;lastSample=0;break;
            case "shader":
                bool wasActive=effect!=0;
                SetEffect(n);
                if(matchSize&&matched&&wasActive!=(effect!=0))matched=false;
                break;
            case "pause":
                startingPaused=false;
                resumeDisplay=DateTime.MinValue;
                redrawAfter=DateTime.MinValue;
                mpv_set_property_string(player,"pause",n==1?"yes":"no");break;
            case "seek":case "jump":
                fromBeginning=false;
                redrawAfter=DateTime.MinValue;
                mpv_command_string(player,"seek "+n+(parts[0]=="jump"?" absolute+exact":" relative+exact"));break;
            case "fit":mpv_set_property_string(player,"panscan",n==1?"1":"0");break;
            case "speed":case "audioDelay":case "subtitleDelay":case "zoom":
                double value=parts[0]=="zoom"?Math.Log(1+Math.Max(0,n)/100.0,2):n/1000.0;
                string key=parts[0]=="speed"?"speed":parts[0]=="zoom"?"video-zoom":parts[0]=="audioDelay"?"audio-delay":"sub-delay";
                mpv_set_property_string(player,key,value.ToString(CultureInfo.InvariantCulture));break;
            case "footer":footer=n;Layout();break;
            case "aid":case "sid":mpv_set_property_string(player,parts[0],n==0?(parts[0]=="aid"?"auto":"no"):n.ToString());break;
        }
    }
    static object[] Tracks(string type) {
        var list=new List<object>();
        int selected=(int)Number(type=="audio"?"aid":"sid");
        if(type=="sub")list.Add(new {id=0,name="Off",selected=selected==0});
        int count=(int)Math.Min(256,Number("track-list/count"));
        for(int i=0;i<count;i++){
            string prefix="track-list/"+i+"/";
            if(Read(prefix+"type")!=type)continue;
            int id=(int)Number(prefix+"id");
            string label=Read(prefix+"title");
            if(label.Contains("://")||label.Length>120)label="";
            string name=String.Join(" · ",new[]{Read(prefix+"lang"),label,Read(prefix+"codec")}.Where(t=>t.Length>0));
            list.Add(new {id=id,name=name.Length>0?name:type+" "+id,selected=selected==id});
        }
        return list.ToArray();
    }
    static bool sampling;
    static Dictionary<string,object> sample;
    static double lastSample,nextSample,previousCpu,lastTransfer;
    static readonly string[] properties={
            "width","height","container-fps","video-format",
            "hwdec-current","current-vo","video-bitrate","video-params/aspect",
            "video-params/gamma","video-params/primaries","video-params/colormatrix","video-params/pixelformat",
            "video-params/max-cll","video-params/max-fall","video-params/min-luma","video-params/max-luma",
            "current-tracks/video/dolby-vision-profile","current-tracks/video/dolby-vision-level","current-tracks/audio/codec","current-tracks/audio/lang",
            "current-tracks/audio/demux-channel-count","current-tracks/audio/demux-samplerate","audio-codec-name","audio-params/hr-channels",
            "audio-params/samplerate","audio-out-params/format","current-ao","frame-drop-count",
            "decoder-frame-drop-count","demuxer-cache-duration","demuxer-cache-state/fw-bytes","display-fps",
            "video-target-params/gamma"
    };
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus {
        public uint size,load;
        public ulong total,free,pageTotal,pageFree,virtualTotal,virtualFree,extended;
    }
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MemoryStatus memory);
    static Dictionary<string,object> Diagnostics() {
        if(!sampling)return null;
        double now=(double)System.Diagnostics.Stopwatch.GetTimestamp()/System.Diagnostics.Stopwatch.Frequency;
        if(now<nextSample)return sample;
        nextSample=now+1;
        try {
            var d=new Dictionary<string,object>();
            foreach(string key in properties) {
                string value=Read(key);
                if(value.Length>0&&!value.Contains("://"))d[key]=value;
            }
            var screen=Screen.FromHandle(owner);
            var bounds=screen.Bounds;
            d["display"]=bounds.Width+" × "+bounds.Height;
            double fps=Number("display-fps");
            d["refresh"]=display.Refresh(fps>0?fps:DisplayMode.RefreshRate(screen.DeviceName));
            double rate=Number("cache-speed");
            if(rate>0)lastTransfer=rate;
            d["rate"]=lastTransfer;
            var system=new List<string>();
            using(var process=System.Diagnostics.Process.GetCurrentProcess()) {
                double cpu=process.TotalProcessorTime.TotalSeconds;
                if(lastSample>0)system.Add("Player CPU · "+Math.Round(100*(cpu-previousCpu)/(now-lastSample))+"%");
                previousCpu=cpu;lastSample=now;
                system.Add("Player Memory · "+(process.WorkingSet64>>20)+" MiB");
            }
            var mem=new MemoryStatus{size=(uint)Marshal.SizeOf(typeof(MemoryStatus))};
            if(GlobalMemoryStatusEx(ref mem))system.Add("System RAM · "+(mem.free>>20)+"/"+(mem.total>>20)+" MiB");
            d["system"]=system;
            return sample=d;
        } catch(Exception) {return sample=null;}
    }
    // D3D11 can keep the SDR rendering of the paused first frame until the
    // next decoded frame. Redraw it once at the same timestamp while audio
    // is still paused. Never reposition a resumed file, live TV or HLS.
    static void RedrawHdrFrame() {
        if(!fromBeginning||!display.Changed||!display.HdrEnabledByPlayer||Read("pause")!="yes")return;
        string target=Read("video-target-params/gamma");
        if((target=="gamma2.2"||target=="bt.1886")&&Read("seekable")=="yes"&&
           Read("partially-seekable")!="yes"&&Number("duration")>0&&Number("time-pos")==0)
            mpv_command_string(player,"seek 0 relative+exact");
    }
    static object[] chapters;
    static void Tick() {
        if(exiting)return;
        if(!IsWindow(owner)) { Finish("closed");return; }
        for(int i=0;i<40;i++) {
            IntPtr ev=mpv_wait_event(player,0);
            int id=Marshal.ReadInt32(ev);
            if(id==0) break;
            if(id==8) loaded=true;
            if(id==1||id==7) {
                IntPtr data=Marshal.ReadIntPtr(ev,16);
                Finish(loaded&&data!=IntPtr.Zero&&Marshal.ReadInt32(data)==0?"ended":"failed");return;
            }
        }
        if(!loaded) return;
        int width=(int)Number("width"),height=(int)Number("height");
        double fps=Number("container-fps");
        if(matched&&display.Changed&&!display.StillFullscreen(owner)) {
            display.Restore();
            if(resumeDisplay!=DateTime.MinValue)resumeDisplay=DateTime.UtcNow;
        }
        if(!matched&&matchDeadline==DateTime.MinValue)matchDeadline=DateTime.UtcNow.AddSeconds(2);
        // An audio-only file or a stream without a reported frame rate must
        // never wait indefinitely for video metadata.
        bool timedOut=DateTime.UtcNow>=matchDeadline;
        if(!matched&&(timedOut||(width>0&&height>0&&(!matchRate||fps>0)))) {
            matched=true;
            if(width>0&&height>0)
                display.Match(owner,width,height,fps,matchSize&&effect==0,matchRate,matchRange?Read("video-params/gamma"):null);
            if(startingPaused) {
                startingPaused=false;
                resumeDisplay=DateTime.UtcNow.AddSeconds(display.Changed?switchDelay:0);
                if(fromBeginning&&display.HdrEnabledByPlayer&&switchDelay>0)
                    redrawAfter=DateTime.UtcNow.AddMilliseconds(400);
            } else if(display.Changed&&switchDelay>0&&Read("pause")=="no") {
                mpv_set_property_string(player,"pause","yes");
                resumeDisplay=DateTime.UtcNow.AddSeconds(switchDelay);
            }
        }
        if(resumeDisplay!=DateTime.MinValue) {
            var now=DateTime.UtcNow;
            if(now>=resumeDisplay) {
                redrawAfter=resumeDisplay=DateTime.MinValue;
                mpv_set_property_string(player,"pause","no");
            } else if(redrawAfter!=DateTime.MinValue&&now>=redrawAfter) {
                redrawAfter=DateTime.MinValue;
                RedrawHdrFrame();
            }
        }
        Point cursor=Cursor.Position;
        if(cursor!=pointer) {
            pointer=cursor;
            if(surface.RectangleToScreen(surface.ClientRectangle).Contains(cursor)) activity++;
        }
        string audio=Read("audio-out-params/format");
        if(chapters==null)chapters=Enumerable.Range(0,(int)Math.Min(500,Number("chapter-list/count")))
            .Select(i=>(object)new{title=Read("chapter-list/"+i+"/title"),time=Number("chapter-list/"+i+"/time")}).ToArray();
        Send(new{status="playing",diagnostics=Diagnostics(),audio=Tracks("audio"),subs=Tracks("sub"),chapters=chapters,activity=activity,position=Number("time-pos"),duration=Number("duration"),
            animeSingle=true,animeTier=3,animeWidth=width,animeHeight=height,
            shaderScale=width>0&&height>0?Math.Min((double)surface.ClientSize.Width/width,(double)surface.ClientSize.Height/height):0,
            effect=effect,effectError=effectError,container=Read("file-format"),bitrate=Number("video-bitrate"),
            displayChanged=display.Changed,refresh=display.Refresh(Number("display-fps")),dropped=Number("frame-drop-count"),channels=Read("audio-params/hr-channels"),hz=Number("audio-params/samplerate"),
            paused=Read("pause")=="yes",buffering=Read("paused-for-cache")=="yes",
            width=width,height=height,fps=fps,hw=Read("hwdec-current"),video=Read("video-format"),
            sound=Read("audio-codec-name"),output=audio,detected=codecs,checkedRoute=AudioRoute.Checked,gamma=Read("video-params/gamma"),profile=Number("current-tracks/video/dolby-vision-profile"),
            dv=Read("current-tracks/video/dolby-vision-profile"),vo=Read("current-vo"),
            target=Read("video-target-params/gamma"),ao=Read("current-ao")});
    }
    public class Start {
        public long handle;
        public int bottom,delay;
        public bool rate,size,click,range;
        public string url;
        public string[] formats;
        public Dictionary<string,string> options;
    }
    [STAThread] static void Main(string[] args) {
        Console.OutputEncoding=new System.Text.UTF8Encoding(false);
        if(args.Length==1 && args[0]=="--probe-audio") {
            var detected=AudioRoute.Probe(); Send(new{formats=detected,checkedRoute=AudioRoute.Checked});
            return;
        }
        Thread.CurrentThread.CurrentCulture=CultureInfo.InvariantCulture;
        if(args.Length==1&&args[0]=="--display-session") {
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            try {DisplaySession.Run();}catch(Exception){Environment.ExitCode=1;}
            return;
        }
        try {
            var start=json.Deserialize<Start>(Console.ReadLine());
            owner=new IntPtr(start.handle);
            if(!IsWindow(owner)) return;
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            switchDelay=Math.Max(0,Math.Min(start.delay,10)); matchRange=start.range; matchSize=start.size; matchRate=start.rate; footer=start.bottom;
            surface=new Form {TopLevel=false,FormBorderStyle=FormBorderStyle.None,BackColor=Color.Black,ShowInTaskbar=false};
            SetParent(surface.Handle,owner);
            surface.Show(); Layout();
            player=mpv_create();
            if(player==IntPtr.Zero) throw new Exception();
            Opt("wid",surface.Handle.ToInt64().ToString());
            foreach(var entry in start.options) Opt(entry.Key,entry.Value);
            // A mode change can block the render thread. Preroll the first
            // frame without advancing the audio clock through that interval.
            startingPaused=matchSize||matchRate||matchRange;
            fromBeginning=!start.options.ContainsKey("start")&&!start.options.ContainsKey("demuxer-lavf-format");
            if(startingPaused)Opt("pause","yes");
            if(start.formats.Length>0) {
                var supported=AudioRoute.Probe();
                codecs=string.Join(",",supported);
                var selected=supported.Intersect(start.formats).ToList();
                if(selected.Contains("dts-hd")) selected.Remove("dts");
                if(selected.Count>0) Opt("audio-spdif",string.Join(",",selected));
            }
            if(mpv_initialize(player)<0) throw new Exception();
            if(start.click) mpv_command_string(player,"keybind MBTN_LEFT \"cycle pause\"");
            if(mpv_command_string(player,"loadfile "+start.url)<0) throw new Exception();
            var reader=new Thread(delegate() {
                try {
                    for(;;) {
                        string line=Console.ReadLine();
                        surface.BeginInvoke((Action)(()=>Input(line)));
                        if(line==null||line=="stop") return;
                    }
                } catch(InvalidOperationException) {}
            });
            reader.IsBackground=true;reader.Start();
            var timer=new System.Windows.Forms.Timer {Interval=250};
            timer.Tick+=(sender,e)=>Tick();timer.Start();
            Application.Run();
        } catch(Exception e) {Send(new{status="failed",reason=e.GetType().Name});}
        finally {
            display.Restore();
            if(player!=IntPtr.Zero) mpv_terminate_destroy(player);
            if(surface!=null) surface.Dispose();
        }
    }
}
