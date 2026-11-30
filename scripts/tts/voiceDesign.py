"""Qwen3-TTS VoiceDesign: one whole-paragraph take per voice description. usage: qd.py text.txt outdir tag=desc ..."""
import sys, numpy as np, soundfile as sf
from mlx_audio.tts.utils import load_model
text, out = open(sys.argv[1]).read().strip(), sys.argv[2]
m = load_model("mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16")
for a in sys.argv[3:]:
    tag, desc = a.split('=', 1)
    r = list(m.generate_voice_design(text=text, language="English", instruct=desc))
    sf.write(f"{out}/{tag}.wav", np.concatenate([np.array(x.audio) for x in r]), m.sample_rate)
    print("done", tag, flush=True)
