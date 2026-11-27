#!/usr/bin/env python3
"""Generate a slow, soft background music loop as a WAV file. Standard library only.

    python3 scripts/video/music.py --seconds 30 --out music.wav [--bpm 80]

Output: mono, 16-bit, 44.1 kHz PCM WAV, exactly round(seconds * 44100) sample frames.
Content: Am - F - C - G (one bar of 4 beats per chord, repeating), soft triangle chord tones over a sine
bass, plus a light sine pulse on each beat (slightly stronger on beat 1). 1 s fade in and 2 s fade out
(scaled down proportionally when the clip is shorter than 3 s). Peak is kept at or below 25% of full scale.
Fully deterministic: no random numbers, no samples, no network.
"""
import argparse
import math
import struct
import sys
import wave

SAMPLE_RATE = 44100
BPM_MIN = 70
BPM_MAX = 90
BPM_DEFAULT = 80
MAX_SECONDS = 600.0
FADE_IN_SECONDS = 1.0
FADE_OUT_SECONDS = 2.0
BEATS_PER_CHORD = 4
PEAK_LIMIT = 0.25  # of full scale (32767)
TARGET_PEAK = 0.20  # the mix is scaled to this before the verification pass
FULL_SCALE = 32767

# (bass MIDI note, chord MIDI notes): Am, F, C, G
CHORDS = [
    (45, (57, 60, 64)),
    (41, (53, 57, 60)),
    (48, (60, 64, 67)),
    (43, (55, 59, 62)),
]


def midi_to_hz(note):
    return 440.0 * 2.0 ** ((note - 69) / 12.0)


def triangle(phase):
    """Triangle wave in [-1, 1] for a phase measured in cycles."""
    frac = phase - math.floor(phase)
    return abs(4.0 * frac - 2.0) - 1.0


def fade_lengths(frames):
    """Fade in/out lengths in frames; scaled down proportionally when shorter than 3 s."""
    total = FADE_IN_SECONDS + FADE_OUT_SECONDS
    seconds = frames / SAMPLE_RATE
    scale = min(1.0, seconds / total)
    return int(round(FADE_IN_SECONDS * scale * SAMPLE_RATE)), int(round(FADE_OUT_SECONDS * scale * SAMPLE_RATE))


def render(frames, bpm):
    """Returns the mix as a list of floats, peak-normalised to TARGET_PEAK, with fades applied."""
    beat_frames = SAMPLE_RATE * 60.0 / bpm
    chord_frames = beat_frames * BEATS_PER_CHORD
    fade_in, fade_out = fade_lengths(frames)
    chord_edge = int(0.04 * SAMPLE_RATE)  # short ramps so chord changes do not click
    two_pi = 2.0 * math.pi
    chord_freqs = [(midi_to_hz(b), [midi_to_hz(n) for n in notes]) for b, notes in CHORDS]

    out = [0.0] * frames
    for i in range(frames):
        chord_pos = i / chord_frames
        chord_index = int(chord_pos)
        bass_hz, tone_hz = chord_freqs[chord_index % len(chord_freqs)]
        t = i / SAMPLE_RATE

        # chord-local envelope (position within this chord, in frames)
        local = i - chord_index * chord_frames
        remaining = chord_frames - local
        env = min(1.0, local / chord_edge, remaining / chord_edge)
        env = max(0.0, env)

        pad = sum(triangle(t * hz) for hz in tone_hz) / len(tone_hz) * 0.55
        bass = math.sin(two_pi * bass_hz * t) * 0.45
        sample = (pad + bass) * env

        # light pulse on each beat: short, quickly decaying sine, a bit stronger on beat 1
        beat_pos = i / beat_frames
        beat_index = int(beat_pos)
        since = (beat_pos - beat_index) * 60.0 / bpm  # seconds since the beat
        strength = 0.16 if beat_index % BEATS_PER_CHORD == 0 else 0.10
        pulse = math.sin(two_pi * 660.0 * since) * math.exp(-since * 28.0) * min(1.0, since / 0.004) * strength
        sample += pulse

        # fades: linear, exactly 0 at the first and last frame
        gain = 1.0
        if fade_in > 0 and i < fade_in:
            gain = i / fade_in
        tail = frames - 1 - i
        if fade_out > 0 and tail < fade_out:
            gain = min(gain, tail / fade_out)
        out[i] = sample * gain

    peak = max((abs(v) for v in out), default=0.0)
    if peak > 0:
        k = TARGET_PEAK / peak
        out = [v * k for v in out]
    return out


def quantise(samples, k=1.0):
    return [max(-FULL_SCALE, min(FULL_SCALE, int(round(v * k * FULL_SCALE)))) for v in samples]


def generate(seconds, bpm):
    """Returns the 16-bit sample list for `seconds` at `bpm`; peak is verified and normalised down if needed."""
    frames = int(round(seconds * SAMPLE_RATE))
    if frames < 1:
        raise ValueError("duration is shorter than one sample frame")
    floats = render(frames, bpm)
    pcm = quantise(floats)
    limit = int(PEAK_LIMIT * FULL_SCALE)
    peak = max(abs(v) for v in pcm)
    if peak > limit:
        pcm = quantise(floats, limit / peak)
        peak = max(abs(v) for v in pcm)
        if peak > limit:  # rounding paranoia
            pcm = [max(-limit, min(limit, v)) for v in pcm]
    return pcm


def write_wav(path, pcm):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        chunk = 44100
        for start in range(0, len(pcm), chunk):
            part = pcm[start:start + chunk]
            w.writeframes(struct.pack("<%dh" % len(part), *part))


def parse_args(argv):
    p = argparse.ArgumentParser(description="Generate a soft Am-F-C-G background loop as a mono 16-bit 44.1 kHz WAV.")
    p.add_argument("--seconds", type=float, required=True, help="exact length in seconds (> 0, at most %d)" % MAX_SECONDS)
    p.add_argument("--out", required=True, help="output .wav path")
    p.add_argument("--bpm", type=float, default=BPM_DEFAULT, help="tempo, %d to %d (default %d)" % (BPM_MIN, BPM_MAX, BPM_DEFAULT))
    args = p.parse_args(argv)
    if not math.isfinite(args.bpm) or not BPM_MIN <= args.bpm <= BPM_MAX:
        p.error("--bpm must be between %d and %d (got %s)" % (BPM_MIN, BPM_MAX, args.bpm))
    if not math.isfinite(args.seconds) or args.seconds <= 0 or args.seconds > MAX_SECONDS:
        p.error("--seconds must be greater than 0 and at most %d (got %s)" % (MAX_SECONDS, args.seconds))
    if int(round(args.seconds * SAMPLE_RATE)) < 1:
        p.error("--seconds is shorter than one sample frame")
    return args


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    pcm = generate(args.seconds, args.bpm)
    write_wav(args.out, pcm)
    print("wrote %s: %d frames, %.6f s, %g bpm, peak %.1f%% of full scale" % (
        args.out, len(pcm), len(pcm) / SAMPLE_RATE, args.bpm, 100.0 * max(abs(v) for v in pcm) / FULL_SCALE))
    return 0


if __name__ == "__main__":
    sys.exit(main())
