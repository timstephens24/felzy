// Compile alongside playback/desktop/WindowsOutput.cs. No display calls.
using System;
using Mode=DisplayMode.Mode;

static class WindowsOutputTests {
    static Mode ModeAt(int width,int height,int hz) {
        return new Mode {width=width,height=height,depth=32,hz=hz,fields=-1};
    }
    static void Check(bool value,string label) {
        if(!value)throw new Exception(label);
    }
    public static void Main() {
        var original=ModeAt(3840,2160,240);
        var rates=new[]{original,ModeAt(1280,720,23),ModeAt(3840,2160,24),ModeAt(3840,2160,23)};
        var bothOff=DisplayMode.Select(original,rates,1280,720,23.976,false,false);
        Check(bothOff.fields==0,"Disabled matching");
        var matched=DisplayMode.Select(original,rates,1280,720,23.976,false,true);
        Check(matched.width==3840&&matched.height==2160&&matched.hz==23&&matched.fields==0x400000,"Frequency only");
        Check(DisplayMode.Select(original,rates,1280,720,24,false,true).hz==24,"Integer rate");
        Check(DisplayMode.Select(original,rates,1280,720,25,false,true).fields==0,"No near miss");
        Check(DisplayMode.Select(original,rates,1280,720,24,true,false).fields==0,"Respect disabled rate matching");
        Check(DisplayMode.Select(original,rates,1280,720,23.976,true,true).fields==0x580000,"Explicit size and rate");
        var moved=matched;
        moved.x=-2560;
        Check(DisplayMode.Owns(moved,matched),"Position is never included in the restore mask");
        moved.hz=120;
        Check(!DisplayMode.Owns(moved,matched),"Keep user refresh change");
        moved=matched;
        moved.orientation=1;
        Check(!DisplayMode.Owns(moved,matched),"Keep user rotation");
        var interlaced=matched;
        interlaced.flags=2;
        Check(DisplayMode.Select(original,new[]{moved,interlaced},1280,720,23.976,false,true).fields==0,"Unsafe modes");
        Console.WriteLine("PASS Windows mode selection and restoration guards");
    }
}
