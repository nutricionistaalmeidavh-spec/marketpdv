import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff } from 'lucide-react';

// Leitura por câmera com a API BarcodeDetector (Chrome/Android, Safari 17+). Onde não existe,
// o campo de texto continua funcionando (inclusive com leitor Bluetooth, que "digita" o código).
interface Detector {
  detect(src: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (o: { formats: string[] }) => Detector;
  }
}

export const cameraSupported = () => typeof window !== 'undefined' && !!window.BarcodeDetector && !!navigator.mediaDevices?.getUserMedia;

export function Scanner({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let stop = false;
    let last = '';
    const detector = new window.BarcodeDetector!({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        while (!stop) {
          const found = await detector.detect(video.current).catch(() => []);
          const code = found[0]?.rawValue;
          if (code && code !== last) {
            last = code;
            navigator.vibrate?.(60);
            onCode(code);
            setTimeout(() => (last = ''), 1500);
          }
          await new Promise((r) => setTimeout(r, 180));
        }
      } catch {
        setError('Não foi possível abrir a câmera. Permita o acesso nas configurações do navegador.');
        setOn(false);
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on, onCode]);

  if (!cameraSupported()) return null;
  return (
    <div className="mv-scanner">
      {on && <video ref={video} playsInline muted aria-label="Câmera lendo código de barras" />}
      <button type="button" className="mv-btn ghost" onClick={() => (setError(null), setOn(!on))}>
        {on ? <CameraOff size={18} /> : <Camera size={18} />} {on ? 'Fechar câmera' : 'Ler com a câmera'}
      </button>
      {error && <p className="mv-error">{error}</p>}
    </div>
  );
}
