/**
 * Browser lossless PCM microphone recorder with AudioWorklet + ScriptProcessor fallback,
 * real-time input metering, pause/resume, device selection, and clear error classification.
 */
import { concatFloat32, encodeWav } from "./wav";

export type MicErrorCode =
  | "unsupported"
  | "insecure-context"
  | "permission-denied"
  | "no-device"
  | "device-busy"
  | "empty-recording"
  | "unknown";

export class MicError extends Error {
  code: MicErrorCode;
  constructor(code: MicErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export function checkMicSupport(): MicError | null {
  if (typeof window === "undefined") return new MicError("unsupported", "Recording requires a browser.");
  if (!window.isSecureContext) {
    return new MicError("insecure-context", "Microphone recording requires HTTPS or localhost.");
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
    return new MicError(
      "unsupported",
      "This browser does not support Web Audio microphone recording. Try Chrome, Edge, Firefox, or Safari 15+.",
    );
  }
  return null;
}

export function classifyMediaError(err: unknown): MicError {
  if (err instanceof MicError) return err;
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return new MicError(
      "permission-denied",
      "Microphone permission was denied. Allow microphone access in your browser site settings and try again.",
    );
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new MicError("no-device", "No microphone was found. Connect a microphone and refresh the device list.");
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return new MicError("device-busy", "Your microphone is currently in use by another app or tab.");
  }
  return new MicError("unknown", err instanceof Error ? err.message : "Could not access microphone.");
}

export type AudioInputDevice = { deviceId: string; label: string };

export async function listAudioInputs(): Promise<AudioInputDevice[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audioinput")
    .map((d, idx) => ({
      deviceId: d.deviceId,
      label: d.label || `Microphone ${idx + 1}`,
    }));
}

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.paused = false;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.paused === "boolean") this.paused = e.data.paused;
    };
  }
  process(inputs) {
    if (!this.paused && inputs[0] && inputs[0][0]) {
      this.port.postMessage(new Float32Array(inputs[0][0]));
    }
    return true;
  }
}
registerProcessor("pcm-capture-processor", PcmCaptureProcessor);
`;

export type RecordedTakeResult = {
  blob: Blob;
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
  channels: 1;
  peakLinear: number;
};

export class PcmMicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private monitorGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private paused = false;
  private recording = false;
  private meterBuf = new Float32Array(1024);

  async open(deviceId?: string, monitor = false): Promise<number> {
    const unsupported = checkMicSupport();
    if (unsupported) throw unsupported;
    this.close();

    try {
      const audioConstraint: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      };
      if (deviceId) audioConstraint.deviceId = { exact: deviceId };

      this.stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
      this.ctx = new AudioContext();
      if (this.ctx.state === "suspended") await this.ctx.resume();

      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.source.connect(this.analyser);

      this.monitorGain = this.ctx.createGain();
      this.monitorGain.gain.value = monitor ? 0.85 : 0;
      this.source.connect(this.monitorGain);
      this.monitorGain.connect(this.ctx.destination);

      if (this.ctx.audioWorklet) {
        const url = URL.createObjectURL(new Blob([WORKLET_CODE], { type: "application/javascript" }));
        try {
          await this.ctx.audioWorklet.addModule(url);
          this.workletNode = new AudioWorkletNode(this.ctx, "pcm-capture-processor");
          this.workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
            if (this.recording && !this.paused && e.data?.length) {
              this.chunks.push(e.data);
            }
          };
          this.source.connect(this.workletNode);
        } finally {
          URL.revokeObjectURL(url);
        }
      } else {
        // Fallback for older browsers without AudioWorklet
        this.scriptNode = this.ctx.createScriptProcessor(4096, 1, 1);
        this.scriptNode.onaudioprocess = (ev) => {
          if (this.recording && !this.paused) {
            this.chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
          }
        };
        this.source.connect(this.scriptNode);
        this.scriptNode.connect(this.ctx.destination);
      }

      return this.ctx.sampleRate;
    } catch (err) {
      this.close();
      throw classifyMediaError(err);
    }
  }

  setMonitor(enabled: boolean) {
    if (this.monitorGain && this.ctx) {
      this.monitorGain.gain.setTargetAtTime(enabled ? 0.85 : 0, this.ctx.currentTime, 0.015);
    }
  }

  start() {
    this.chunks = [];
    this.paused = false;
    this.recording = true;
    this.workletNode?.port.postMessage({ paused: false });
  }

  pause() {
    this.paused = true;
    this.workletNode?.port.postMessage({ paused: true });
  }

  resume() {
    this.paused = false;
    this.workletNode?.port.postMessage({ paused: false });
  }

  stop(): RecordedTakeResult {
    this.recording = false;
    this.paused = false;
    this.workletNode?.port.postMessage({ paused: true });
    const sampleRate = this.ctx?.sampleRate ?? 48000;
    const samples = concatFloat32(this.chunks);
    this.chunks = [];

    if (samples.length < Math.floor(sampleRate * 0.08)) {
      throw new MicError("empty-recording", "Recording was too short or empty. Speak clearly and try again.");
    }
    let peakLinear = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i] ?? 0);
      if (a > peakLinear) peakLinear = a;
    }
    if (peakLinear < 0.0005) {
      throw new MicError(
        "empty-recording",
        "Recording captured only silence. Check that your microphone is unmuted and selected correctly.",
      );
    }
    const blob = encodeWav([samples], sampleRate, 16);
    return {
      blob,
      samples,
      sampleRate,
      durationMs: Math.round((samples.length / sampleRate) * 1000),
      channels: 1,
      peakLinear,
    };
  }

  getLevel(): { rms: number; peak: number; clipping: boolean } {
    if (!this.analyser) return { rms: 0, peak: 0, clipping: false };
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = this.meterBuf[i] ?? 0;
      sum += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    return { rms: Math.sqrt(sum / this.meterBuf.length), peak, clipping: peak >= 0.98 };
  }

  close() {
    this.recording = false;
    this.paused = false;
    this.workletNode?.disconnect();
    this.scriptNode?.disconnect();
    this.monitorGain?.disconnect();
    this.analyser?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => {});
    this.workletNode = null;
    this.scriptNode = null;
    this.monitorGain = null;
    this.analyser = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
    this.chunks = [];
  }
}