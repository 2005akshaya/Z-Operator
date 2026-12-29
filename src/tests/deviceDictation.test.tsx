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
  onend!: () => void;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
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
