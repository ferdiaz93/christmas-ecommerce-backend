import type { ProductCategory } from '../lib/product-categories';
import type { ProductInput } from '../lib/product-input';

/** Placeholder image (https) until real images are uploaded from the admin panel (Cloudinary). */
function placeholderImage(name: string, background: string): string {
  return `https://placehold.co/600x600/${background}/ffffff/png?text=${encodeURIComponent(name)}`;
}

const COLORS: Record<ProductCategory, string> = {
  TREES: '166534', // green
  ORNAMENTS: 'b91c1c', // red
  LIGHTS: 'a16207', // gold
  DECORATIONS: '7f1d1d', // dark red
  GIFTS: '15803d', // light green
  APPAREL: '991b1b', // red
};

type SeedProduct = Omit<ProductInput, 'imageUrl' | 'isActive'>;

const DATA: readonly SeedProduct[] = [
  {
    slug: 'arbol-pino-nevado-180',
    name: 'Árbol de Navidad Pino Nevado 1,80 m',
    description: 'Árbol artificial con puntas nevadas y 600 ramas. Incluye base metálica plegable.',
    priceCents: 18999900,
    stock: 8,
    category: 'TREES',
  },
  {
    slug: 'arbol-mini-mesa-60',
    name: 'Mini árbol de mesa 60 cm',
    description: 'Árbol pequeño ideal para escritorios y departamentos. Viene con maceta de yute.',
    priceCents: 3499900,
    stock: 25,
    category: 'TREES',
  },
  {
    slug: 'arbol-abeto-premium-210',
    name: 'Árbol Abeto Premium 2,10 m',
    description: 'Abeto artificial de ramas densas con aspecto natural. Armado rápido en tres secciones.',
    priceCents: 32999900,
    stock: 0,
    category: 'TREES',
  },
  {
    slug: 'esferas-rojas-brillantes-x12',
    name: 'Set de 12 esferas rojas brillantes',
    description: 'Esferas irrompibles de 6 cm en acabado brillante, mate y glitter.',
    priceCents: 2499000,
    stock: 60,
    category: 'ORNAMENTS',
  },
  {
    slug: 'estrella-dorada-punta-arbol',
    name: 'Estrella dorada para la punta del árbol',
    description: 'Estrella de 20 cm con brillos dorados. Se ajusta a la punta de cualquier árbol.',
    priceCents: 1799000,
    stock: 30,
    category: 'ORNAMENTS',
  },
  {
    slug: 'adornos-madera-artesanales-x6',
    name: 'Adornos de madera artesanales x6',
    description: 'Seis figuras de madera pintadas a mano: renos, copos y casitas. Con cinta para colgar.',
    priceCents: 2199900,
    stock: 15,
    category: 'ORNAMENTS',
  },
  {
    slug: 'luces-led-calidas-10m',
    name: 'Guirnalda de luces LED cálidas 10 m',
    description: 'Cien luces LED de luz cálida con 8 modos de destello. Apta para interior y exterior.',
    priceCents: 2299900,
    stock: 40,
    category: 'LIGHTS',
  },
  {
    slug: 'cortina-luces-led-colores',
    name: 'Cortina de luces LED de colores',
    description: 'Cortina de 3 x 2 m con luces multicolor para ventanas y paredes. Control remoto incluido.',
    priceCents: 3999900,
    stock: 12,
    category: 'LIGHTS',
  },
  {
    slug: 'proyector-copos-nieve',
    name: 'Proyector de copos de nieve',
    description: 'Proyecta copos de nieve en movimiento sobre la fachada. Resistente a la lluvia.',
    priceCents: 5499900,
    stock: 5,
    category: 'LIGHTS',
  },
  {
    slug: 'corona-puerta-pino-natural',
    name: 'Corona navideña de pino para la puerta',
    description: 'Corona de 40 cm con piñas, bayas rojas y moño de terciopelo.',
    priceCents: 4999900,
    stock: 10,
    category: 'DECORATIONS',
  },
  {
    slug: 'pesebre-ceramica-11-piezas',
    name: 'Pesebre de cerámica de 11 piezas',
    description: 'Pesebre pintado a mano con el establo y las figuras principales. Hasta 15 cm de alto.',
    priceCents: 7499900,
    stock: 4,
    category: 'DECORATIONS',
  },
  {
    slug: 'calcetin-navideno-bordado',
    name: 'Calcetín navideño bordado',
    description: 'Calcetín de fieltro para colgar en la chimenea, con copos bordados y espacio para un nombre.',
    priceCents: 1299000,
    stock: 50,
    category: 'DECORATIONS',
  },
  {
    slug: 'caja-galletas-jengibre',
    name: 'Caja de galletas de jengibre',
    description: 'Doce galletas de jengibre decoradas a mano en una lata de regalo.',
    priceCents: 1599900,
    stock: 20,
    category: 'GIFTS',
  },
  {
    slug: 'set-tazas-navidenas-x2',
    name: 'Set de 2 tazas navideñas',
    description: 'Tazas de cerámica de 350 ml con diseño de renos. Aptas para microondas.',
    priceCents: 1999900,
    stock: 18,
    category: 'GIFTS',
  },
  {
    slug: 'sueter-navideno-reno',
    name: 'Suéter navideño de reno',
    description: 'Suéter tejido unisex con un reno y copos de nieve. Talles del S al XL.',
    priceCents: 4499900,
    stock: 22,
    category: 'APPAREL',
  },
  {
    slug: 'gorro-papa-noel-pompon',
    name: 'Gorro de Papá Noel con pompón',
    description: 'Gorro rojo de felpa con borde y pompón blancos. Talle único.',
    priceCents: 899000,
    stock: 100,
    category: 'APPAREL',
  },
];

/**
 * Catalog loaded by prisma/seed.ts and, in tests, by createMemoryRepositories({ products: SEED_PRODUCTS }).
 * Prices in integer cents of Argentine pesos (ARS). At least one product has stock 0 ("arbol-abeto-premium-210").
 */
export const SEED_PRODUCTS: readonly ProductInput[] = DATA.map((p) => ({
  ...p,
  imageUrl: placeholderImage(p.name, COLORS[p.category]),
  isActive: true,
}));
