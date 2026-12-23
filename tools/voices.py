"""Сжимает записи из voice/<язык>/ в solar/voice/<язык>/*.mp3 и обновляет список в solar/js/voiced.js. Нужен ffmpeg."""
import json, pathlib, subprocess
root = pathlib.Path(__file__).resolve().parent.parent
have = {}
for lang in ('ru', 'uz', 'en'):
    out = root / 'solar' / 'voice' / lang
    for src in sorted((root / 'voice' / lang).glob('*.*')):
        if src.suffix.lower() not in ('.wav', '.mp3', '.ogg', '.m4a'): continue
        out.mkdir(parents=True, exist_ok=True)
        quiet = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08'
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-af', f'{quiet},areverse,{quiet},areverse,loudnorm=I=-17:TP=-1.5', '-ac', '1', '-ar', '44100', '-b:a', '64k', '-map_metadata', '-1', str(out / f'{src.stem}.mp3')], check=True)
    have[lang] = sorted(p.stem for p in out.glob('*.mp3'))
body = '// Какие рассказы записаны голосом. Файл создаёт tools/voices.py\nexport const VOICED = ' + json.dumps(have) + ';\n'
(root / 'solar' / 'js' / 'voiced.js').write_text(body, encoding='utf8', newline='\n')
print({k: len(v) for k, v in have.items()})
