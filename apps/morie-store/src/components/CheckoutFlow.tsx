"use client";

import { useCopy } from "@/i18n";
import Image from "next/image";
import Link from "@/components/LocaleLink";
import { Check, ChevronLeft, LockKeyhole } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { brand } from "@/data/brand";
import { formatPrice } from "@/data/products";
import { stores } from "@/data/stores";
import { orderTotals } from "@/store/cart-rules";
import { useCartStore } from "@/store/cart-store";

export function CheckoutFlow() {
  const t = useCopy();
  const { items, clearCart, hydrated, openCart, notice } = useCartStore();
  const [delivery, setDelivery] = useState<"home" | "store">("home");
  const [store, setStore] = useState(stores[0].name);
  const [decline, setDecline] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [pending, setPending] = useState(false);
  const retryBag = useRef<HTMLButtonElement>(null);
  const doneTitle = useRef<HTMLHeadingElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const { subtotal, shipping, total } = orderTotals(items, brand.shippingThreshold, delivery);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (error) retryBag.current?.focus();
    if (receipt) doneTitle.current?.focus({ preventScroll: true });
  }, [error, receipt]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!items.length || !hydrated || pending) return;
    setPending(true);
    setError("");
    // No provider request. Let the user see the processing state and only
    // clear the particular bag they inspected when payment succeeds.
    timer.current = window.setTimeout(() => {
      setPending(false);
      if (useCartStore.getState().items !== items) {
        setError("購物袋已變更，請重新核對金額。");
      } else if (decline) {
        setError("模擬付款失敗。已保留購物袋，可返回修改或重試。");
        setDecline(false);
      } else {
        setReceipt("DEMO-" + Date.now().toString().slice(-6));
        clearCart();
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    }, 450);
  }

  if (receipt) return <div className="checkout-complete" role="status">
    <span><Check size={32} /></span>
    <p className="eyebrow">{t("ORDER DEMONSTRATION COMPLETE")}</p>
    <h1 ref={doneTitle} tabIndex={-1}>{t("謝謝你，這段購物旅程已完成。")}</h1>
    <p>{t("模擬訂單")} <strong>{receipt}</strong> · {t("已建立。本展示不會進行實際扣款或配送。")}</p>
    <Link href="/products" className="button-solid">{t("繼續探索配方")}</Link>
  </div>;

  if (!hydrated) return <div className="checkout-empty" aria-busy="true">{t("正在整理你的選擇…")}</div>;

  if (!items.length) return <div className="checkout-empty">
    <p className="eyebrow">{t("模擬結帳")}</p>
    <h1>{t("購物袋裡還沒有配方。")}</h1>
    <p>{t("挑選一件適合現在日常的產品，再回到這裡完成流程。")}</p>
    <Link href="/products" className="button-solid">{t("探索全系列")}</Link>
  </div>;

  return <form className="checkout-layout" onSubmit={submit} aria-busy={pending}>
    <div className="checkout-form">
      <Link href="/products" className="checkout-back"><ChevronLeft size={15} />{t("繼續選購")}</Link>
      <p className="eyebrow">{t("模擬結帳")}</p>
      <h1>{t("配送與付款")}</h1>
      <section>
        <div className="checkout-section-title"><span>01</span><h2>{t("聯絡資訊")}</h2></div>
        <p className="checkout-demo-note">Demo Guest · guest@example.test<br />{t("使用範例資料，不需輸入個資或付款資料。")}</p>
      </section>
      <section>
        <div className="checkout-section-title"><span>02</span><h2>{t("配送地址")}</h2></div>
        <div className="delivery-options">
          {(["home", "store"] as const).map((method) => (
            <button key={method} type="button" onClick={() => setDelivery(method)} disabled={pending}
              aria-pressed={delivery === method} className={delivery === method ? "selected" : ""}>
              <strong>{t(method === "home" ? "宅配到府" : "門市取貨")}</strong>
              <span>{t(method === "home" ? "2—3 個工作日" : "可於三間 MORIÉ 門市取件")}</span>
            </button>
          ))}
        </div>
        {delivery === "home"
          ? <p className="checkout-demo-note">{t("示範地址 · 台北市範例路 1 號")}</p>
          : <div className="form-grid"><label className="field-full"><span>{t("門市取貨")}</span>
            <select disabled={pending} value={store} onChange={(event) => setStore(event.target.value)}>
              {stores.map((location) => <option value={location.name} key={location.name}>{t(location.name)}</option>)}
            </select>
          </label></div>}
      </section>
      <section>
        <div className="checkout-section-title"><span>03</span><h2>{t("模擬付款")}</h2></div>
        <div className="payment-note"><LockKeyhole size={16} /><p>{t("點擊後僅建立前端完成畫面，不會產生實際交易。")}</p></div>
        <label className="checkout-outcome">
          <input type="checkbox" checked={decline} disabled={pending} onChange={(event) => setDecline(event.target.checked)} />
          {t("模擬一次付款失敗")}
        </label>
        {error && <div className="checkout-error" role="alert">
          <p>{t(error)}</p>
          <button ref={retryBag} type="button" className="text-link" onClick={openCart}>{t("返回購物袋")}</button>
        </div>}
      </section>
      <button type="submit" className="button-solid checkout-submit" disabled={pending}>
        {pending ? t("模擬處理中…") : t(error ? "重試模擬付款" : "完成模擬訂單 ·") + " " + formatPrice(total)}
      </button>
      <p className="checkout-disclaimer">{t("已建立。本展示不會進行實際扣款或配送。")}</p>
    </div>
    <aside className="order-summary">
      <div className="summary-content">
        <p className="eyebrow">{t("訂單摘要")}</p>
        <h2>{t("你的選擇")}</h2>
        {notice && <p className="bag-warning" role="status">{t(notice)}</p>}
        <div className="summary-items">{items.map((item) => (
          <div key={item.key}>
            <span className="summary-thumb"><Image src={item.image} alt={t(item.name)} fill sizes="76px" className="object-cover" /></span>
            <div><strong>{t(item.name)}</strong><small>{t(item.size)} · {t("· 數量")} {item.quantity}</small></div>
            <span>{formatPrice(item.price * item.quantity)}</span>
          </div>
        ))}</div>
        <dl>
          <div><dt>{t("小計")}</dt><dd>{formatPrice(subtotal)}</dd></div>
          <div><dt>{t("運費")}</dt><dd>{shipping ? formatPrice(shipping) : t("免費")}</dd></div>
          <div className="summary-total"><dt>{t("合計")}</dt><dd aria-live="polite">{formatPrice(total)}</dd></div>
        </dl>
        <p className="checkout-demo-note">{t("模擬優惠")} · {t("全台配送滿 NT$2,200 免運")}</p>
        <button type="button" className="text-link" onClick={openCart} disabled={pending}>{t("修改購物袋")}</button>
      </div>
    </aside>
  </form>;
}
