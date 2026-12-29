import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeviceDictation } from '../features/tasks/DeviceDictation';

class LocalSpeech {
  static available = vi.fn(async () => 'available');
  static install = vi.fn(async () => true);
  static latest: LocalSpeech;
  lang = '';
  get processLocally() { return this.local; }
  set processLocally(value: boolean) { this.local = value; }
  local = false;
  start() { LocalSpeech.latest = this; }
  stop = vi.fn();
  abort = vi.fn();
  onresult!: (e: {results: {transcript:string}[][]}) => void;
  onerror!: (e: {error:string}) => void;
  onend!: () => void;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('offers text fallback without requesting consent on unsupported browsers', () => {
  const consent = vi.fn();
  render(<DeviceDictation language="en" changeLanguage={vi.fn()} consent={consent} apply={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent(/unavailable.*keyboard/);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(consent).not.toHaveBeenCalled();
});

it('allows withdrawal during a pending availability check and ignores late availability', async () => {
  const { start, checkbox, consent } = setup();
  let resolve!: (status: string) => void;
  LocalSpeech.available.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  expect(checkbox).toBeEnabled();
  fireEvent.click(checkbox);
  await waitFor(() => expect(consent).toHaveBeenLastCalledWith(false));
  await act(async () => resolve('available'));
  expect(start).toBeDisabled();
  expect(screen.queryByText('Stop listening')).toBeNull();
});

it('drops partial results on microphone denial and allows retry', async () => {
  const { start, checkbox, apply } = setup();
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await screen.findByText('Stop listening');
  const speech = LocalSpeech.latest;
  act(() => {
    speech.onresult({results:[[{transcript:'Incomplete'}]]});
    speech.onerror({error:'not-allowed'});
  });
  expect(screen.getByRole('status')).toHaveTextContent(/Allow microphone/);
  expect(screen.queryByDisplayValue('Incomplete')).toBeNull();
  expect(screen.getByText('Start dictation').closest('button')).toBeEnabled();
  expect(apply).not.toHaveBeenCalled();
});

it('stops after 30 seconds and recovers if the browser never ends the session', async () => {
  const { start, checkbox, apply } = setup();
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(start); });
  const speech = LocalSpeech.latest;
  act(() => vi.advanceTimersByTime(30000));
  expect(speech.stop).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(5000));
  expect(speech.abort).toHaveBeenCalledOnce();
  expect(screen.getByText('Start dictation').closest('button')).toBeEnabled();
  expect(apply).not.toHaveBeenCalled();
});

it('stops manually and discards the transcript without applying it', async () => {
  const { start, checkbox, apply } = setup();
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  fireEvent.click(await screen.findByText('Stop listening'));
  const speech = LocalSpeech.latest;
  expect(speech.stop).toHaveBeenCalledOnce();
  act(() => {
    speech.onresult({results:[[{transcript:'Draft'}]]});
    speech.onend();
  });
  fireEvent.click(screen.getByText('Discard'));
  expect(screen.queryByDisplayValue('Draft')).toBeNull();
  expect(apply).not.toHaveBeenCalled();
});

function setup(language: 'en' | 'ta' | 'hi' = 'en') {
  vi.stubGlobal('SpeechRecognition', LocalSpeech);
  const apply = vi.fn();
  const consent = vi.fn(async (grant: boolean) => grant);
  const view = render(<DeviceDictation language={language} changeLanguage={vi.fn()} consent={consent} apply={apply} />);
  const start = screen.getByText('Start dictation').closest('button')!;
  const checkbox = screen.getByRole('checkbox');
  return { ...view, apply, consent, start, checkbox };
}

it.each(['en', 'ta', 'hi'] as const)('reviews %s speech before applying text', async language => {
  const { apply, start, checkbox } = setup(language);
  expect(start).toBeDisabled();
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  expect(LocalSpeech.available).not.toHaveBeenCalled();
  fireEvent.click(start);
  await screen.findByText('Stop listening');
  const speech = LocalSpeech.latest;
  expect(speech.local).toBe(true);
  expect(speech.lang).toBe(language === 'en' ? 'en-US' : language + '-IN');
  act(() => {
    speech.onresult({results:[[{transcript:'Draft'}]]});
    speech.onend();
  });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.change(screen.getByDisplayValue('Draft'), {target:{value:'Reviewed'}});
  fireEvent.click(screen.getByText('Add to instructions'));
  expect(apply).toHaveBeenCalledWith('Reviewed');
});

it('stops on withdrawal and ignores late results', async () => {
  const {start, checkbox, consent} = setup();
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await screen.findByText('Stop listening');
  const speech = LocalSpeech.latest;
  fireEvent.click(checkbox);
  await waitFor(() => expect(checkbox).toBeEnabled());
  expect(consent).toHaveBeenLastCalledWith(false);
  expect(speech.abort).toHaveBeenCalledOnce();
  act(() => speech.onresult({results:[[{transcript:'Late'}]]}));
  expect(screen.queryByDisplayValue('Late')).toBeNull();
  expect(start).toBeDisabled();
});

it('does not open the microphone after failed consent', async () => {
  const {start, checkbox, consent} = setup();
  consent.mockRejectedValueOnce(new Error());
  fireEvent.click(checkbox);
  await screen.findByText(/Consent could not be saved/);
  expect(start).toBeDisabled();
  expect(LocalSpeech.available).not.toHaveBeenCalled();
});

it('requires explicit installation and a separate recording action', async () => {
  const {start, checkbox} = setup();
  LocalSpeech.available.mockResolvedValueOnce('downloadable');
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  const install = await screen.findByText('Install language pack');
  expect(LocalSpeech.install).not.toHaveBeenCalled();
  fireEvent.click(install);
  await screen.findByText(/Language installed/);
  expect(LocalSpeech.install).toHaveBeenCalledWith({langs:['en-US'], processLocally:true});
  expect(screen.queryByText('Stop listening')).toBeNull();
});

it('recovers from a slow pack download without starting the microphone', async () => {
  const { start, checkbox } = setup('hi');
  LocalSpeech.available.mockResolvedValueOnce('downloadable').mockResolvedValueOnce('downloading');
  let finish!: (success: boolean) => void;
  LocalSpeech.install.mockReturnValueOnce(new Promise(done => { finish = done; }));
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  const install = await screen.findByText('Install language pack');
  vi.useFakeTimers();
  fireEvent.click(install);
  await act(async () => { vi.advanceTimersByTime(60000); });
  expect(screen.getByRole('status')).toHaveTextContent(/may still be downloading/);
  await act(async () => { fireEvent.click(screen.getByText('Start dictation')); });
  await act(async () => finish(true));
  expect(screen.getByRole('status')).toHaveTextContent(/Speech pack downloading/);
  expect(screen.queryByText('Stop listening')).toBeNull();
  expect(LocalSpeech.install).toHaveBeenCalledOnce();
});

it('clears a pending installation prompt when consent is withdrawn', async () => {
  const { start, checkbox } = setup();
  LocalSpeech.available.mockResolvedValueOnce('downloadable');
  fireEvent.click(checkbox);
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await screen.findByText('Install language pack');
  fireEvent.click(checkbox);
  await waitFor(() => expect(checkbox).toBeEnabled());
  expect(screen.getByText('Start dictation').closest('button')).toBeDisabled();
  expect(LocalSpeech.install).not.toHaveBeenCalled();
});
