/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import { Camera, Mic, MicOff, RefreshCw, StopCircle, Volume2, VolumeX, Globe, ChevronDown, Settings2, History, Eye } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";

// --- Constants ---
const MODEL = "gemini-3.1-flash-live-preview";
const FRAME_RATE = 5; // Increased frame rate for better sign language motion capture
const AUDIO_SAMPLE_RATE = 16000;

const LANGUAGES = [
  { code: "en", name: "English", flag: "🇺🇸" },
  { code: "es", name: "Spanish", flag: "🇪🇸" },
  { code: "fr", name: "French", flag: "🇫🇷" },
  { code: "de", name: "German", flag: "🇩🇪" },
  { code: "it", name: "Italian", flag: "🇮🇹" },
  { code: "ja", name: "Japanese", flag: "🇯🇵" },
  { code: "zh", name: "Chinese", flag: "🇨🇳" },
  { code: "ar", name: "Arabic", flag: "🇸🇦" },
];

export default function App() {
  const [isPermissionGranted, setIsPermissionGranted] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isAudioOutputEnabled, setIsAudioOutputEnabled] = useState(true);
  const [targetLanguage, setTargetLanguage] = useState(LANGUAGES[0]);
  const [transcription, setTranscription] = useState<string>("");
  const [history, setHistory] = useState<string[]>([]);
  const [debugLogs, setDebugLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sessionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioQueueRef = useRef<Int16Array[]>([]);
  const isPlayingRef = useRef(false);

  // --- Initialization ---

  const requestPermissions = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { 
          width: { ideal: 1280 }, 
          height: { ideal: 720 }, 
          frameRate: { ideal: 30 } 
        },
        audio: true,
      });
      streamRef.current = stream;
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play().catch(console.error);
          setIsCameraActive(true);
        };
      }
      
      setIsPermissionGranted(true);
      setError(null);
    } catch (err) {
      console.error("Permission error:", err);
      setError("Camera and microphone access are required for live translation.");
    }
  };

  // Ensure video stream is attached if permissions are granted
  useEffect(() => {
    if (isPermissionGranted && videoRef.current && streamRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(console.error);
    }
  }, [isPermissionGranted]);

  const startSession = async () => {
    if (!isPermissionGranted || !streamRef.current) return;

    setIsConnecting(true);
    setError(null);
    setTranscription("");
    setDebugLogs(prev => ["Initializing session...", ...prev].slice(0, 10));

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      
      // Define session variable first so it's available in callbacks via closure if needed,
      // but we'll use a more robust way by passing it to startStreaming.
      let sessionInstance: any = null;

      sessionInstance = await ai.live.connect({
        model: MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: `You are a world-class professional sign language interpreter. 
          Your task is to watch the live video feed and translate American Sign Language (ASL) or any other sign language detected into spoken and written ${targetLanguage.name}.
          
          CRITICAL INSTRUCTIONS:
          1. Detect signs immediately. Even small hand movements should be analyzed for meaning.
          2. You MUST speak every translation clearly and immediately in ${targetLanguage.name}. Your spoken words are essential as they are transcribed into text for the user.
          3. Provide the translation in ${targetLanguage.name} as soon as you identify a sign or phrase.
          4. Be professional, accurate, and concise.
          5. If you see the user signing but are unsure of the exact meaning, describe the movement or provide the most likely translation.
          6. Maintain a continuous flow of translation as the user signs.
          7. If no signs are detected, stay silent and wait.`,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
          },
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setDebugLogs(prev => ["Connection established.", ...prev].slice(0, 10));
            setIsConnected(true);
            setIsConnecting(false);
            // Use the sessionInstance from the outer scope
            if (sessionInstance) {
              sessionRef.current = sessionInstance;
              startStreaming(sessionInstance);
            }
          },
          onmessage: async (message: LiveServerMessage) => {
            const parts = message.serverContent?.modelTurn?.parts;
            if (!parts) {
              if (message.serverContent?.interrupted) {
                setDebugLogs(prev => ["Interrupted", ...prev].slice(0, 10));
              }
              return;
            }

            setDebugLogs(prev => [`Received message with ${parts.length} parts`, ...prev].slice(0, 10));

            for (const part of parts) {
              // Handle audio output
              if (part.inlineData?.data && isAudioOutputEnabled) {
                const binary = atob(part.inlineData.data);
                const buffer = new Int16Array(binary.length / 2);
                for (let i = 0; i < buffer.length; i++) {
                  buffer[i] = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
                }
                audioQueueRef.current.push(buffer);
                if (!isPlayingRef.current) {
                  playNextInQueue();
                }
              }

              // Handle transcription
              if (part.text) {
                const newText = part.text.trim();
                if (newText) {
                  setDebugLogs(prev => [`Translation: ${newText}`, ...prev].slice(0, 10));
                  setTranscription(newText);
                  setHistory(prev => {
                    if (prev[0] === newText) return prev;
                    return [newText, ...prev].slice(0, 20);
                  });
                }
              }
            }

            if (message.serverContent?.interrupted) {
              audioQueueRef.current = [];
              isPlayingRef.current = false;
            }
          },
          onclose: () => {
            setDebugLogs(prev => ["Connection closed.", ...prev].slice(0, 10));
            setIsConnected(false);
            stopStreaming();
          },
          onerror: (err) => {
            console.error("Live session error:", err);
            setDebugLogs(prev => [`Error: ${err.message || 'Unknown'}`, ...prev].slice(0, 10));
            setError("Connection error. Please try again.");
            setIsConnecting(false);
          },
        },
      });

      sessionRef.current = sessionInstance;
    } catch (err) {
      console.error("Session start error:", err);
      setError("Failed to connect to the translation service.");
      setIsConnecting(false);
    }
  };

  const stopSession = () => {
    if (sessionRef.current) {
      sessionRef.current.close();
      sessionRef.current = null;
    }
    setIsConnected(false);
    stopStreaming();
    setDebugLogs(prev => ["Session stopped.", ...prev].slice(0, 10));
  };

  // --- Audio/Video Processing ---

  const startStreaming = (session: any) => {
    if (!streamRef.current || !session) return;

    // Audio Capture
    audioContextRef.current = new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE });
    const source = audioContextRef.current.createMediaStreamSource(streamRef.current);
    const processor = audioContextRef.current.createScriptProcessor(4096, 1, 1);

    processor.onaudioprocess = (e) => {
      if (isMuted || !session) return;
      const inputData = e.inputBuffer.getChannelData(0);
      const pcmData = new Int16Array(inputData.length);
      for (let i = 0; i < inputData.length; i++) {
        pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7fff;
      }
      
      // Robust base64 conversion
      const uint8 = new Uint8Array(pcmData.buffer);
      let binary = '';
      for (let i = 0; i < uint8.length; i++) {
        binary += String.fromCharCode(uint8[i]);
      }
      const base64Data = btoa(binary);

      session.sendRealtimeInput({
        audio: { data: base64Data, mimeType: `audio/pcm;rate=${AUDIO_SAMPLE_RATE}` },
      });
    };

    source.connect(processor);
    processor.connect(audioContextRef.current.destination);

    // Video Capture
    const videoInterval = setInterval(() => {
      if (!videoRef.current || !canvasRef.current || !session) return;
      const canvas = canvasRef.current;
      const context = canvas.getContext("2d");
      if (!context) return;

      // Capture at a reasonable resolution for the model
      canvas.width = 640; 
      canvas.height = 480;
      
      // Draw the video frame to the canvas
      context.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      
      const base64Data = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
      session.sendRealtimeInput({
        video: { data: base64Data, mimeType: "image/jpeg" },
      });
    }, 1000 / FRAME_RATE);

    session._videoInterval = videoInterval;
    session._audioProcessor = processor;
    session._audioSource = source;
  };

  const stopStreaming = () => {
    if (sessionRef.current) {
      const s = sessionRef.current as any;
      if (s._videoInterval) clearInterval(s._videoInterval);
      if (s._audioProcessor) s._audioProcessor.disconnect();
      if (s._audioSource) s._audioSource.disconnect();
    }
    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
  };

  const playNextInQueue = async () => {
    if (audioQueueRef.current.length === 0 || !audioContextRef.current) {
      isPlayingRef.current = false;
      return;
    }

    isPlayingRef.current = true;
    const pcmData = audioQueueRef.current.shift()!;
    const floatData = new Float32Array(pcmData.length);
    for (let i = 0; i < pcmData.length; i++) {
      floatData[i] = pcmData[i] / 0x7fff;
    }

    const buffer = audioContextRef.current.createBuffer(1, floatData.length, AUDIO_SAMPLE_RATE);
    buffer.copyToChannel(floatData, 0);
    const source = audioContextRef.current.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContextRef.current.destination);
    source.onended = playNextInQueue;
    source.start();
  };

  useEffect(() => {
    return () => {
      stopSession();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, []);

  // --- UI Components ---

  if (!isPermissionGranted) {
    return (
      <div className="min-h-screen bg-[#050505] text-white flex flex-col items-center justify-center p-6 font-sans">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md w-full bg-[#111111] rounded-3xl p-10 border border-white/5 shadow-[0_0_100px_rgba(255,255,255,0.05)] text-center"
        >
          <div className="w-24 h-24 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-8 relative">
            <div className="absolute inset-0 rounded-full border border-white/10 animate-ping" />
            <Camera className="w-10 h-10 text-white/40" />
          </div>
          <h1 className="text-3xl font-bold mb-4 tracking-tight">SignTalk Pro</h1>
          <p className="text-white/40 mb-10 leading-relaxed text-sm">
            Access to your camera and microphone is required for high-fidelity real-time translation.
          </p>
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-4 rounded-xl mb-8 text-xs font-mono">
              {error}
            </div>
          )}
          <button
            onClick={requestPermissions}
            className="w-full py-4 bg-white text-black font-bold rounded-2xl hover:bg-[#e0e0e0] transition-all transform active:scale-[0.98] flex items-center justify-center gap-3 shadow-xl"
          >
            <Camera className="w-5 h-5" />
            Initialize Hardware
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] text-white font-sans flex flex-col selection:bg-white/20">
      {/* Professional Header */}
      <header className="h-20 border-b border-white/5 flex items-center justify-between px-8 bg-[#050505]/80 backdrop-blur-2xl sticky top-0 z-50">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-3 group cursor-pointer">
            <div className="w-10 h-10 bg-white rounded-xl flex items-center justify-center transition-transform group-hover:rotate-12">
              <RefreshCw className={`w-6 h-6 text-black ${isConnecting ? 'animate-spin' : ''}`} />
            </div>
            <div className="flex flex-col">
              <span className="font-bold tracking-tighter text-xl leading-none">SIGNTALK</span>
              <span className="text-[10px] font-mono text-white/40 uppercase tracking-[0.3em]">Professional v2.1</span>
            </div>
          </div>

          <div className="h-8 w-[1px] bg-white/10 mx-2" />

          {/* Language Selector */}
          <div className="relative">
            <button 
              onClick={() => setShowLangMenu(!showLangMenu)}
              className="flex items-center gap-3 px-4 py-2.5 bg-white/5 hover:bg-white/10 rounded-xl border border-white/5 transition-all"
            >
              <span className="text-lg">{targetLanguage.flag}</span>
              <span className="text-sm font-medium">{targetLanguage.name}</span>
              <ChevronDown className={`w-4 h-4 text-white/40 transition-transform ${showLangMenu ? 'rotate-180' : ''}`} />
            </button>

            <AnimatePresence>
              {showLangMenu && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  className="absolute top-full left-0 mt-2 w-48 bg-[#111111] border border-white/10 rounded-2xl shadow-2xl overflow-hidden z-[60]"
                >
                  <div className="p-2 grid grid-cols-1 gap-1">
                    {LANGUAGES.map((lang) => (
                      <button
                        key={lang.code}
                        onClick={() => {
                          setTargetLanguage(lang);
                          setShowLangMenu(false);
                          if (isConnected) stopSession();
                        }}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm transition-colors ${targetLanguage.code === lang.code ? 'bg-white text-black font-bold' : 'hover:bg-white/5 text-white/60'}`}
                      >
                        <span>{lang.flag}</span>
                        <span>{lang.name}</span>
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/5">
            <button 
              onClick={() => setIsMuted(!isMuted)}
              className={`p-2.5 rounded-lg transition-all ${isMuted ? 'bg-red-500 text-white' : 'hover:bg-white/10 text-white/60'}`}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            <button 
              onClick={() => setIsAudioOutputEnabled(!isAudioOutputEnabled)}
              className={`p-2.5 rounded-lg transition-all ${!isAudioOutputEnabled ? 'bg-red-500 text-white' : 'hover:bg-white/10 text-white/60'}`}
            >
              {!isAudioOutputEnabled ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
          </div>
          <button className="p-2.5 hover:bg-white/5 rounded-xl text-white/40 transition-colors">
            <Settings2 className="w-6 h-6" />
          </button>
        </div>
      </header>

      <main className="flex-1 p-6 overflow-hidden relative">
        {/* Main Viewport (Self-View) */}
        <div className="w-full h-full relative bg-[#0a0a0a] rounded-[2.5rem] overflow-hidden border border-white/5 shadow-2xl group z-10">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
            style={{ transform: 'scaleX(-1)' }} // Mirrored for natural self-view
          />
          <canvas ref={canvasRef} className="hidden" />
          
          {/* Glass Overlay for Status */}
          <div className="absolute top-8 left-8 flex items-center gap-3 z-20">
            <div className="px-4 py-2 bg-black/60 backdrop-blur-xl rounded-full border border-white/10 flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-white/20'}`} />
              <span className="text-[10px] font-mono uppercase tracking-widest font-bold">
                {isConnected ? 'System Online' : 'Standby Mode'}
              </span>
            </div>
            {isConnected && (
              <div className="px-4 py-2 bg-white/10 backdrop-blur-xl rounded-full border border-white/10 text-[10px] font-mono uppercase tracking-widest font-bold">
                {targetLanguage.name} Output
              </div>
            )}
            {isCameraActive && (
              <div className="px-4 py-2 bg-white/10 backdrop-blur-xl rounded-full border border-white/10 flex items-center gap-2">
                <Eye className="w-3 h-3 text-green-400" />
                <span className="text-[10px] font-mono uppercase tracking-widest font-bold text-green-400">Camera Active</span>
              </div>
            )}
          </div>

          {/* Debug Overlay */}
          <div className="absolute top-24 left-8 max-w-[200px] z-20 pointer-events-none opacity-50">
            <div className="flex flex-col gap-1">
              {debugLogs.map((log, i) => (
                <div key={i} className="text-[8px] font-mono bg-black/40 px-2 py-1 rounded border border-white/5 truncate">
                  {log}
                </div>
              ))}
            </div>
          </div>

          {/* Live Translation Overlay (Bottom Left) */}
          <AnimatePresence>
            {isConnected && transcription && (
              <motion.div
                initial={{ opacity: 0, x: -20, y: 20 }}
                animate={{ opacity: 1, x: 0, y: 0 }}
                exit={{ opacity: 0, x: -20, y: 20 }}
                className="absolute bottom-10 left-10 z-40 max-w-[60%] pointer-events-none"
              >
                <div className="bg-black/60 backdrop-blur-2xl border border-white/10 p-8 rounded-[2rem] shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                    <span className="text-[10px] font-mono uppercase tracking-[0.3em] text-white/40">Live Translation</span>
                  </div>
                  <p className="text-4xl md:text-5xl font-medium leading-[1.1] text-white tracking-tight">
                    {transcription}
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Centered Controls */}
          <div className="absolute bottom-10 right-10 z-30">
            <AnimatePresence mode="wait">
              {!isConnected ? (
                <motion.button
                  key="start"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  onClick={startSession}
                  disabled={isConnecting}
                  className="px-8 py-4 bg-white text-black font-bold rounded-2xl hover:bg-[#e0e0e0] transition-all transform active:scale-95 flex items-center gap-3 shadow-[0_20px_50px_rgba(255,255,255,0.1)] disabled:opacity-50"
                >
                  {isConnecting ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Camera className="w-5 h-5" />}
                  <span className="text-base">{isConnecting ? 'Connecting...' : 'Begin Translation'}</span>
                </motion.button>
              ) : (
                <motion.button
                  key="stop"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  onClick={stopSession}
                  className="px-8 py-4 bg-red-500 text-white font-bold rounded-2xl hover:bg-red-600 transition-all transform active:scale-95 flex items-center gap-3 shadow-[0_20px_50px_rgba(239,68,68,0.2)]"
                >
                  <StopCircle className="w-5 h-5" />
                  <span className="text-base">Stop</span>
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </div>
      </main>

      {/* Footer Status Bar */}
      <footer className="h-10 border-t border-white/5 px-8 flex items-center justify-between bg-black text-[9px] font-mono text-white/30 uppercase tracking-[0.2em]">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <div className="w-1 h-1 bg-green-500 rounded-full" />
            <span>Hardware: Optimized</span>
          </div>
          <span>FPS: {FRAME_RATE}</span>
          <span>Sample Rate: {AUDIO_SAMPLE_RATE}Hz</span>
        </div>
        <div className="flex items-center gap-6">
          <span>Target: {targetLanguage.name}</span>
          <span>Region: Global</span>
        </div>
      </footer>

      {/* Error Notification */}
      <AnimatePresence>
        {error && (
          <motion.div 
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[100] w-full max-w-md px-4"
          >
            <div className="bg-red-500 text-white p-5 rounded-3xl shadow-2xl flex items-center justify-between border border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
                  <StopCircle className="w-4 h-4" />
                </div>
                <p className="text-sm font-bold">{error}</p>
              </div>
              <button onClick={() => setError(null)} className="p-2 hover:bg-white/20 rounded-xl transition-colors">
                <RefreshCw className="w-4 h-4 rotate-45" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar {
          width: 3px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 10px;
        }
        .animate-spin-slow {
          animation: spin 8s linear infinite;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}} />
    </div>
  );
}
