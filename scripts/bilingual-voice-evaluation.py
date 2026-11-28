"""Offline, isolated evaluation; never imports LUNA configuration or credentials."""
import argparse, ctypes, json, os, re, sys, time, wave
from pathlib import Path

SAMPLES = [
    ('words', 'Aarav. AI. Hello. Interest. Sir. Computer. Assistant. Technology. Interesting. Hehehe.'),
    ('english-1', 'Hello Aarav, how are you?'),
    ('english-2', 'I love you.'),
    ('english-3', 'I am always here for you.'),
    ('english-4', 'That sounds really interesting.'),
    ('english-5', 'Let me check that for you.'),
    ('english-6', 'Good morning. What are we doing today?'),
    ('hindi-short', 'नमस्ते! आज तुम्हारा दिन कैसा रहा?'),
    ('hindi-long', 'मैं तुम्हारी बात ध्यान से सुन रही हूँ। आज आराम से बात करते हैं। कोई जल्दी नहीं है। जो बात परेशान कर रही है, मुझे बताओ। हम मिलकर उसका रास्ता निकालेंगे। फिर कुछ मज़ेदार भी करेंगे।'),
    ('mixed-1', 'Hello Aarav, आज तुम्हारा दिन कैसा रहा?'),
    ('mixed-2', 'मुझे लगता है we should try something different.'),
    ('mixed-3', 'तुम tension मत लो, I am here.'),
    ('mixed-4', 'अच्छा, tell me what happened today?'),
    ('mixed-5', "आज कुछ नया करते हैं, let's make it interesting."),
    ('mixed-6', 'मुझे तुम्हारी बात समझ आ गई.'),
    ('hindi-middle', 'Hello, आज कैसा लगा, tell me honestly.'),
    ('long-mixed', 'Hello Aarav, आज तुम्हारा दिन कैसा रहा? मुझे लगता है we should try something different. तुम tension मत लो, I am here. अच्छा, tell me what happened today? आज कुछ नया करते हैं, let us make it interesting. I am always here for you. चलो, अब आराम से बात करते हैं।'),
]

def memory():
    class Counters(ctypes.Structure):
        _fields_ = [('cb', ctypes.c_ulong), ('faults', ctypes.c_ulong)] + [(n, ctypes.c_size_t) for n in ['peak', 'working', 'qpp', 'qp', 'qnp', 'qn', 'page', 'peakpage']]
    c = Counters(); c.cb = ctypes.sizeof(c)
    ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(c), c.cb)
    return round(c.working / 1048576, 1), round(c.peak / 1048576, 1)

def main():
    p = argparse.ArgumentParser(); p.add_argument('engine', choices=['inaya', 'inaya-raw', 'kokoro']); p.add_argument('assets'); p.add_argument('output')
    a = p.parse_args(); root = Path(a.assets); out = Path(a.output); out.mkdir(parents=True, exist_ok=True)
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', OMP_NUM_THREADS='2')
    started = time.perf_counter()
    import numpy as np
    if a.engine.startswith('inaya'):
        sys.path.insert(0, str(root)); import speak; import torch
        model, voice = speak.load(int8=True, threads=2)
    else:
        import onnxruntime as ort
        from kokoro_onnx import Kokoro
        from misaki.espeak import EspeakG2P, EspeakFallback
        from types import SimpleNamespace
        opts = ort.SessionOptions(); opts.intra_op_num_threads = 2; opts.inter_op_num_threads = 1
        model = Kokoro.from_session(ort.InferenceSession(str(root / 'kokoro-v1.0.onnx'), sess_options=opts, providers=['CPUExecutionProvider']), str(root / 'voices-v1.0.bin'))
        hi = EspeakG2P('hi'); en = EspeakFallback(False)
        voice = model.get_voice_style('hf_beta')
    startup = round((time.perf_counter() - started) * 1000)
    rows = []
    for ident, text in SAMPLES:
        t = time.perf_counter(); cpu = time.process_time(); before, _ = memory(); first = None; chunks = []; routes = []
        if a.engine.startswith('inaya'):
            torch.manual_seed(42)
            engine_text = speak.normalize(text) if a.engine == 'inaya' else text
            for chunk in speak.stream(model, voice, text, normalize_text=a.engine == 'inaya'):
                chunks.append(chunk.detach().cpu().numpy().reshape(-1))
                if first is None: first = round((time.perf_counter() - t) * 1000)
            routes = [{'engine': 'Inaya', 'text': engine_text}]
        else:
            # Change phoneme language, never speaker/engine, then synthesize the full phoneme sequence.
            runs = re.findall(r'[\u0900-\u097f]+(?:[\s,]+[\u0900-\u097f]+)*|[^\u0900-\u097f]+', text)
            phones = []
            for run in runs:
                if not run.strip(): continue
                lang = 'hi' if re.search('[\u0900-\u097f]', run) else 'en-US'
                ph = hi(run)[0] if lang == 'hi' else en(SimpleNamespace(text=run))[0]
                phones.append(ph or ''); routes.append({'language': lang, 'text': run, 'phonemes': ph})
            engine_text = ' '.join(phones)
            audio, sr = model.create(engine_text, voice=voice, speed=0.98, lang='hi', is_phonemes=True, sentence_pause=0.25, clause_pause=0.1)
            assert sr == 24000
            chunks = [audio]; first = round((time.perf_counter() - t) * 1000)
        elapsed = time.perf_counter() - t; cpu_s = time.process_time() - cpu
        audio = np.concatenate(chunks).astype(np.float32); assert len(audio) and np.isfinite(audio).all()
        pcm = (np.clip(audio, -1, 1) * 32767).astype('<i2'); filename = f'{ident}-{a.engine}.wav'
        with wave.open(str(out / filename), 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(pcm.tobytes())
        with wave.open(str(out / filename)) as w: assert w.getnframes() == len(pcm) and len(w.readframes(len(pcm))) == len(pcm)*2
        after, peak = memory(); active = np.flatnonzero(np.abs(audio) > 0.001)
        row = dict(id=ident, engine=a.engine, voice='hf_beta' if a.engine=='kokoro' else 'Inaya', text=text, engineText=engine_text, routes=routes, file=filename, startupMs=startup, firstAudioMs=first, synthesisMs=round(elapsed*1000), durationMs=round(len(pcm)/24), rtf=round(elapsed/(len(pcm)/24000),3), cpuSeconds=round(cpu_s,3), cpuOneCorePercent=round(100*cpu_s/elapsed,1), memoryBeforeMiB=before, memoryAfterMiB=after, processPeakMiB=peak, sampleRate=24000, chunks=len(chunks), clippedSamples=int(np.sum(np.abs(audio)>=1)), leadingSilenceMs=round(int(active[0])/24) if len(active) else None, trailingSilenceMs=round((len(audio)-1-int(active[-1]))/24) if len(active) else None, physicalSoundConfirmed=False)
        rows.append(row); print(f'{a.engine}: {ident}: {row["synthesisMs"]}ms', flush=True)
        (out / f'{a.engine}.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')
    print('COMPLETE', flush=True)

if __name__ == '__main__': main()
