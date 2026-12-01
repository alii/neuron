import { describe, expect, spyOn, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { Client, Events } from 'discord.js';
import { startCore } from '../src/core.ts';
import { loadConfig } from '../src/config.ts';
import { connectDiscord } from '../src/discord/client.ts';
import { createEventBuffer, type DiscordEvent } from '../src/events/buffer.ts';
import { createVoiceAgents } from '../src/voice/agents.ts';
import type { VoiceSession } from '../src/voice/sessions.ts';

const config = loadConfig({ DISCORD_BOT_TOKEN: 'x', ELEVENLABS_API_KEY: 'x' });
const event = (type: string): DiscordEvent => ({ type, timestamp: 'now' });
const any = () => true;
const forever = { kind: 'forever' } as const;
const running = () => new AbortController().signal;
const connectToAgent = () => Promise.reject(new Error('no agents here'));

function fakeClient(login: (client: Client) => Promise<string>): Client {
  const client = new Client({ intents: [] });
  client.login = () => login(client);
  return client;
}

const logsIn = async (client: Client) => {
  queueMicrotask(() => client.emit(Events.ClientReady, client as Client<true>));
  return 'x';
};

describe('event buffer', () => {
  test('batches events without losing or repeating any', async () => {
    using buffer = createEventBuffer();
    const waiting = buffer.wait({ matches: any, limit: forever, signal: running() });
    for (const type of ['a', 'b', 'c']) buffer.push(event(type));
    const { events } = await waiting;
    expect(events.map((e) => e.type)).toEqual(['a', 'b', 'c']);
    await Bun.sleep(600);
    buffer.push(event('d'));
    expect(buffer.drain().map((e) => e.type)).toEqual(['d']);
  });

  test('a cancelled wait takes nothing', async () => {
    using buffer = createEventBuffer();
    const cancel = new AbortController();
    const waiting = buffer.wait({ matches: any, limit: forever, signal: cancel.signal });
    buffer.push(event('a'));
    cancel.abort();
    expect((await waiting).events).toEqual([]);
    expect(buffer.drain()).toHaveLength(1);
  });

  test("an event that a wait took isn't given out again", async () => {
    using buffer = createEventBuffer();
    const waiting = buffer.wait({
      matches: (e) => e.type === 'a',
      limit: forever,
      signal: running(),
    });
    buffer.push(event('a'));
    buffer.push(event('b'));
    expect(buffer.drain().map((e) => e.type)).toEqual(['b']);
    expect((await waiting).events.map((e) => e.type)).toEqual(['a']);
  });

  test("a wait leaves what it isn't waiting for", async () => {
    using buffer = createEventBuffer();
    buffer.push(event('a'));
    buffer.push(event('b'));
    await buffer.wait({ matches: (e) => e.type === 'a', limit: forever, signal: running() });
    expect(buffer.drain().map((e) => e.type)).toEqual(['b']);
  });

  test('disposing ends waits', async () => {
    const buffer = createEventBuffer();
    const waiting = buffer.wait({ matches: any, limit: forever, signal: running() });
    buffer[Symbol.dispose]();
    expect((await waiting).timedOut).toBe(true);
  });
});

describe('login', () => {
  test('a bad token stops the app and closes the client', async () => {
    const client = fakeClient(() => Promise.reject(new Error('bad token')));
    const destroy = spyOn(client, 'destroy');
    const start = startCore({
      config,
      signal: running(),
      createClient: () => client,
      connectToAgent,
    });
    await expect(start).rejects.toThrow('bad token');
    expect(destroy).toHaveBeenCalled();
  });

  test('a missing token says which variable to set', async () => {
    const empty = loadConfig({});
    const start = startCore({
      config: empty,
      signal: running(),
      createClient: () => new Client({ intents: [] }),
      connectToAgent,
    });
    await expect(start).rejects.toThrow('DISCORD_BOT_TOKEN');
  });

  test('stopping ends a login that never finishes', async () => {
    const stop = new AbortController();
    const client = fakeClient(() => new Promise(() => {}));
    const destroy = spyOn(client, 'destroy');
    const start = connectDiscord({ token: 'x', signal: stop.signal, createClient: () => client });
    stop.abort(new Error('stopped'));
    await expect(start).rejects.toThrow('stopped');
    expect(destroy).toHaveBeenCalled();
  });
});

test('the core takes every listener off when it stops', async () => {
  const client = fakeClient(logsIn);
  const count = () => client.listenerCount(Events.MessageCreate);
  const core = await startCore({
    config,
    signal: running(),
    createClient: () => client,
    connectToAgent,
  });
  expect(count()).toBe(1);
  await core[Symbol.asyncDispose]();
  expect(count()).toBe(0);
});

test('two buffers share nothing', () => {
  using first = createEventBuffer();
  using second = createEventBuffer();
  first.push(event('a'));
  expect(second.drain()).toEqual([]);
});

function fakeAgent(queue: unknown[] = []) {
  const speaking = new EventEmitter();
  const cleanups = new Set<() => void>();
  const session = {
    connection: { receiver: { speaking }, subscribe() {} },
    player: {},
    onLeave(cleanup: () => void) {
      cleanups.add(cleanup);
      return () => void cleanups.delete(cleanup);
    },
  } as unknown as VoiceSession;
  const format = { format: 'pcm', sampleRate: 16000 };
  let closed = 0;
  const connection = {
    conversationId: 'c',
    inputFormat: format,
    outputFormat: format,
    onMessage: (handle: (event: unknown) => void) => queue.forEach(handle),
    onDisconnect() {},
    sendMessage() {},
    close: () => closed++,
  };
  const buffer = createEventBuffer();
  const agents = createVoiceAgents({
    config,
    voice: { get: () => session },
    events: buffer,
    connectToAgent: async () => connection as any,
  });
  return { agents, cleanups, speaking, buffer, closed: () => closed };
}

describe('voice agents', () => {
  test('leaving voice stops the agent and everything it started', async () => {
    const { agents, cleanups, speaking, closed } = fakeAgent();
    await agents.start('1', 'a', {});
    expect(agents.status('1')?.active).toBe(true);
    expect(speaking.listenerCount('start')).toBe(1);

    for (const cleanup of [...cleanups]) cleanup();
    expect(agents.status('1')).toBeNull();
    expect(speaking.listenerCount('start')).toBe(0);
    expect(cleanups.size).toBe(0);
    expect(closed()).toBe(1);
    expect(agents.stop('1')).toBe(false);
  });

  test('a call that ends straight away leaves nothing behind', async () => {
    const { agents, closed, buffer } = fakeAgent([
      { type: 'agent_tool_response', agent_tool_response: { tool_name: 'end_call' } },
    ]);
    await agents.start('1', 'a', {});
    expect(agents.status('1')).toBeNull();
    expect(closed()).toBe(1);
    expect(buffer.drain().map((e) => e.type)).toContain('voice_agent_disconnected');
  });
});
