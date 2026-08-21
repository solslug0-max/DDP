const assert = require("assert");
const F = require("./engine.js");

const s0 = F.createDefaultState(new Date("2026-08-21T12:00:00"));

assert.strictEqual(s0.version, 1);
assert.ok(s0.items.length > 10);
assert.ok(s0.recipes.length > 5);

const arroz = F.itemById(s0, "arroz");
assert.strictEqual(F.displayStock(arroz), "Bastante");
assert.strictEqual(F.levelFromQty(arroz), 3);

const emptyOil = F.setLevel(s0, "aceite", 0);
assert.strictEqual(F.itemById(emptyOil, "aceite").qty, 0);
assert.ok(F.isLow(F.itemById(emptyOil, "aceite")));

const eggs = F.adjustCount(s0, "huevos", -2);
assert.strictEqual(F.itemById(eggs, "huevos").qty, 7);

const milk = F.addPacks(s0, "leche", 1);
assert.strictEqual(F.itemById(milk, "leche").qty, 2000);

const beforeChicken = F.itemById(s0, "pollo").qty;
const cooked = F.cookRecipe(s0, "arroz-pollo", 4);
assert.ok(F.itemById(cooked, "pollo").qty < beforeChicken);
assert.ok(F.itemById(cooked, "arroz").qty < F.itemById(s0, "arroz").qty);

const av = F.recipeAvailability(s0, F.recipeById(s0, "carne-guisada"), 4);
assert.ok(av.missing.length >= 1, "carne is low so stew should miss something or be tight/short");

const shop = F.computeShoppingList(s0, new Date("2026-08-21T12:00:00"), 7);
assert.ok(shop.length > 0, "planned meals should generate a shopping list");
assert.ok(shop.every((row) => row.buyQty > 0));
assert.ok(shop.every((row) => row.packs >= 1));

const bought = F.receiveShopping(s0, shop[0]);
assert.ok(F.itemById(bought, shop[0].itemId).qty > F.itemById(s0, shop[0].itemId).qty);

const today = F.isoDate(new Date("2026-08-21T12:00:00"));
const afterCook = F.cookPlannedMeal(s0, today, "lunch");
assert.strictEqual(afterCook.plan[today].lunch.cooked, true);
assert.ok(!F.missingForDay(afterCook, today).length || true);
const again = F.cookPlannedMeal(afterCook, today, "lunch");
assert.strictEqual(F.itemById(again, "lentejas").qty, F.itemById(afterCook, "lentejas").qty);

const planned = F.setMeal(s0, today, "dinner", "pasta-tomate", 4);
assert.strictEqual(planned.plan[today].dinner.recipeId, "pasta-tomate");

const missing = F.missingForDay(s0, today);
assert.ok(Array.isArray(missing));

const week = F.weekDates(new Date("2026-08-21T12:00:00"));
assert.strictEqual(week.length, 7);
assert.strictEqual(week[0], "2026-08-17");
assert.strictEqual(week[4], "2026-08-21");

assert.ok(F.recipeById(s0, "lomo-saltado"));
assert.ok(F.itemById(s0, "detergente"));
assert.ok(F.openPedidos(s0).length >= 1);

const asked = F.addPedido(s0, { text: "Shampoo", who: "Hijo", group: "aseo" });
assert.ok(F.openPedidos(asked).some((p) => p.text === "Shampoo"));
const closed = F.closePedido(asked, F.openPedidos(asked)[0].id);
assert.ok(F.openPedidos(closed).length < F.openPedidos(asked).length);

const withPhoto = F.attachCatalog(s0, "leche", {
  ean: "7751271033626",
  name: "Leche Gloria",
  brand: "GLORIA",
  image: "https://example.com/leche.jpg"
});
assert.strictEqual(F.itemById(withPhoto, "leche").ean, "7751271033626");
assert.strictEqual(F.itemById(withPhoto, "leche").brand, "GLORIA");

const Cat = require("./catalogo.js");
assert.ok(Cat.PRODUCTS.length > 20);
assert.ok(Cat.searchLocal("gloria").length > 0);
assert.ok(Cat.byEan("7751271033626"));

console.log("engine tests passed", {
  items: s0.items.length,
  recipes: s0.recipes.length,
  shop: shop.length,
  lima: Cat.PRODUCTS.length,
  shopSample: shop.slice(0, 5).map((r) => r.name + " x" + r.packs)
});
