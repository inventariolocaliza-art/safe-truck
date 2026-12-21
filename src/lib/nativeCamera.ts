/**
 * Câmera/galeria nativa quando o sistema roda dentro do APK (Capacitor, plugin @capacitor/camera em android-app/).
 * No WebView o <input type="file"> abre a câmera mas a foto se perde na volta; o plugin devolve a imagem certinho.
 * No navegador não existe `window.Capacitor`, e as telas continuam usando o <input type="file">.
 */
type CameraPlugin = {
  getPhoto(options: Record<string, unknown>): Promise<{ dataUrl?: string }>;
};

const plugin = () =>
  (window as Window & { Capacitor?: { Plugins?: { Camera?: CameraPlugin } } }).Capacitor?.Plugins?.Camera;

export const hasNativeCamera = () => Boolean(plugin());

/** Pergunta "Tirar foto / Escolher da galeria" e devolve JPEG (data URL) de no máx. 1000 px; null se cancelar. */
export async function pickNativePhoto(): Promise<string | null> {
  try {
    const photo = await plugin()!.getPhoto({
      source: 'PROMPT',
      resultType: 'dataUrl',
      quality: 60,
      width: 1000,
      height: 1000,
      correctOrientation: true,
      promptLabelHeader: 'Foto',
      promptLabelPicture: 'Tirar foto',
      promptLabelPhoto: 'Escolher da galeria',
      promptLabelCancel: 'Cancelar',
    });
    return photo.dataUrl ?? null;
  } catch (err) {
    // O plugin rejeita quando a pessoa fecha a câmera/galeria sem escolher: não é erro.
    if (/cancel/i.test(err instanceof Error ? err.message : String(err))) return null;
    throw err;
  }
}
