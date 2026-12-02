// Imágenes ilustrativas de la interfaz. Son fotografías de Unsplash (Licencia de Unsplash: uso gratuito,
// también comercial, sin atribución obligatoria). NO las ha generado Nexusjutsu. Registro: public/demo/CREDITOS.md.

export type DemoImage = { src: string; alt: string; photoId: string; width: number; height: number };

const unsplash = (id: string) => `https://images.unsplash.com/photo-${id}`;

export const DEMO = {
  sustitucionRetrato: { src: "/demo/sustitucion-retrato.webp", alt: "Retrato de una mujer iluminada con luz azul", photoId: "1534528741775-53994a69daeb", width: 1600, height: 2000 },
  movimientoBreakdance: { src: "/demo/movimiento-breakdance.webp", alt: "Bailarín de breakdance sobre un escenario con luz roja", photoId: "1508700929628-666bc8bd84ea", width: 1600, height: 1067 },
  videoCalleNeon: { src: "/demo/video-calle-neon.webp", alt: "Calle de noche iluminada con neones", photoId: "1519608487953-e999c86e7455", width: 1600, height: 1067 },
  transformacionNeon: { src: "/demo/transformacion-neon.webp", alt: "Mujer posando bajo un neón turquesa", photoId: "1509631179647-0177331693ae", width: 1600, height: 2395 },
  escenarioNubes: { src: "/demo/escenario-nubes.webp", alt: "Cumbres nevadas sobre un mar de nubes al atardecer", photoId: "1506905925346-21bda4d32df4", width: 1600, height: 1067 },
  cineProyector: { src: "/demo/cine-proyector.webp", alt: "Proyector de cine antiguo con el haz de luz encendido", photoId: "1478720568477-152d9b164e26", width: 1600, height: 1067 },
  imagenViaLactea: { src: "/demo/imagen-via-lactea.webp", alt: "Vía Láctea sobre montañas nevadas", photoId: "1519681393784-d120267933ba", width: 1200, height: 801 },
  videoCineNeon: { src: "/demo/video-cine-neon.webp", alt: "Fachada de un cine con letreros de neón rosa", photoId: "1536440136628-849c177e76a1", width: 1200, height: 960 },
  movimientoBailarina: { src: "/demo/movimiento-bailarina.webp", alt: "Bailarina en pleno movimiento bajo un foco", photoId: "1547153760-18fc86324498", width: 1200, height: 1800 },
  personajeRetrato: { src: "/demo/personaje-retrato.webp", alt: "Retrato de una mujer sobre fondo rosa", photoId: "1531746020798-e6953c6e8e04", width: 1200, height: 1500 },
  editarModa: { src: "/demo/editar-moda.webp", alt: "Mujer con chándal amarillo en una pista exterior", photoId: "1515886657613-9f3515b0c78f", width: 1200, height: 1661 },
  editarClaqueta: { src: "/demo/editar-claqueta.webp", alt: "Claqueta de rodaje sostenida en el desierto", photoId: "1485846234645-a62644f84728", width: 1200, height: 811 },
  bienvenidaMontanas: { src: "/demo/bienvenida-montanas.webp", alt: "Montañas rojizas al anochecer", photoId: "1508739773434-c26b3d09e071", width: 1600, height: 1067 },
} satisfies Record<string, DemoImage>;

export const DEMO_LIST: DemoImage[] = Object.values(DEMO);

export function demoCredit(image: DemoImage): { source: string; url: string; license: string; licenseUrl: string } {
  return { source: "Unsplash", url: unsplash(image.photoId), license: "Licencia de Unsplash", licenseUrl: "https://unsplash.com/license" };
}
