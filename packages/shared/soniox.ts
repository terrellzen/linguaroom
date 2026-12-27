import type { Start } from "./protocol.js";

export function configuration(o: Start) {
  return {
    model: "stt-rt-v6",
    audio_format: "pcm_s16le",
    sample_rate: 16000,
    num_channels: 1,
    enable_language_identification: true,
    enable_speaker_diarization: o.diarization,
    enable_endpoint_detection: o.endpoint,
    translation: { type: "one_way", target_language: o.target },
  };
}
