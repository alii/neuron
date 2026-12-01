import type { IncomingSocketEvent } from '@elevenlabs/client';
import type { DiscordEvent } from '../events/buffer.ts';

export interface AgentEventHandlers {
  readonly onAudio: (audio: Buffer, eventId: number) => void;
  readonly onInterruption: (eventId: number) => void;
  readonly onPing: (eventId: number) => void;
  readonly onEnd: () => void;
  readonly report: (type: string, data: Omit<DiscordEvent, 'type' | 'timestamp'>) => void;
}

/** Work out what an ElevenLabs message is, and call the handler for it. */
export function handleAgentEvent(event: IncomingSocketEvent, handlers: AgentEventHandlers): void {
  const ev = event as any;
  const type: string = ev.type ?? (ev.audio_event ? 'audio' : 'unknown');

  switch (type) {
    case 'audio': {
      const audio = ev.audio_event?.audio_base_64;
      if (audio) handlers.onAudio(Buffer.from(audio, 'base64'), ev.audio_event.event_id ?? 0);
      return;
    }
    case 'user_transcript': {
      const transcript = ev.user_transcription_event?.user_transcript;
      if (transcript) handlers.report('voice_user_transcript', { transcript });
      return;
    }
    case 'agent_response': {
      const response = ev.agent_response_event?.agent_response;
      if (response) handlers.report('voice_agent_response', { response });
      return;
    }
    case 'interruption':
      return handlers.onInterruption(ev.interruption_event?.event_id ?? 0);
    case 'ping':
      return handlers.onPing(ev.ping_event?.event_id);
    case 'agent_tool_response':
      if (ev.agent_tool_response?.tool_name !== 'end_call') return;
      handlers.report('voice_agent_disconnected', {
        reason: 'agent',
        message: 'Agent ended the call',
      });
      return handlers.onEnd();
    case 'error': {
      const error = ev.error_event ?? ev;
      console.error('ConvAI: error event:', JSON.stringify(error));
      handlers.report('voice_agent_error', { error });
      if (error.error_type === 'max_duration_exceeded') handlers.onEnd();
      return;
    }
    case 'agent_response_correction':
    case 'conversation_initiation_metadata':
    case 'asr_initiation_metadata':
    case 'vad_score':
    case 'tentative_user_transcript':
    case 'internal_tentative_agent_response':
      return;
    default:
      console.error(`ConvAI: unhandled event type=${type}`);
  }
}
