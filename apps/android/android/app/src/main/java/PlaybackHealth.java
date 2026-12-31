package com.timstephens24.felzy.lab;

// Owned by Clip's serial mpv worker. All timestamps are monotonic milliseconds.
final class PlaybackHealth {
    private static final long GRACE = 2000, WINDOW = 12000, PERSIST = 3000;
    private static final long COOLDOWN = 60000;
    private static final int DRIFT_MS = 100;
    private long lastTick = -1, lastPressure = -1, arm = -1, driftSince = -1, nextAllowed;
    private double lastPos;
    private int lastCount, direction;
    private String output;
    int underruns, warnings, attempts;
    Integer queueMs, syncMs, correctionMs;
    boolean measured;

    boolean pressure(long now) {
        boolean fresh = lastPressure < 0 || now - lastPressure >= 5000;
        lastPressure = now;
        if (fresh) warnings++;
        return fresh;
    }

    boolean needsChecks(Integer count) {
        return arm >= 0 || (count != null && count > lastCount);
    }

    void interrupt() {
        lastTick = arm = driftSince = -1;
        direction = 0;
    }

    static Integer millis(Double seconds) {
        return seconds == null || !Double.isFinite(seconds) || Math.abs(seconds) > 3600
            ? null : (int)Math.round(seconds * 1000);
    }

    // Only a decoded, stable, seekable VOD track may request a fresh audio clock.
    // Never infer PCM from an unknown or missing format.
    static boolean safeCodec(String codec) {
        return "aac".equals(codec) || "mp3".equals(codec) || "flac".equals(codec)
            || "opus".equals(codec) || "vorbis".equals(codec) || (codec != null && codec.startsWith("pcm_"));
    }

    boolean sample(long now, double position, String format, Integer count, Integer queue,
                   Double sync, boolean eligible) {
        syncMs = millis(sync);
        queueMs = queue;
        measured = count != null && count >= 0;
        boolean changed = format == null || !format.equals(output);
        output = format;
        int delta = 0;
        if (measured) {
            if (count < lastCount || changed) {
                lastCount = 0;
                interrupt();
            }
            delta = count - lastCount;
            underruns += delta;
            lastCount = count;
        }
        if (!eligible || !measured || changed || queue == null || queue < 0 ||
            format.isEmpty() || format.startsWith("spdif") || !Double.isFinite(position)) {
            interrupt();
            return false;
        }
        long elapsed = now - lastTick;
        boolean steady = lastTick >= 0 && elapsed > 0 && elapsed <= 1250 &&
            position > lastPos && Math.abs(position - lastPos - elapsed / 1000.0) < 0.3;
        lastTick = now;
        lastPos = position;
        if (!steady || now < nextAllowed || attempts >= 2) {
            arm = driftSince = -1;
            return false;
        }
        if (arm >= 0 && now - arm > WINDOW) arm = driftSince = -1;
        if (delta > 0 && arm < 0) arm = now;
        if (arm < 0 || now - arm < GRACE || syncMs == null || Math.abs(syncMs) < DRIFT_MS || queue < 100) {
            driftSince = -1;
            return false;
        }
        int sign = Integer.signum(syncMs);
        if (driftSince < 0 || sign != direction) {
            direction = sign;
            driftSince = now;
        }
        if (now - driftSince < PERSIST) return false;
        attempts++;
        nextAllowed = now + COOLDOWN;
        interrupt();
        return true;
    }
}
