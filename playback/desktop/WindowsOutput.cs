using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Linq;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

// Probe the active multimedia endpoint without opening an exclusive stream.
static class AudioRoute {
    [ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
    [ComImport,InterfaceType(ComInterfaceType.InterfaceIsIUnknown),Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
    interface Devices {
        void Skip();
        void GetDefaultAudioEndpoint(int flow,int role,out Device device);
    }
    [ComImport,InterfaceType(ComInterfaceType.InterfaceIsIUnknown),Guid("D666063F-1587-4E43-81F1-B948E807363F")]
    interface Device {
        void Activate(ref Guid id,int context,IntPtr args,[MarshalAs(UnmanagedType.Interface)] out Client client);
    }
    [ComImport,InterfaceType(ComInterfaceType.InterfaceIsIUnknown),Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2")]
    interface Client {
        void Skip1(); void Skip2(); void Skip3(); void Skip4();
        [PreserveSig] int IsFormatSupported(int mode,ref Wave format,IntPtr closest);
    }
    [StructLayout(LayoutKind.Sequential,Pack=2)]
    struct Wave {
        public ushort tag,channels;
        public int rate,bytes;
        public ushort align,bits,extra,valid;
        public int mask;
        public Guid subtype;
        public int encodedRate,encodedChannels,encodedBytes;
    }
    static bool Accepts(Client client,string id,int hz,ushort channels) {
        var w=new Wave {tag=65534,channels=channels,rate=hz,bytes=hz*channels*2,align=(ushort)(channels*2),
            bits=16,extra=22,valid=16,mask=channels==8?0x63f:3,subtype=new Guid(id+"-0010-8000-00aa00389b71")};
        if(client.IsFormatSupported(1,ref w,IntPtr.Zero)==0) return true;
        w.extra=34;
        w.encodedRate=48000;
        w.encodedChannels=channels==8?8:6;
        return client.IsFormatSupported(1,ref w,IntPtr.Zero)==0;
    }
    public static bool Checked;
    public static List<string> Probe() {
        var codecs=new List<string>();
        try {
            Device endpoint; Client client;
            ((Devices)new Enumerator()).GetDefaultAudioEndpoint(0,1,out endpoint);
            Guid id=typeof(Client).GUID;
            endpoint.Activate(ref id,23,IntPtr.Zero,out client);
            if(Accepts(client,"00000092-0000",48000,2)) codecs.Add("ac3");
            if(Accepts(client,"0000000a-0cea",192000,2)) codecs.Add("eac3");
            if(Accepts(client,"0000000c-0cea",192000,8)) codecs.Add("truehd");
            if(Accepts(client,"00000008-0000",48000,2)) codecs.Add("dts");
            if(Accepts(client,"0000000b-0cea",192000,8)) codecs.Add("dts-hd");
            Checked=true;
        } catch(COMException) { codecs.Clear(); }
        catch(InvalidCastException) { codecs.Clear(); }
        return codecs;
    }
}

// Use the active path of the playback monitor. Ignore mirrored paths, unknown
// color modes and unsupported targets. Keep the original adapter and target ID.
sealed class DynamicRange {
    [DllImport("user32")] static extern int GetDisplayConfigBufferSizes(uint flags,out uint paths,out uint modes);
    [DllImport("user32")] static extern int QueryDisplayConfig(uint flags,ref uint paths,[Out] byte[] path,ref uint modes,[Out] byte[] mode,IntPtr topology);
    [DllImport("user32")] static extern int DisplayConfigGetDeviceInfo([In,Out] byte[] packet);
    [DllImport("user32")] static extern int DisplayConfigSetDeviceInfo([In] byte[] packet);
    byte[] target;
    bool original;
    public bool Changed { get; private set; }
    static byte[] Packet(int kind,int size,byte[] paths,int index) {
        var data=new byte[size];
        BitConverter.GetBytes(kind).CopyTo(data,0);
        BitConverter.GetBytes(size).CopyTo(data,4);
        Buffer.BlockCopy(paths,index,data,8,12);
        return data;
    }
    static bool? State(byte[] id,out int command) {
        command=16;
        var info=Packet(15,36,id,8);
        if(DisplayConfigGetDeviceInfo(info)==0) {
            int mode=BitConverter.ToInt32(info,32);
            if((info[20]&16)==0||mode==1)return null;
            return mode==2;
        }
        command=10;
        info=Packet(9,32,id,8);
        if(DisplayConfigGetDeviceInfo(info)!=0||(info[20]&5)!=1)return null;
        return (info[20]&2)!=0;
    }
    bool Set(int command,bool value) {
        var packet=Packet(command,24,target,8);
        packet[20]=(byte)(value?1:0);
        return DisplayConfigSetDeviceInfo(packet)==0;
    }
    public static byte[] Target(string name,out uint count) {
        double hz;
        return Target(name,out count,out hz);
    }
    public static byte[] Target(string name,out uint count,out double hz) {
        hz=0;
        uint modes;
        byte[] found=null;
        if(GetDisplayConfigBufferSizes(2,out count,out modes)!=0||count>256||modes>1024)return null;
        var paths=new byte[count*72];
        if(QueryDisplayConfig(2,ref count,paths,ref modes,new byte[modes*64],IntPtr.Zero)!=0)return null;
        for(int i=0;i<count;i++){
            var src=Packet(1,84,paths,i*72);
            if(DisplayConfigGetDeviceInfo(src)!=0)return null;
            if(!String.Equals(name,System.Text.Encoding.Unicode.GetString(src,20,64).TrimEnd((char)0),StringComparison.OrdinalIgnoreCase))continue;
            if(found!=null)return null;
            found=Packet(9,32,paths,i*72+20);
            // DISPLAYCONFIG_PATH_TARGET_INFO.refreshRate is a rational.
            uint denominator=BitConverter.ToUInt32(paths,i*72+52);
            if(denominator>0)hz=BitConverter.ToUInt32(paths,i*72+48)/(double)denominator;
        }
        return found;
    }
    public void Match(byte[] id,string gamma) {
        if(String.IsNullOrEmpty(gamma)||gamma=="unknown")return;
        target=id;
        int command;
        bool? current=State(target,out command);
        bool desired=gamma=="pq"||gamma=="hlg";
        if(!current.HasValue||current.Value==desired)return;
        original=current.Value;
        Changed=Set(command,desired);
    }
    public void Restore() {
        if(!Changed)return;
        int command;
        var state=State(target,out command);
        if(state.HasValue&&(state==original||Set(command,original)))Changed=false;
    }
}

// Match only modes advertised by the active monitor. Never save to the registry.
sealed class DisplayMode {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    internal struct Mode {
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string device;
        public ushort spec,driver,size,extra;
        public int fields,x,y,orientation,fixedOutput;
        public short color,duplex,yRes,tt,collate;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string form;
        public ushort pixels;
        public int depth,width,height,flags,hz;
        [MarshalAs(UnmanagedType.ByValArray,SizeConst=8)] public int[] tail;
    }
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern bool EnumDisplaySettings(string device,int index,ref Mode mode);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern int ChangeDisplaySettingsEx(string name,ref Mode mode,IntPtr window,int flags,IntPtr data);
    Mode original,applied;
    string name;
    bool changed;
    public static int RefreshRate(string device) {
        Mode mode=new Mode { size=(ushort)Marshal.SizeOf(typeof(Mode)) };
        return EnumDisplaySettings(device,-1,ref mode)&&mode.hz>1?mode.hz:0;
    }
    public bool Changed { get { return changed; } }
    public void Match(string device,int width,int height,double fps,bool resolution,bool rate) {
        if(!resolution&&!rate)return;
        name=device;
        original.size=(ushort)Marshal.SizeOf(typeof(Mode));
        if(!EnumDisplaySettings(name,-1,ref original))return;
        var modes=new List<Mode>();
        for(int i=0;i<2048;i++) {
            Mode m=new Mode { size=original.size };
            if(!EnumDisplaySettings(name,i,ref m)) break;
            modes.Add(m);
        }
        Mode best=Select(original,modes,width,height,fps,resolution,rate);
        if(best.fields==0)return;
        if(ChangeDisplaySettingsEx(name,ref best,IntPtr.Zero,2,IntPtr.Zero)==0 &&
           ChangeDisplaySettingsEx(name,ref best,IntPtr.Zero,4,IntPtr.Zero)==0) {
            applied=best;
            changed=true;
        }
    }
    internal static Mode Select(Mode original,IEnumerable<Mode> advertised,int width,int height,double fps,bool resolution,bool rate) {
        var modes=advertised.Where(m=>m.depth==original.depth && m.orientation==original.orientation && (m.flags&2)==0 && m.hz>=23).ToList();
        bool exact=resolution && width>=1280 && height>=720 && modes.Any(m=>m.width==width&&m.height==height);
        var usable=modes.Where(m=>m.width==(exact?width:original.width)&&m.height==(exact?height:original.height));
        // A size-only request must never choose an unrelated refresh rate.
        var best=usable.FirstOrDefault(m=>m.hz==original.hz);
        if(rate && fps>=23 && fps<=120) {
            var match=usable.Where(m=>Math.Abs(m.hz-fps)<1).OrderBy(m=>m.hz==(int)fps?0:1).FirstOrDefault();
            if(match.hz!=0) best=match;
        }
        if(best.hz==0 || (best.hz==original.hz&&best.width==original.width&&best.height==original.height))return new Mode();
        // Request only frequency for rate matching. Never submit position,
        // depth or orientation, even when the enumerated mode contains them.
        best.fields=0x400000;
        if(best.width!=original.width||best.height!=original.height)best.fields|=0x180000;
        return best;
    }
    internal static bool Owns(Mode current,Mode applied) {
        return current.orientation==applied.orientation&&current.width==applied.width&&
            current.height==applied.height&&current.hz==applied.hz;
    }
    public void Restore() {
        if(!changed) return;
        Mode current=new Mode { size=original.size };
        if(!EnumDisplaySettings(name,-1,ref current)||!Owns(current,applied))return;
        original.fields=applied.fields;
        if(ChangeDisplaySettingsEx(name,ref original,IntPtr.Zero,0,IntPtr.Zero)==0)changed=false;
    }
}

// Own display changes outside libmpv's process. The pipe reaches EOF even
// when the player is killed before its finally block can run.
sealed class DisplaySession {
    public class Request {
        public long window;
        public string device,gamma;
        public int width,height;
        public double fps;
        public bool size,rate;
    }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr window,out Rect rect);
    [DllImport("user32")] static extern bool IsIconic(IntPtr window);
    static bool Fullscreen(IntPtr window,string name) {
        Rect r;
        if(IsIconic(window)||!GetWindowRect(window,out r))return false;
        var screen=Screen.FromHandle(window);
        var b=screen.Bounds;
        return screen.DeviceName==name&&r.left==b.Left&&r.top==b.Top&&r.right==b.Right&&r.bottom==b.Bottom;
    }
    static readonly System.Web.Script.Serialization.JavaScriptSerializer json=new System.Web.Script.Serialization.JavaScriptSerializer();
    Process guard;
    string device;
    double refresh;
    public bool HdrEnabledByPlayer { get; private set; }
    public double Refresh(double fallback) {
        if(!Changed)return fallback;
        if(refresh==0) {
            uint count;
            double hz;
            if(DynamicRange.Target(device,out count,out hz)!=null&&hz>1)refresh=hz;
        }
        return refresh>0?refresh:fallback;
    }
    public bool Changed { get { return guard!=null&&!guard.HasExited; } }
    public bool StillFullscreen(IntPtr window) { return Changed&&Fullscreen(window,device); }

    public void Match(IntPtr window,int width,int height,double fps,bool size,bool rate,string gamma) {
        Restore();
        if(!size&&!rate&&gamma==null)return;
        device=Screen.FromHandle(window).DeviceName;
        if(!Fullscreen(window,device))return;
        var request=new Request { window=window.ToInt64(),device=device,width=width,height=height,
            fps=fps,size=size,rate=rate,gamma=gamma };
        try {
            guard=Process.Start(new ProcessStartInfo(Application.ExecutablePath,"--display-session") {
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true
            });
            guard.StandardInput.WriteLine(json.Serialize(request));
            guard.StandardInput.Flush();
            var reply=guard.StandardOutput.ReadLineAsync();
            if(!reply.Wait(5000))Restore();
            else if(reply.Result=="hdr")HdrEnabledByPlayer=true;
            else if(reply.Result!="changed")Restore();
        } catch(System.ComponentModel.Win32Exception) {Restore();}
          catch(IOException) {Restore();}
    }
    public void Restore() {
        refresh=0;
        HdrEnabledByPlayer=false;
        if(guard==null)return;
        using(var process=guard) {
            guard=null;
            try {process.StandardInput.Close();}catch(IOException){}
            process.WaitForExit(4000);
        }
    }

    public static void Run() {
        var req=json.Deserialize<Request>(Console.ReadLine());
        var owner=new IntPtr(req.window);
        if(!Fullscreen(owner,req.device))return;
        uint paths;
        var target=DynamicRange.Target(req.device,out paths);
        if(target==null)return;
        var mode=new DisplayMode();
        var hdr=new DynamicRange();
        try {
            // Enabling HDR can renegotiate the link and reset its refresh
            // rate. Select the rate from the modes of the final color space.
            hdr.Match(target,req.gamma);
            uint count;
            if(Fullscreen(owner,req.device)&&target.SequenceEqual(DynamicRange.Target(req.device,out count)??new byte[0]))
                mode.Match(req.device,req.width,req.height,req.fps,req.size&&paths==1&&count==1,req.rate);
            if(!mode.Changed&&!hdr.Changed)return;
            Console.WriteLine(hdr.Changed&&req.gamma=="pq"?"hdr":"changed");
            Console.ReadLine();
        } finally {
            // DISPLAY numbers can be reused after hotplug. Never restore
            // a different panel or overwrite a mode chosen during playback.
            for(int retry=0;retry<3&&(mode.Changed||hdr.Changed);retry++){
                if(retry>0)System.Threading.Thread.Sleep(200);
                uint count;
                if(!target.SequenceEqual(DynamicRange.Target(req.device,out count)??new byte[0]))continue;
                mode.Restore();
                hdr.Restore();
            }
        }
    }
}
