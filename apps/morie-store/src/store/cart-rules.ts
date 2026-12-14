import type { Product } from "@/data/products";

export type CartItem = {
  key: string;
  slug: string;
  name: string;
  size: string;
  price: number;
  image: string;
  quantity: number;
  stock: number;
};

export function addVariant(items: CartItem[], product: Product, label: string, quantity: number) {
  const variant = product.sizes.find((option) => option.label === label);
  if (!variant || !Number.isInteger(quantity) || quantity < 1) return null;
  const key = product.slug + "-" + label;
  const current = items.find((item) => item.key === key);
  const total = (current?.quantity ?? 0) + quantity;
  if (total > variant.stock) return null;
  const next = {
    key, slug: product.slug, name: product.name, size: label, price: variant.price,
    image: product.image, quantity: total, stock: variant.stock,
  };
  return current ? items.map((item) => item.key === key ? next : item) : [...items, next];
}

// Rebuild amounts from the current catalogue, including for older persisted bags.
export function restoreBag(value: unknown, products: Product[]) {
  let items: CartItem[] = [];
  let adjusted = false;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const product = products.find((item) => item.slug === entry?.slug);
      const option = product?.sizes.find((variant) => variant.label === entry.size);
      if (!product || !option || !Number.isInteger(entry.quantity) || entry.quantity <= 0) {
        adjusted = true;
        continue;
      }
      const inBag = items.find((item) => item.slug === product.slug && item.size === entry.size)?.quantity ?? 0;
      const allowed = Math.min(option.stock - inBag, entry.quantity);
      if (allowed !== entry.quantity) adjusted = true;
      if (allowed > 0) items = addVariant(items, product, entry.size, allowed) ?? items;
    }
  }
  return { items, adjusted };
}

export function orderTotals(items: CartItem[], threshold: number, delivery: "home" | "store") {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const shipping = !items.length || delivery === "store" || subtotal >= threshold ? 0 : 100;
  return { subtotal, shipping, total: subtotal + shipping };
}
