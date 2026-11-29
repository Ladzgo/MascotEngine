"""Voice/mix measurement for A/B listening proxies (numpy only, runs in .venv-tts).
Usage: .venv-tts/bin/python scripts/tts/measure.py <file.wav|mp4>...
Per file: duration, integrated loudness (ffmpeg ebur128), whisper words per minute, pause share and longest pause
(runs under -40 dB of the 95th-percentile frame for >= 150 ms), F0 median / std in semitones / p5-p95 range (autocorrelation,
60-300 Hz, voiced frames), spectral centroid median (timbre brightness), and the floor-to-speech level (10th vs 90th percentile
frame RMS in dB: about -40 dB or lower = dry voice with silent gaps; -20 dB or higher = a bed or room under the voice)."""
import json, os, re, subprocess, sys, tempfile
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SR = 16000


def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def lufs(path):
    err = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-af', 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.findall(r'I:\s+(-?[\d.]+) LUFS', err)
    return float(m[-1]) if m else None


def words(x):
    model = os.environ.get('WHISPER_MODEL', os.path.join(ROOT, 'data/models/ggml-base.en.bin'))
    with tempfile.TemporaryDirectory() as d:
        wav = os.path.join(d, 'a.wav')
        (np.clip(x, -1, 1) * 32767).astype('<i2').tofile(wav + '.pcm')
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', wav + '.pcm', wav], check=True)
        subprocess.run(['whisper-cli', '-m', model, '-f', wav, '-otxt', '-of', os.path.join(d, 'o'), '-np'], capture_output=True)
        txt = open(os.path.join(d, 'o.txt')).read() if os.path.exists(os.path.join(d, 'o.txt')) else ''
    return len(re.findall(r"[A-Za-z0-9']+", txt)), txt.strip()


def frames(x, n=640, hop=320):
    k = max(0, (len(x) - n) // hop)
    return np.stack([x[i * hop:i * hop + n] for i in range(k)]) if k else np.zeros((0, n))


def measure(path):
    x = load(path)
    dur = len(x) / SR
    f = frames(x)
    rms = np.sqrt((f ** 2).mean(axis=1) + 1e-12)
    db = 20 * np.log10(rms + 1e-9)
    ref = np.percentile(db, 95)
    quiet = db < ref - 40
    runs, cur = [], 0
    for q in quiet:
        if q: cur += 1
        else:
            if cur: runs.append(cur)
            cur = 0
    if cur: runs.append(cur)
    hop_s = 320 / SR
    pauses = [r * hop_s for r in runs if r * hop_s >= 0.15]
    voiced = db > ref - 25
    f0 = []
    lo, hi = SR // 300, SR // 60
    for fr in f[voiced]:
        fr = fr - fr.mean()
        ac = np.correlate(fr, fr, 'full')[len(fr) - 1:]
        if ac[0] <= 0: continue
        seg = ac[lo:hi]
        k = int(np.argmax(seg)) + lo
        if ac[k] / ac[0] > 0.45: f0.append(SR / k)
    f0 = np.array(f0)
    st = 12 * np.log2(f0 / np.median(f0)) if len(f0) else np.array([0.0])
    spec = np.abs(np.fft.rfft(f[voiced] * np.hanning(f.shape[1]), axis=1)) if voiced.any() else np.zeros((1, 321))
    freqs = np.fft.rfftfreq(f.shape[1], 1 / SR)
    cent = (spec * freqs).sum(axis=1) / (spec.sum(axis=1) + 1e-9)
    n, _ = words(x)
    return {'file': os.path.basename(path), 'sec': round(dur, 1), 'lufs': lufs(path), 'wpm': round(n / dur * 60) if dur else 0,
            'pause_share': round(sum(pauses) / dur, 3) if dur else 0, 'longest_pause': round(max(pauses), 2) if pauses else 0,
            'f0_median': round(float(np.median(f0)), 0) if len(f0) else None, 'pitch_var_st': round(float(st.std()), 2),
            'pitch_range_st': round(float(np.percentile(st, 95) - np.percentile(st, 5)), 1), 'centroid_hz': round(float(np.median(cent))),
            'floor_db': round(float(np.percentile(db, 10) - np.percentile(db, 90)), 1)}


if __name__ == '__main__':
    for p in sys.argv[1:]:
        print(json.dumps(measure(p)))
