import React, { useEffect, useRef, useState } from 'react';

// Dictado por voz editable: usa Web Speech API si el navegador la ofrece;
// si no, lo dice claro y el campo sigue editable a mano. Nunca guarda solo.
export const DictadoVozBoton: React.FC<{ onTexto: (t: string) => void; etiqueta: string }> = ({ onTexto, etiqueta }) => {
  const [escuchando, setEscuchando] = useState(false);
  const [error, setError] = useState('');
  const recRef = useRef<any>(null);
  const soportado = typeof window !== 'undefined' && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const alternar = () => {
    if (!soportado) { setError('Este navegador no ofrece dictado por voz; escribe el texto a mano.'); return; }
    if (escuchando) { recRef.current?.stop(); return; }
    const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec = new Rec(); rec.lang = 'es-MX'; rec.interimResults = false;
    rec.onresult = (e: any) => { const t = e.results?.[0]?.[0]?.transcript?.trim(); if (t) onTexto(t); };
    rec.onerror = () => { setError('No se pudo dictar; revisa el micrófono o escribe a mano.'); setEscuchando(false); };
    rec.onend = () => setEscuchando(false);
    recRef.current = rec; setError(''); setEscuchando(true); rec.start();
  };
  return (<span className="inline-flex flex-col gap-0.5">
    <button type="button" onClick={alternar} aria-label={`Dictar ${etiqueta} por voz`} className="min-h-[44px] rounded-lg border border-outline-variant px-3 text-xs font-semibold">
      {escuchando ? '⏹ Detener dictado' : `🎙 Dictar ${etiqueta}`}
    </button>
    {error && <span className="text-[11px] text-amber-700">{error}</span>}
  </span>);
};

// Escáner de código de barras con cámara (BarcodeDetector) y captura manual
// de respaldo. Si no hay cámara/permiso, no simula: pide escribir el código.
export const EscanerCodigoBarras: React.FC<{ onCodigo: (codigo: string) => void }> = ({ onCodigo }) => {
  const [abierto, setAbierto] = useState(false);
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!abierto) return;
    let stream: MediaStream | undefined; let activo = true; let timer: number | undefined;
    (async () => {
      try {
        if (!(window as any).BarcodeDetector) { setError('Este navegador no detecta códigos con cámara; escribe el código abajo.'); return; }
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!activo) return;
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
        const detector = new (window as any).BarcodeDetector();
        timer = window.setInterval(async () => {
          try { const codes = await detector.detect(videoRef.current); if (codes?.[0]?.rawValue) { onCodigo(String(codes[0].rawValue)); setAbierto(false); } } catch { /* sigue intentando */ }
        }, 400);
      } catch { setError('Sin acceso a la cámara; escribe el código abajo.'); }
    })();
    return () => { activo = false; if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [abierto, onCodigo]);
  return (<div className="flex flex-col gap-2">
    <button type="button" onClick={() => setAbierto((v) => !v)} className="min-h-[44px] rounded-lg border border-outline-variant px-3 text-xs font-semibold">📷 Escanear código de barras</button>
    {abierto && (<div className="flex flex-col gap-2">
      <video ref={videoRef} playsInline muted className="w-full max-w-sm rounded-xl bg-black" aria-label="Cámara para escanear código de barras" />
      {error && <p className="text-xs text-amber-700">{error}</p>}
      <div className="flex gap-2">
        <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="O escribe el código" aria-label="Código de barras manual" className="min-h-[44px] flex-1 rounded-lg border border-outline-variant px-3 text-sm" />
        <button type="button" disabled={!manual.trim()} onClick={() => { onCodigo(manual.trim()); setAbierto(false); }} className="min-h-[44px] rounded-lg bg-secondary px-3 text-xs font-bold text-white disabled:opacity-50">Buscar</button>
      </div>
    </div>)}
  </div>);
};
