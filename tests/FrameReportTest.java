import com.timstephens24.felzy.lab.FrameReport;

public class FrameReportTest {
    public static void main(String[] args) {
        FrameReport r = new FrameReport();
        r.reset(0);
        r.update(0,240,2,false,false,true);
        r.update(7000,240,2,false,false,false);
        r.update(9000,242,3,false,true,false);
        r.display(10000,500,"timeout");
        r.display(10001,0,"https://user:secret@server/private/movie?token=123");
        assert !r.report().contains("secret") && r.report().contains("outcome=unknown");
        r.update(14000,10,3,false,false,false);
        assert r.update(16999,13,4,false,false,false).equals("4 startup / 0 ongoing");
        assert r.update(17000,13,5,true,false,false).equals("4 startup / 1 ongoing");
        r.update(22000,240,0,false,false,false);
        assert r.update(23000,241,2,false,false,false).equals("4 startup / 3 ongoing");
        assert r.report().contains("display release delayMs=500");
        assert r.report().contains("buffering=true");
        for(int i=0;i<600;i++) r.update(24000+i,242,i,false,false,false);
        assert r.report().lines().count()==513;
        r.reset(30000);
        assert !r.report().contains("posSec=");
    }
}
