"""Pure motion curves for build.py (no bpy: `python3 scripts/blender/motion.py` runs the self-check)."""
import math, random


def smooth(x):
    x = min(1.0, max(0.0, x)); return x * x * (3 - 2 * x)


def creep(p, steps=6, hold=0.55):
    """Fraction travelled at progress p (0..1) for a fastener vibrating loose: slow start that speeds up (p^1.7) and
    stick-slip (each of `steps` slips is held for `hold` of its slot, then jumps). Monotone, creep(0)=0, creep(1)=1."""
    q = min(1.0, max(0.0, p)) ** 1.7 * steps
    k = min(int(q), steps - 1)
    return (k + smooth((q - k - hold) / (1 - hold))) / steps


def loosen(n, turns=0.0, wobble=4.0, amount=0.0, seed=7):
    """Per-frame offsets for n frames of a screw/nail/nut working loose: list of (creep 0..1, spin radians,
    tilt_x deg, tilt_y deg, jitter (x, y, z)). Vibration and wobble grow with progress; the last frame is at rest
    (no jitter, no tilt) with the full creep, so the object ends exactly where the action says."""
    rnd = random.Random(seed); out = []
    for f in range(n):
        p = f / max(1, n - 1); c = creep(p)
        if f == n - 1: out.append((1.0, 2 * math.pi * turns, 0.0, 0.0, (0.0, 0.0, 0.0))); continue
        g = 0.25 + 0.75 * p                                    # amplitude grows as it loosens
        sgn = 1 if f % 2 else -1                               # alternate sides each frame: reads as buzzing, not drifting
        jit = tuple(sgn * amount * g * rnd.uniform(0.5, 1.0) * w for w in (1.0, 0.6, 0.35))
        ph = 2 * math.pi * 3.0 * p                             # precessing wobble, 3 orbits over the window
        w = wobble * (0.2 + 0.8 * p)
        out.append((c, 2 * math.pi * turns * c, w * math.sin(ph), w * math.cos(ph), jit))
    return out


if __name__ == '__main__':
    cs = [creep(i / 100) for i in range(101)]
    assert cs[0] == 0 and abs(cs[-1] - 1) < 1e-9 and all(b >= a - 1e-12 for a, b in zip(cs, cs[1:])), 'creep monotone 0..1'
    assert cs[30] < 0.3 and cs[70] < 0.7, 'creep starts slow'
    fr = loosen(48, turns=-2, wobble=5, amount=0.1)
    assert fr[-1][0] == 1 and fr[-1][4] == (0, 0, 0) and abs(fr[-1][1] + 4 * math.pi) < 1e-9, 'ends at rest, fully travelled'
    early = max(abs(x[4][0]) for x in fr[:10]); late = max(abs(x[4][0]) for x in fr[36:47])
    assert late > early * 1.8, f'vibration grows ({early:.3f} -> {late:.3f})'
    assert len({round(x[0], 4) for x in fr[:40]}) < 40, 'stick-slip holds'
    print('motion ok')
