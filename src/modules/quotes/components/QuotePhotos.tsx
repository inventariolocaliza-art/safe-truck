import { useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import { compressImage } from '@/modules/expenses/components/ExpenseParts';
import { hasNativeCamera, pickNativePhoto } from '@/lib/nativeCamera';
import { useStorageUrl } from '@/lib/storageImage';

// Fotos novas chegam como data URL; ao salvar no banco viram caminhos no bucket "receipts".
const MAX_PHOTOS = 8;

function PhotoTile({ src, n }: { src: string; n: number }) {
  const url = useStorageUrl(src);
  if (!url) return <div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={`Foto ${n}`} className="h-full w-full object-cover" />
    </a>
  );
}

/** Grade de fotos: o quadrante "+" abre câmera ou galeria (sem `capture`, o celular oferece as duas). */
export function QuotePhotos({
  photos,
  editable,
  onChange,
  max = MAX_PHOTOS,
  grid = 'grid-cols-3 sm:grid-cols-4',
}: { photos: string[]; editable: boolean; onChange: (photos: string[]) => void; max?: number; grid?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Envie uma foto (JPG ou PNG).');
      return;
    }
    setBusy(true);
    try {
      onChange([...photos, await compressImage(file)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao ler a foto.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const openPicker = async () => {
    if (!hasNativeCamera()) return inputRef.current?.click();
    setError(null);
    setBusy(true);
    try {
      const photo = await pickNativePhoto();
      if (photo) onChange([...photos, photo]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível abrir a câmera.');
    } finally {
      setBusy(false);
    }
  };

  if (!editable && photos.length === 0) return <p className="text-xs text-slate-500">Nenhuma foto anexada.</p>;

  return (
    <div>
      <input ref={inputRef} type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
      <div className={`grid gap-3 ${grid}`}>
        {photos.map((src, i) => (
          <div key={i} className="relative aspect-square overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
            <PhotoTile src={src} n={i + 1} />
            {editable && (
              <button
                type="button"
                onClick={() => onChange(photos.filter((_, j) => j !== i))}
                aria-label={`Remover foto ${i + 1}`}
                className="absolute right-1.5 top-1.5 rounded-full bg-slate-900/70 p-1 text-white hover:bg-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
        {editable && photos.length < max && (
          <button
            type="button"
            onClick={() => void openPicker()}
            disabled={busy}
            aria-label="Adicionar foto"
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-slate-300 text-slate-500 hover:border-brand-500 hover:text-brand-600 dark:border-slate-700"
          >
            {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <Camera className="h-6 w-6" />}
            <span className="text-xs">{photos.length ? 'Mais uma foto' : 'Tirar / escolher foto'}</span>
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
