// Ma'lumotlarni admin panel API'sidan olish (hosting: /Herbalife/api).
// API ishlamasa yoki bo'sh bo'lsa — data/products.ts dagi standart ro'yxat qoladi.

export const HERBALIFE_API = (
  process.env.NEXT_PUBLIC_HERBALIFE_API || 'https://6b0d6eccaf321.clouduz.ru/Herbalife/api'
).replace(/\/+$/, '');

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${HERBALIFE_API}/${path}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface RemoteProduct {
  name: string;
  vp: number;
  recommendedPrice: number;
  price25: number;
  price35: number;
  price42: number;
  price50: number;
  likes: number;
  unlikes: number;
  image: string;
  category: 'mahsulotlar' | 'kosmetika' | 'boshqa';
}

export interface RemoteCatalog {
  mahsulotlar: RemoteProduct[];
  kosmetika: RemoteProduct[];
  boshqa: RemoteProduct[];
}

export async function fetchProducts(): Promise<RemoteCatalog | null> {
  const d = await getJson<Partial<RemoteCatalog>>('products.php');
  if (!d || !Array.isArray(d.mahsulotlar) || !Array.isArray(d.kosmetika) || !Array.isArray(d.boshqa)) return null;
  if (d.mahsulotlar.length + d.kosmetika.length + d.boshqa.length === 0) return null;
  return { mahsulotlar: d.mahsulotlar, kosmetika: d.kosmetika, boshqa: d.boshqa };
}

export interface RemoteNews {
  id: number;
  title: string;
  date: string;
  description: string;
  content: string;
  image: string;
  category: string;
  slug: string;
}

export async function fetchNews(): Promise<RemoteNews[] | null> {
  const d = await getJson<RemoteNews[] | { items?: RemoteNews[] }>('news.php');
  const list = Array.isArray(d) ? d : d?.items;
  return Array.isArray(list) && list.length ? list : null;
}
