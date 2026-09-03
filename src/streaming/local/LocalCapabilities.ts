export interface LocalCapabilitiesReport {
  webWorker: boolean;
  webAssembly: boolean;
  mediaSource: boolean;
  opfs: boolean;
  deviceMemoryGb: number;
  hardwareConcurrency: number;
  isFullyCapableForLocalAbr: boolean;
}

export class LocalCapabilities {
  public static inspect(): LocalCapabilitiesReport {
    const webWorker = typeof window !== 'undefined' && typeof Worker !== 'undefined';
    const webAssembly = typeof window !== 'undefined' && typeof WebAssembly !== 'undefined';
    const mediaSource = typeof window !== 'undefined' && typeof MediaSource !== 'undefined';
    const opfs = typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;
    
    const deviceMemoryGb = (typeof navigator !== 'undefined' && (navigator as any).deviceMemory) || 4;
    const hardwareConcurrency = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;

    // Local WASM ABR requires WebWorker, WebAssembly, MediaSource, and at least 2GB RAM
    const isFullyCapableForLocalAbr = webWorker && webAssembly && mediaSource && deviceMemoryGb >= 2;

    return {
      webWorker,
      webAssembly,
      mediaSource,
      opfs,
      deviceMemoryGb,
      hardwareConcurrency,
      isFullyCapableForLocalAbr,
    };
  }

  public static isMimeSupportedByMse(mimeType: string): boolean {
    if (typeof window === 'undefined' || typeof MediaSource === 'undefined') return false;
    return MediaSource.isTypeSupported(mimeType);
  }
}
