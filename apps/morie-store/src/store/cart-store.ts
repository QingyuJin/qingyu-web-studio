"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { products, type Product } from "@/data/products";
import { addVariant, restoreBag, type CartItem } from "./cart-rules";

type CartState = {
  items: CartItem[];
  isOpen: boolean;
  hydrated: boolean;
  notice: string;
  setHydrated: () => void;
  openCart: () => void;
  closeCart: () => void;
  addItem: (product: Product, size: string, quantity?: number) => void;
  updateQuantity: (key: string, quantity: number) => void;
  removeItem: (key: string) => void;
  clearCart: () => void;
};

const limitNotice = "此規格庫存不足，已保留原數量。";

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      isOpen: false,
      hydrated: false,
      notice: "",
      setHydrated: () => set({ hydrated: true }),
      openCart: () => set({ isOpen: true }),
      closeCart: () => set({ isOpen: false, notice: "" }),
      addItem: (product, size, quantity = 1) =>
        set((state) => {
          const items = addVariant(state.items, product, size, quantity);
          return { items: items ?? state.items, isOpen: true, notice: items ? "" : limitNotice };
        }),
      updateQuantity: (key, quantity) =>
        set((state) => {
          const current = state.items.find((item) => item.key === key);
          if (!current || !Number.isInteger(quantity) || quantity > current.stock) return { notice: limitNotice };
          return {
            notice: "",
            items: quantity < 1 ? state.items.filter((item) => item.key !== key)
              : state.items.map((item) => item.key === key ? { ...item, quantity } : item),
          };
        }),
      removeItem: (key) => set((state) => ({ items: state.items.filter((item) => item.key !== key), notice: "" })),
      clearCart: () => set({ items: [], notice: "" }),
    }),
    {
      name: "morie-cart",
      skipHydration: true,
      storage: createJSONStorage(() => ({
        getItem: (key) => {
          try { return window.localStorage.getItem(key); } catch { return null; }
        },
        setItem: (key, value) => {
          try { window.localStorage.setItem(key, value); } catch { /* Session-only bag. */ }
        },
        removeItem: (key) => {
          try { window.localStorage.removeItem(key); } catch { /* Storage disabled. */ }
        },
      })),
      partialize: (state) => ({ items: state.items.map(({slug, size, quantity}) => ({slug, size, quantity})) }),
      merge: (persisted, state) => {
        const { items, adjusted } = restoreBag((persisted as { items?: unknown })?.items, products);
        return { ...state, items, notice: adjusted ? "已依目前庫存更新購物袋。" : "" };
      },
      onRehydrateStorage: (current) => () => current.setHydrated(),
    },
  ),
);
