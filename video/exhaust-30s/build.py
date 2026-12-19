#!/usr/bin/env python3
"""Build the 30s vertical exhaust-system clip from shots.json.

Drop phone clips into clips/ with the names in shots.json. Any missing clip
renders as a labelled placeholder, so the timing and text can be previewed
before filming. Optional: put a voiceover at vo.mp3 (or vo.m4a / vo.wav) and
it is mixed over the clip audio, which is ducked under it.

    python3 build.py            -> build/exhaust-30s.mp4
"""
import json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
B = os.path.join(HERE, "build")
W, H, FPS = 1080, 1920, 30
FONT_DIR = "/usr/share/fonts/opentype/inter"
FONT_BLACK = os.path.join(FONT_DIR, "Inter-Black.otf")
FONT_BOLD = os.path.join(FONT_DIR, "Inter-Bold.otf")


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.stderr.write(r.stderr[-3000:])
        sys.exit(f"failed: {' '.join(cmd[:6])} ...")


def esc(t):  # drawtext escaping
    return t.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\u2019").replace("%", "\\%")


def seg_clip(src, dur, out):
    vf = (f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
          f"fps={FPS},setsar=1,format=yuv420p")
    has_audio = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index",
         "-of", "csv=p=0", src], capture_output=True, text=True).stdout.strip() != ""
    cmd = ["ffmpeg", "-y", "-i", src]
    if not has_audio:
        cmd += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
    cmd += ["-t", str(dur), "-vf", vf, "-map", "0:v:0", "-map", "0:a:0" if has_audio else "1:a:0",
            "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-c:a", "aac", "-ar", "48000", "-ac", "2", out]
    run(cmd)


def seg_placeholder(shot, out):
    label = esc(shot["label"])
    words, lines, cur = label.split(" "), [], ""
    for w in words:
        if len(cur) + len(w) > 22:
            lines.append(cur.strip()); cur = ""
        cur += w + " "
    lines.append(cur.strip())
    dt = [f"drawtext=fontfile={FONT_BLACK}:text='SHOT {shot['id']}':fontcolor=0xE02127:fontsize=96:x=(w-tw)/2:y=700"]
    for i, ln in enumerate(lines):
        dt.append(f"drawtext=fontfile={FONT_BOLD}:text='{ln}':fontcolor=white@0.85:fontsize=54:x=(w-tw)/2:y={840 + i * 72}")
    dt.append(f"drawtext=fontfile={FONT_BOLD}:text='placeholder - {shot['duration']}s':fontcolor=white@0.4:fontsize=40:x=(w-tw)/2:y={880 + len(lines) * 72}")
    run(["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c=0x2a2d31:s={W}x{H}:r={FPS}:d={shot['duration']}",
         "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", str(shot["duration"]),
         "-vf", ",".join(dt) + ",format=yuv420p", "-c:v", "libx264", "-preset", "fast", "-crf", "18",
         "-c:a", "aac", "-ar", "48000", "-ac", "2", out])


def seg_endcard(shot, brand, out):
    logo = os.path.join(B, "logo.png")
    d = shot["duration"]
    fc = (f"[1:v]scale=300:-1,format=rgba,fade=in:st=0:d=0.4:alpha=1[lg];"
          f"[0:v][lg]overlay=(W-w)/2:560[v1];"
          f"[v1]drawtext=fontfile={FONT_BLACK}:text='FLANAGAN\u2019S':fontcolor=white:fontsize=110:x=(w-tw)/2:y=930,"
          f"drawtext=fontfile={FONT_BOLD}:text='FURNACE & DUCT CLEANING':fontcolor=white@0.8:fontsize=50:x=(w-tw)/2:y=1060,"
          f"drawbox=x=140:y=1180:w=800:h=150:color=0xE02127:t=fill,"
          f"drawtext=fontfile={FONT_BLACK}:text='{brand['phone']}':fontcolor=white:fontsize=92:x=(w-tw)/2:y=1205,"
          f"drawtext=fontfile={FONT_BOLD}:text='Calgary & area':fontcolor=white@0.6:fontsize=44:x=(w-tw)/2:y=1370,"
          f"format=yuv420p[v]")
    run(["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c=0x16181A:s={W}x{H}:r={FPS}:d={d}",
         "-loop", "1", "-t", str(d), "-i", logo, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
         "-filter_complex", fc, "-map", "[v]", "-map", "2:a", "-t", str(d),
         "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-c:a", "aac", "-ar", "48000", "-ac", "2", out])


