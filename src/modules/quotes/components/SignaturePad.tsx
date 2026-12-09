import { useEffect, useRef } from 'react';
import { Eraser } from 'lucide-react';

/**
 * Assinatura desenhada com o dedo, caneta ou mouse. Entrega um PNG (data URL) a cada traço concluído;
 * null quando limpa.
 */
export function SignaturePad({ value, onChange }: { value: string | null; onChange: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  // Resolução real = tamanho na tela × densidade de pixels, para o traço não sair borrado.
  useEffect(() => {
    const c = canvasRef.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const clear = () => {
    const c = canvasRef.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    onChange(null);
  };

  return (
    <div>
      <div className="relative">
        <canvas
          ref={canvasRef}
          aria-label="Quadro de assinatura: desenhe sua assinatura com o dedo ou o mouse"
          className="h-40 w-full touch-none rounded-xl border-2 border-dashed border-slate-300 bg-white"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = true;
            const ctx = e.currentTarget.getContext('2d')!;
            const [x, y] = point(e);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + 0.1, y + 0.1); // um toque vira um ponto
            ctx.stroke();
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const [x, y] = point(e);
            const ctx = e.currentTarget.getContext('2d')!;
            ctx.lineTo(x, y);
            ctx.stroke();
          }}
          onPointerUp={(e) => {
            if (!drawing.current) return;
            drawing.current = false;
            onChange(e.currentTarget.toDataURL('image/png'));
          }}
        />
        {!value && (
          <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-slate-400">Assine aqui com o dedo ou o mouse</p>
        )}
        <span className="pointer-events-none absolute inset-x-6 bottom-9 border-b border-slate-300" aria-hidden="true" />
      </div>
      {value && (
        <button type="button" onClick={clear} className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900">
          <Eraser className="h-3.5 w-3.5" />
          Limpar e assinar de novo
        </button>
      )}
    </div>
  );
}
