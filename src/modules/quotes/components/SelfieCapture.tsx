import { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw } from 'lucide-react';

/**
 * Foto do rosto tirada na hora pela câmera frontal (sem opção de enviar arquivo da galeria).
 * Gera um JPEG de 480 px de largura em data URL.
 */
export function SelfieCapture({ value, onChange }: { value: string | null; onChange: (dataUrl: string | null) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLive(false);
  };

  useEffect(() => stop, []);

  const start = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Este navegador não liberou a câmera. Abra o link no Chrome ou Safari do celular.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      onChange(null);
      setLive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      stop();
      setError('Não foi possível usar a câmera. Permita o acesso à câmera nas configurações do navegador e tente de novo.');
    }
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const width = 480;
    const height = Math.round((video.videoHeight * width) / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(video, 0, 0, width, height);
    onChange(canvas.toDataURL('image/jpeg', 0.75));
    stop();
  };

  return (
    <div className="space-y-3">
      <div className="relative mx-auto aspect-[3/4] w-full max-w-[260px] overflow-hidden rounded-2xl bg-slate-900">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`h-full w-full -scale-x-100 object-cover ${live ? '' : 'hidden'}`}
          aria-label="Pré-visualização da câmera"
        />
        {!live && value && <img src={value} alt="Sua foto" className="h-full w-full object-cover" />}
        {!live && !value && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-slate-300">
            <Camera className="h-8 w-8" aria-hidden="true" />
            Foto do rosto, de frente e com boa luz
          </div>
        )}
        {live && <div className="pointer-events-none absolute inset-x-8 inset-y-10 rounded-[50%] border-2 border-white/70" aria-hidden="true" />}
      </div>

      {error && <p className="text-center text-xs text-red-600">{error}</p>}

      <div className="flex justify-center">
        {live ? (
          <button type="button" onClick={capture} className="erp-btn-primary">
            <Camera className="h-4 w-4" />
            Tirar foto
          </button>
        ) : (
          <button type="button" onClick={() => void start()} className="erp-btn-secondary">
            {value ? <RotateCcw className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
            {value ? 'Tirar outra foto' : 'Abrir câmera'}
          </button>
        )}
      </div>
    </div>
  );
}
