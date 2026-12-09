// Envio de arquivos com barra de progresso (XMLHttpRequest), sem travar a tela.
//
// Por que não fetch: fetch não informa o progresso do envio, então a tela ficava parada em
// "Enviando..." sem sinal de vida; e o tempo-limite fixo de 60 s abortava uploads grandes em
// conexão lenta (ex.: 3 x 8 MB a 1 Mbit/s levam ~3 min). Aqui o tempo-limite acompanha o
// tamanho do envio e, além dele, há detecção de "travamento": se nada for enviado por
// `stallMs`, o envio é cancelado com uma mensagem clara.

export class UploadError extends Error {
  readonly status: number;
  readonly kind: "http" | "network" | "timeout" | "stalled" | "aborted";
  constructor(message: string, kind: UploadError["kind"], status = 0) {
    super(message);
    this.name = "UploadError";
    this.kind = kind;
    this.status = status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type UploadProgress = { loaded: number; total: number; percent: number };

/** Tempo-limite proporcional ao tamanho: 60 s + o tempo do envio a ~32 KB/s (conexão bem ruim). */
export function uploadTimeoutFor(totalBytes: number): number {
  return 60_000 + Math.ceil(totalBytes / (32 * 1024)) * 1000;
}

export function uploadFormData<T = unknown>(args: {
  url: string;
  form: FormData;
  totalBytes?: number;
  onProgress?: (p: UploadProgress) => void;
  signal?: AbortSignal;
  stallMs?: number;
  timeoutMs?: number;
  token?: string | null;
}): Promise<T> {
  const total = args.totalBytes ?? 0;
  const timeoutMs = args.timeoutMs ?? uploadTimeoutFor(total);
  const stallMs = args.stallMs ?? 45_000;
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let lastProgressAt = Date.now();
    let bodySent = false;
    let finished = false;
    const finish = (fn: () => void) => {
      if (finished) return;
      finished = true;
      window.clearInterval(stallTimer);
      args.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const stallTimer = window.setInterval(() => {
      // Depois que o corpo foi todo entregue à rede o navegador não emite mais progresso
      // (o restante fica nos buffers do sistema e o servidor ainda valida os arquivos):
      // daí em diante vale só o tempo-limite total, senão envios lentos seriam cancelados à toa.
      if (bodySent || xhr.readyState >= 2) return;
      if (Date.now() - lastProgressAt > stallMs) {
        xhr.abort();
        finish(() => reject(new UploadError("A conexão parou de enviar dados. Verifique a internet e tente novamente.", "stalled")));
      }
    }, 2000);
    const onAbort = () => {
      xhr.abort();
      finish(() => reject(new UploadError("Envio cancelado.", "aborted")));
    };
    if (args.signal) {
      if (args.signal.aborted) return onAbort();
      args.signal.addEventListener("abort", onAbort);
    }

    xhr.open("POST", args.url);
    xhr.timeout = timeoutMs;
    const token = args.token ?? (typeof localStorage !== "undefined" ? localStorage.getItem("ti_support_token") : null);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.responseType = "text";

    xhr.upload.onload = () => { bodySent = true; };
    xhr.upload.onprogress = (e) => {
      lastProgressAt = Date.now();
      const t = e.lengthComputable ? e.total : total;
      if (t > 0 && e.loaded >= t) bodySent = true;
      if (args.onProgress && t > 0) {
        args.onProgress({ loaded: e.loaded, total: t, percent: Math.min(100, Math.round((e.loaded / t) * 100)) });
      }
    };
    xhr.onload = () => {
      let data: unknown = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { data = null; }
      if (xhr.status >= 200 && xhr.status < 300) {
        finish(() => resolve(data as T));
        return;
      }
      const msg = (data as { error?: unknown } | null)?.error;
      finish(() => reject(new UploadError(typeof msg === "string" && msg ? msg : `Falha no envio (${xhr.status}).`, "http", xhr.status)));
    };
    xhr.onerror = () => finish(() => reject(new UploadError("Falha de conexão durante o envio. Tente novamente.", "network")));
    xhr.ontimeout = () => finish(() => reject(new UploadError("O envio demorou mais que o esperado e foi interrompido. Tente novamente.", "timeout")));
    xhr.send(args.form);
  });
}
