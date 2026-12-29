import { useEffect, useRef, useState } from 'react';
import { Button } from '../../shared/ui/Button';
import { Select, TextArea } from '../../shared/ui/FormControls';

const locales = { en: 'en-US', ta: 'ta-IN', hi: 'hi-IN' };
type Language = keyof typeof locales;
type Options = { langs: string[]; processLocally: true };
interface Recognition {
  processLocally: boolean;
  lang: string;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
}
interface Engine {
  new(): Recognition;
  available(options: Options): Promise<string>;
  install?(options: Options): Promise<boolean>;
}

export function DeviceDictation({ language, changeLanguage, consent, apply }: {
  language: Language;
  changeLanguage: (value: Language) => void;
  consent: (grant: boolean) => Promise<boolean>;
  apply: (text: string) => void;
}) {
  const win = window as Window & { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine };
  const Engine = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  const supported = !!Engine?.available && 'processLocally' in Engine.prototype;
  const [granted, setGranted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [download, setDownload] = useState(false);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState('');
  const current = useRef<Recognition | null>(null);
  const generation = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  function cancel() {
    generation.current++;
    const active = current.current;
    current.current = null;
    window.clearTimeout(timer.current);
    active?.abort();
  }
  useEffect(() => {
    const hide = () => {
      if (!document.hidden) return;
      cancel();
      setListening(false);
      setBusy(false);
      setGranted(false);
      setDraft('');
      setMessage('');
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      cancel();
    };
  }, []);

  async function toggle(value: boolean) {
    cancel();
    const id = generation.current;
    setGranted(false);
    setListening(false);
    setDraft('');
    setMessage('');
    setBusy(true);
    try {
      if ((await consent(value)) !== value) throw Error();
      if (id === generation.current) setGranted(value);
    } catch {
      if (id === generation.current) setMessage('Consent could not be saved. Microphone access is off.');
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }

  async function capture() {
    if (!Engine || !supported || !granted || busy || current.current) return;
    const options: Options = { langs: [locales[language]], processLocally: true };
    const id = ++generation.current;
    setBusy(true);
    setMessage('');
    try {
      if (download) {
        const installed = await Engine.install?.(options);
        if (id !== generation.current) return;
        setDownload(!installed);
        setMessage(installed ? 'Language installed. Start dictation when ready.' : 'Language installation failed.');
        return;
      }
      const status = await Promise.race([
        Engine.available(options),
        new Promise<string>(resolve => {
          timer.current = window.setTimeout(() => resolve('timeout'), 8000);
        }),
      ]);
      if (id !== generation.current) return;
      window.clearTimeout(timer.current);
      if (status !== 'available') {
        const canInstall = status === 'downloadable' && !!Engine.install;
        setDownload(canInstall);
        setMessage(canInstall ? 'Download a speech pack to use this language on your device.'
          : 'This language is not ready on this device. Try another language or type your instructions.');
        return;
      }
      const speech = new Engine();
      speech.lang = locales[language];
      speech.processLocally = true;
      if (speech.processLocally !== true) throw Error();
      current.current = speech;
      speech.onresult = ({ results }) => {
        if (current.current !== speech) return;
        const text = Array.from(results, r => r[0]?.transcript ?? '').join(' ').trim();
        setDraft(text);
        setMessage(text ? '' : 'No speech detected. Try again.');
      };
      speech.onerror = ({ error }) => {
        if (current.current !== speech) return;
        setMessage(error === 'not-allowed' ? 'Allow microphone access in your browser and retry.'
          : 'Dictation failed. Check your microphone or type the instructions.');
        cancel();
        setListening(false);
      };
      speech.onend = () => {
        if (current.current !== speech) return;
        current.current = null;
        window.clearTimeout(timer.current);
        setListening(false);
      };
      setListening(true);
      timer.current = window.setTimeout(() => {
        if (current.current === speech) speech.stop();
      }, 30000);
      speech.start();
    } catch {
      if (id !== generation.current) return;
      cancel();
      setListening(false);
      setBusy(false);
      setMessage('Could not start on-device speech recognition. Check browser permissions.');
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }

  return <section id="voice-panel-section" className="rounded-[10px] border border-[#B4E6DD] bg-[#DBF4EF]/55 p-4 space-y-3">
    <h3 className="text-sm font-semibold text-[#00645F]">On-device voice typing</h3>
    <p className="text-xs">Audio stays on this device. Review the text before adding it to your task. Leave out passwords and private information.</p>
    {!supported ? <p role="status">On-device dictation is unavailable in this browser. Use your keyboard or system dictation in the task field.</p> : <>
      <Select label="Voice language" value={language} disabled={busy || listening || !!draft}
        onChange={e => {changeLanguage(e.target.value as Language); setDownload(false); setMessage('');}}
        options={[{value:'en',label:'English'}, {value:'ta',label:'Tamil'}, {value:'hi',label:'Hindi'}]} />
      <label className="flex gap-2 text-xs">
        <input type="checkbox" checked={granted} disabled={busy} onChange={e => void toggle(e.target.checked)} />
        Allow microphone access for this task draft
      </label>
      {listening ? <Button type="button" onClick={() => current.current?.stop()}>Stop listening</Button>
        : draft ? <>
          <TextArea label="Editable transcript" rows={3} value={draft} onChange={e => setDraft(e.target.value)} />
          <Button type="button" disabled={!draft.trim()} onClick={() => {apply(draft.trim()); setDraft('');}}>Add to instructions</Button>
          <Button type="button" variant="secondary" onClick={() => setDraft('')}>Discard</Button>
        </> : <Button type="button" disabled={!granted || busy} onClick={() => void capture()}>
          {download ? 'Install language pack' : 'Start dictation'}
        </Button>}
      <p role="status">{listening ? 'Listening for up to 30 seconds…' : busy ? 'Please wait…' : message}</p>
    </>}
  </section>;
}