def ts(t):
    h, t = divmod(t, 3600); m, s = divmod(t, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


WEAK = {"a", "an", "the", "of", "and", "to", "it", "is", "in", "on", "we", "every", "one"}


def chunks(text, n=3):
    """Split into ~n-word caption cards, never ending a card on a weak word."""
    out, cur = [], []
    for w in text.split():
        cur.append(w)
        end = w[-1] in ".,?!"
        if (len(cur) >= n or end) and w.lower().strip(".,?!") not in WEAK:
            out.append(" ".join(cur)); cur = []
    if cur:
        out.append(" ".join(cur))
    return out


def write_ass(shots, path):
    hdr = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Head,Inter Black,78,&H00FFFFFF,&H00FFFFFF,&H002721E0,&H00000000,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,250,1
Style: Cap,Inter Black,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,3,2,70,70,560,1
"""
    ev = ["\n[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]
    t = 0.0
    for s in shots:
        d = s["duration"]
        if s.get("overlay"):
            ev.append(f"Dialogue: 1,{ts(t + 0.1)},{ts(t + d - 0.05)},Head,,0,0,0,,"
                      r"{\fad(120,80)\t(0,160,\fscx108\fscy108)\t(160,280,\fscx100\fscy100)}" + s["overlay"])
        parts = chunks(s.get("caption", ""))
        if parts:
            # end card: hold captions higher so they don't cover the phone box
            pos = r"\an8\pos(540,1520)" if s["file"] == "endcard" else ""
            weights = [len(p) + 4 for p in parts]
            span = d - 0.2
            c = t + 0.1
            for p, wgt in zip(parts, weights):
                dd = span * wgt / sum(weights)
                ev.append(f"Dialogue: 0,{ts(c)},{ts(c + dd)},Cap,,0,0,0,,"
                          "{" + pos + r"\fscx90\fscy90\t(0,90,\fscx100\fscy100)}" + p.upper())
                c += dd
        t += d
    open(path, "w").write(hdr + "\n".join(ev) + "\n")
    return t


def main():
    cfg = json.load(open(os.path.join(HERE, "shots.json")))
    os.makedirs(B, exist_ok=True)
    segs = []
    for s in cfg["shots"]:
        out = os.path.join(B, f"seg{s['id']:02d}.mp4")
        src = os.path.join(HERE, s["file"])
        if s["file"] == "endcard":
            seg_endcard(s, cfg["brand"], out)
        elif os.path.exists(src):
            seg_clip(src, s["duration"], out)
        else:
            seg_placeholder(s, out)
        segs.append(out)
        print(f"shot {s['id']}: {'clip' if os.path.exists(src) else 'endcard' if s['file']=='endcard' else 'placeholder'}")
    lst = os.path.join(B, "list.txt")
    open(lst, "w").write("".join(f"file '{p}'\n" for p in segs))
    joined = os.path.join(B, "joined.mp4")
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined])
    ass = os.path.join(B, "captions.ass")
    total = write_ass(cfg["shots"], ass)

    vo = next((os.path.join(HERE, f) for f in ("vo.mp3", "vo.m4a", "vo.wav") if os.path.exists(os.path.join(HERE, f))), None)
    final = os.path.join(B, "exhaust-30s.mp4")
    vf = f"ass={ass}:fontsdir={FONT_DIR}"
    if vo:
        fc = (f"[0:v]{vf}[v];[0:a]volume=0.35[bg];[1:a]volume=1.0[vo];"
              f"[bg][vo]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5[a]")
        cmd = ["ffmpeg", "-y", "-i", joined, "-i", vo, "-filter_complex", fc, "-map", "[v]", "-map", "[a]"]
    else:
        cmd = ["ffmpeg", "-y", "-i", joined, "-vf", vf, "-map", "0:v", "-map", "0:a"]
    run(cmd + ["-t", str(total), "-c:v", "libx264", "-preset", "medium", "-crf", "20",
               "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", final])
    print(f"done: {final} ({total:.1f}s){' with voiceover' if vo else ''}")


if __name__ == "__main__":
    main()
