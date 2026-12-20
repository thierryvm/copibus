/**
 * Decorative pictures of Ève for calm screens (empty week, map loading, demo,
 * guide). Small WebP files in public/mascotte, precached by the service worker
 * so they also show offline. Purely decorative: empty alt, hidden from screen
 * readers, the text next to them carries the meaning.
 */
export const ILLUSTRATIONS = {
  hero: { src: "/mascotte/eve-accueil-hero.webp", width: 720, height: 405 },
  weekOff: { src: "/mascotte/eve-repos-semaine-vide.webp", width: 480, height: 480 },
  mapLoading: { src: "/mascotte/eve-carte-chargement.webp", width: 480, height: 480 },
  guide: { src: "/mascotte/eve-guide-moi.webp", width: 480, height: 480 },
} as const;

export type IllustrationName = keyof typeof ILLUSTRATIONS;

export function Illustration({ name, className }: { readonly name: IllustrationName; readonly className?: string }) {
  const pic = ILLUSTRATIONS[name];
  return (
    <img
      className={`illus illus-${name}${className ? ` ${className}` : ""}`}
      src={pic.src}
      width={pic.width}
      height={pic.height}
      alt=""
      aria-hidden="true"
      decoding="async"
      draggable={false}
    />
  );
}
