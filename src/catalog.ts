// The "service" this reference backend sells: a random image from a public API.
// Each catalog entry is a product the user can buy; execute() resolves a
// concrete image URL from the public source.

export interface Product {
  id: string;
  title: string;
  price: string; // decimal string, in the service's currency
  currencyId: number;
  // source builds a concrete, freshly-random image URL at execute time.
  source: () => string;
}

// A few "products" backed by different free, key-less image APIs.
export const CATALOG: Product[] = [
  {
    id: "cat",
    title: "A random cat",
    price: "1.00",
    currencyId: 1,
    source: () => `https://cataas.com/cat?unique=${randomToken()}`,
  },
  {
    id: "cat-says",
    title: "A cat with a caption",
    price: "1.50",
    currencyId: 1,
    source: () => `https://cataas.com/cat/says/hello?unique=${randomToken()}`,
  },
  {
    id: "photo",
    title: "A random stock photo",
    price: "2.00",
    currencyId: 1,
    source: () => `https://picsum.photos/seed/${randomToken()}/600/400`,
  },
];

export function productById(id: string): Product | undefined {
  return CATALOG.find((p) => p.id === id);
}

// pickRandomProduct chooses a product at random (used when the caller does not
// specify one).
export function pickRandomProduct(): Product {
  const i = Math.floor(Math.random() * CATALOG.length);
  return CATALOG[i]!;
}

function randomToken(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
