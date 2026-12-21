import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/** Fotos de orçamentos e comprovantes ficam no bucket privado "receipts", na pasta da empresa. */
const BUCKET = 'receipts';

const isInline = (src: string) => /^(data:|blob:|https?:)/.test(src);

/** Envia uma foto (data URL) e devolve o caminho. Caminho do bucket já na pasta passa direto;
 *  de outra pasta (ex.: foto do checklist indo para o orçamento) é copiado, pois o banco exige a pasta do registro. */
export async function uploadPhoto(src: string, folder: string): Promise<string> {
  const path = `${folder}/${crypto.randomUUID()}.jpg`;
  if (!src.startsWith('data:')) {
    if (isInline(src) || src.startsWith(`${folder}/`)) return src;
    const { error } = await supabase.storage.from(BUCKET).copy(src, path);
    if (error) throw new Error(`Não foi possível copiar a foto: ${error.message}`);
    return path;
  }
  const blob = await (await fetch(src)).blob();
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg' });
  if (error) throw new Error(`Não foi possível enviar a foto: ${error.message}`);
  return path;
}

/** URL para mostrar a foto: data URL como está; caminho do bucket vira link assinado (1 h). */
export function useStorageUrl(src: string | null | undefined): string | undefined {
  const path = src && !isInline(src) ? src : null;
  const { data } = useQuery({
    queryKey: ['storage-url', path],
    enabled: !!path,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path!, 3600);
      if (error) throw new Error(error.message);
      return data.signedUrl;
    },
  });
  return path ? data : (src ?? undefined);
}
