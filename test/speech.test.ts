import { afterEach, expect, spyOn, test } from 'bun:test';
import { VoiceConnectionStatus } from '@discordjs/voice';
import { loadConfig } from '../src/config.ts';
import { createSpeaker } from '../src/voice/speech.ts';

const config = loadConfig({ ELEVENLABS_API_KEY: 'key', ELEVENLABS_VOICE_ID: 'a/b' });
const speaker = (status: VoiceConnectionStatus) =>
  ({ connection: { state: { status } }, player: {} }) as unknown as Parameters<
    ReturnType<typeof createSpeaker>
  >[0];

const fetched = spyOn(globalThis, 'fetch');
afterEach(() => void fetched.mockReset());

test("asks ElevenLabs for the audio, and says why when it can't", async () => {
  fetched.mockImplementation((async () => new Response('bad voice', { status: 422 })) as any);
  const speak = createSpeaker(config)(speaker(VoiceConnectionStatus.Ready), 'hello');
  await expect(speak).rejects.toThrow('ElevenLabs API 422: bad voice');

  const [url, init] = fetched.mock.calls[0]!;
  expect(String(url)).toBe(
    'https://api.elevenlabs.io/v1/text-to-speech/a%2Fb/stream?output_format=mp3_44100_128'
  );
  expect(init?.headers).toMatchObject({ 'xi-api-key': 'key' });
  expect(JSON.parse(String(init?.body))).toEqual({ text: 'hello', model_id: 'eleven_turbo_v2_5' });
});

test('tries again when ElevenLabs is busy', async () => {
  fetched
    .mockImplementationOnce((async () => new Response('', { status: 429 })) as any)
    .mockImplementation((async () => new Response('no', { status: 401 })) as any);
  const speak = createSpeaker(config)(speaker(VoiceConnectionStatus.Ready), 'hello');
  await expect(speak).rejects.toThrow('401');
  expect(fetched).toHaveBeenCalledTimes(2);
});

test("won't speak when it isn't connected", async () => {
  const speak = createSpeaker(config)(speaker(VoiceConnectionStatus.Destroyed), 'hello');
  await expect(speak).rejects.toThrow('not ready');
});
