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
    translation: o.twoWay
      ? {
          type: "two_way",
          language_a: o.firstLanguage ?? "en",
          language_b: o.target,
        }
      : { type: "one_way", target_language: o.target },
  };
}
