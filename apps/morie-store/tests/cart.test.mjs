import { test } from "node:test"
import assert from "node:assert/strict"
import { products } from "../src/data/products.ts"
import { brand } from "../src/data/brand.ts"
import { addVariant, restoreBag, orderTotals } from "../src/store/cart-rules.ts"

const [gel, toner] = products
const small = addVariant([], gel, "100 mL", 1)
const large = addVariant(small, gel, "200 mL", 2)

test("a variant has its own price, count and upper limit", () => {
  assert.equal(large.length, 2)
  assert.deepEqual(large.map(x => x.price * x.quantity), [1180, 3560])
  assert.equal(addVariant(large, gel, "200 mL", 1), null)
  assert.equal(addVariant(large, gel, "100 mL", 1)[0].quantity, 2)
  assert.equal(large[0].quantity, 1)
})

test("missing, sold-out and fractional choices cannot enter the bag", () => {
  assert.equal(addVariant([], gel, "", 1), null)
  assert.equal(addVariant([], toner, "200 mL", 1), null)
  for (const invalid of [0, -1, NaN, Infinity, 1.5]) {
    assert.equal(addVariant([], gel, "100 mL", invalid), null)
  }
})

test("rehydration reprices old rows, rejects bad data and caps duplicate quantities", () => {
  const row = {slug:gel.slug, size:"100 mL", price:1, quantity:2}
  const restored = restoreBag([row, row, null, { ...row, size:"missing" }], products)
  assert.equal(restored.adjusted, true)
  assert.equal(restored.items.length, 1)
  assert.equal(restored.items[0].price, 1180)
  assert.equal(restored.items[0].quantity, 3)
  assert.deepEqual(restoreBag([], products).items, [])
})

test("home shipping, pickup and the exact promotional threshold", () => {
  const threshold = brand.shippingThreshold
  assert.equal(orderTotals([], threshold, "home").total, 0)
  assert.equal(orderTotals(small, threshold, "home").total, 1280)
  assert.equal(orderTotals(small, threshold, "store").total, 1180)
  assert.equal(orderTotals(large, threshold, "home").total, 4740)
  assert.equal(orderTotals([{...small[0], price:threshold}], threshold, "home").shipping, 0)
})
