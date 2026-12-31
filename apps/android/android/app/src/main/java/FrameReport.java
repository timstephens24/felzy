package com.timstephens24.felzy.lab;

import java.util.ArrayDeque;

// Only typed playback measurements enter the report. Never append logcat or source metadata.
public final class FrameReport {
    private final ArrayDeque<String> lines = new ArrayDeque<>();
    private long start, running, last, sample;
    private int previous, startup, ongoing;
    private boolean playing, waiting, held;
    private void add(long now, String line) {
        if (lines.size() == 512) lines.removeFirst();
        lines.add((now-start)+"ms "+line);
    }
    public synchronized void reset(long now) {
        lines.clear();
        start=last=now;
        running=0;
        sample=-1;
        previous=startup=ongoing=0;
        playing=waiting=held=false;
        add(now,"load");
    }
    public synchronized void display(long now, long delay, String reason) {
        // Accept only internal mode outcomes, even if the caller later passes arbitrary text.
        switch (reason) {
            case "confirmed": case "auto-stable": case "mode-and-audio": case "timeout":
            case "unsupported": case "unchanged": case "shader": case "safety-timeout": break;
            default: reason="unknown";
        }
        add(now,"display release delayMs="+delay+" outcome="+reason);
    }
    public synchronized String update(long now, int position, int count, boolean paused, boolean buffering, boolean hold) {
        if (playing) running+=Math.max(0,now-last);
        last=now;
        boolean active=!paused && !buffering && !hold;
        int delta=count>=previous?count-previous:count;
        if (running<5000) startup+=delta;
        else ongoing+=delta;
        if (sample<0 || now-sample>=5000 || count!=previous || active!=playing || waiting!=buffering || hold!=held) {
            add(now,"posSec="+position+" startup="+startup+" ongoing="+ongoing+
                " buffering="+buffering+" paused="+paused+" displayHold="+hold);
            sample=now;
        }
        playing=active;
        waiting=buffering;
        held=hold;
        previous=count;
        return startup+" startup / "+ongoing+" ongoing";
    }
    public synchronized void audio(long now, int position, int underruns, Integer queueMs,
                                   Integer syncMs, int warnings, int attempts) {
        add(now, "posSec="+position+" underruns="+underruns+" pcmQueueMs="+queueMs+
            " avSyncMs="+syncMs+" memoryWarnings="+warnings+" audioReloads="+attempts);
    }
    public synchronized String report() {
        StringBuilder text = new StringBuilder("Felzy | startup < 5 active seconds | renderer drops");
        for (String line : lines) text.append('\n').append(line);
        return text.toString();
    }
}
