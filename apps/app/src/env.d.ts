/// <reference types="vite/client" />
declare const __APP_VERSION__: string;
declare const __BUILD_ID__: string;
declare const __BUILD_LABEL__: string;
declare const __OCR_BASE__: string;

interface ImportMetaEnv {
  /** Supabase project URL and publishable key (public by design, RLS guards the data). Unset: accounts hidden. */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** "1" once the Google provider is set up in Supabase. */
  readonly VITE_AUTH_GOOGLE?: string;
  /** Privacy page: controller name and contact address, kept out of the public repository. */
  readonly VITE_PRIVACY_CONTROLLER?: string;
  readonly VITE_PRIVACY_CONTACT?: string;
}
declare const __VOICE_BASE__: string;
declare const __EARS_BASE__: string;

/** The espeak-ng phonemizer (Emscripten), wrapped as an ES module by vite.config.ts. */
declare module "virtual:piper-phonemize" {
  const createPiperPhonemize: (module: Record<string, unknown>) => Promise<{ callMain: (args: string[]) => void }>;
  export default createPiperPhonemize;
}
