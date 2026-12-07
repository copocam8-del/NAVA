"use client";

import { Check, Plus, ShoppingCart } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { addToCart, CART_KEY, cartCount, parseCart, type CartLine } from "@/lib/cart";

/**
 * Carrito en el localStorage del subdominio (cada barbería el suyo). Si el navegador no
 * deja guardar (modo privado, bloqueado), el carrito simplemente queda vacío.
 */
const EVENT = "cleo-cart";

function read(): string | null {
  try {
    return window.localStorage.getItem(CART_KEY);
  } catch {
    return null;
  }
}

let cachedRaw: string | null | undefined;
let cachedCart: CartLine[] = [];
function snapshot(): CartLine[] {
  const raw = read();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedCart = parseCart(raw);
  }
  return cachedCart;
}
const EMPTY: CartLine[] = [];
const serverSnapshot = () => EMPTY;

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

export function writeCart(cart: CartLine[]) {
  try {
    if (cart.length === 0) window.localStorage.removeItem(CART_KEY);
    else window.localStorage.setItem(CART_KEY, JSON.stringify(cart));
  } catch {
    // sin almacenamiento: no hay carrito guardado
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useCart(): [CartLine[], (next: CartLine[]) => void] {
  const cart = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return [cart, writeCart];
}

/** Ícono del carrito con la cantidad (arriba a la derecha, como la referencia). */
export function CartButton() {
  const [cart] = useCart();
  const n = cartCount(cart);
  return (
    <Link
      href="/tienda/carrito"
      aria-label={n > 0 ? `Tu carrito: ${n} ${n === 1 ? "producto" : "productos"}` : "Tu carrito"}
      className="relative flex size-11 shrink-0 items-center justify-center rounded-full border border-[#4a4040] bg-[#1a1617]/85 backdrop-blur"
    >
      <ShoppingCart aria-hidden strokeWidth={1.5} className="size-5" />
      {n > 0 && (
        <span aria-hidden className="absolute -top-1 -right-1 flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[0.72rem] font-semibold text-primary-foreground">
          {n}
        </span>
      )}
    </Link>
  );
}

/** Botón "+" de la grilla para productos sin opciones: suma una unidad. */
export function QuickAdd({ variantId, name }: { variantId: string; name: string }) {
  const [cart, setCart] = useCart();
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(false), 1500);
    return () => clearTimeout(t);
  }, [added]);
  return (
    <button
      type="button"
      onClick={() => { setCart(addToCart(cart, variantId)); setAdded(true); }}
      aria-label={added ? `${name}: agregado al carrito` : `Agregar ${name} al carrito`}
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-[#d4b59d]/60 bg-[#2a2324]/95 text-foreground"
    >
      {added ? <Check aria-hidden strokeWidth={1.8} className="size-5" /> : <Plus aria-hidden strokeWidth={1.8} className="size-5" />}
    </button>
  );
}

/** Vacía el carrito (al llegar al pedido recién creado o al volver de pagar). */
export function ClearCart() {
  useEffect(() => { writeCart([]); }, []);
  return null;
}
