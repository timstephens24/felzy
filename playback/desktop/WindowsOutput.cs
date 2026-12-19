using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Linq;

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

// Match only modes advertised by the active monitor. Never save to the registry.
sealed class DisplayMode {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Mode {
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
    Mode original;
    string name;
    bool changed;
    public static int RefreshRate(string device) {
        Mode mode=new Mode { size=(ushort)Marshal.SizeOf(typeof(Mode)) };
        return EnumDisplaySettings(device,-1,ref mode)&&mode.hz>1?mode.hz:0;
    }
    public bool Changed { get { return changed; } }
    public void Match(IntPtr parent,int width,int height,double fps,bool resolution,bool rate) {
        // Re-evaluate against the original monitor mode when a shader toggles.
        if(!changed) {
            if(!resolution&&!rate)return;
            name=System.Windows.Forms.Screen.FromHandle(parent).DeviceName;
            original.size=(ushort)Marshal.SizeOf(typeof(Mode));
            if(!EnumDisplaySettings(name,-1,ref original)) return;
        }
        var modes=new List<Mode>();
        for(int i=0;i<2048;i++) {
            Mode m=new Mode { size=original.size };
            if(!EnumDisplaySettings(name,i,ref m)) break;
            if(m.depth==original.depth && m.orientation==original.orientation && (m.flags&2)==0 && m.hz>=23) modes.Add(m);
        }
        bool exact=resolution && width>=1280 && height>=720 && modes.Any(m=>m.width==width&&m.height==height);
        var usable=modes.Where(m=>m.width==(exact?width:original.width)&&m.height==(exact?height:original.height));
        var best=usable.OrderBy(m=>Math.Abs(m.hz-original.hz)).FirstOrDefault();
        if(rate && fps>=23 && fps<=120) {
            var match=usable.Where(m=>Math.Abs(m.hz-fps)<1).OrderBy(m=>m.hz==(int)fps?0:1).FirstOrDefault();
            if(match.hz!=0) best=match;
        }
        if(best.hz==0)return;
        if(best.hz==original.hz&&best.width==original.width&&best.height==original.height){Restore();return;}
        best.fields=0x5c0000;
        if(ChangeDisplaySettingsEx(name,ref best,IntPtr.Zero,2,IntPtr.Zero)==0)
            if(ChangeDisplaySettingsEx(name,ref best,IntPtr.Zero,4,IntPtr.Zero)==0)changed=true;
    }
    public void Restore() {
        if(!changed) return;
        original.fields=0x5c0000;
        if(ChangeDisplaySettingsEx(name,ref original,IntPtr.Zero,0,IntPtr.Zero)==0)changed=false;
    }
}
