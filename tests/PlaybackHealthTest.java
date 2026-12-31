package com.timstephens24.felzy.lab;

public class PlaybackHealthTest {
    private static boolean sample(PlaybackHealth h, int tick, int count, double drift) {
        return h.sample(tick*500L,tick*.5,"float",count,450,drift,true);
    }
    public static void main(String[] args) {
        for(String codec:new String[]{"truehd","dts","eac3","ac3",null,""})
            assert !PlaybackHealth.safeCodec(codec);
        assert PlaybackHealth.safeCodec("aac");
        PlaybackHealth h = new PlaybackHealth();
        assert h.pressure(0) && !h.pressure(1000) && h.pressure(8000);
        assert h.warnings==2;
        for(int i=0;i<40;i++)assert !sample(h,i,0,.22); // drift alone
        for(int i=40;i<50;i++)assert !sample(h,i,2,.17);
        assert sample(h,50,2,.17);
        assert h.attempts==1 && h.underruns==2;
        for(int i=51;i<175;i++)assert !sample(h,i,3,.19);
        for(int i=175;i<185;i++)assert !sample(h,i,4,-.12);
        assert sample(h,185,4,-.12);
        for(int i=186;i<400;i++)assert !sample(h,i,i,.12); // limit per playback
        for(int mode=0;mode<11;mode++){
            h=new PlaybackHealth();
            for(int i=0;i<38;i++){
                if(mode==0&&i==10)h.interrupt();
                boolean boundary=i==10;
                assert !h.sample(i*500L, i*.5+(mode==1&&i>=10?20:0),
                    mode==2?"spdif-truehd":mode==3&&boundary?"s16":"float",
                    mode==4?null:Integer.valueOf(i<3?0:1),
                    mode==5?null:Integer.valueOf(mode==6?20:350),
                    mode==7?null:Double.valueOf(mode==8&&i%2==0?-.18:mode==9&&i>10?.025:.18),
                    mode!=10||!boundary);
            }
            assert h.attempts==0;
        }
        assert PlaybackHealth.millis(Double.NaN)==null;
        assert PlaybackHealth.millis(-.153)==-153;
        System.out.println("PASS: recovery gates, cooldown, pressure, unavailable telemetry");
    }
}
