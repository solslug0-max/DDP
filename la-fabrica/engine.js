/**
 * La Fábrica — kitchen MRP engine
 *
 * Internally everything is grams, millilitres, or units.
 * The cook never sees that. She sees jars (empty → full),
 * packet counts, and “enough for N meals”.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Fabrica = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var STORAGE_KEY = "la-fabrica-v2";
  var LEVELS = [
    { id: 0, key: "empty", label: "Vacío", short: "Nada", ratio: 0 },
    { id: 1, key: "low", label: "Poco", short: "Poco", ratio: 0.22 },
    { id: 2, key: "mid", label: "Regular", short: "Bien", ratio: 0.5 },
    { id: 3, key: "good", label: "Bastante", short: "Alto", ratio: 0.78 },
    { id: 4, key: "full", label: "Lleno", short: "Lleno", ratio: 1 }
  ];

  var SLOTS = [
    { id: "breakfast", label: "Desayuno", icon: "🌅" },
    { id: "lunch", label: "Almuerzo", icon: "🍲" },
    { id: "dinner", label: "Cena", icon: "🌙" }
  ];

  var GROUPS = [
    { id: "comida", label: "Comida", icon: "🍲" },
    { id: "limpieza", label: "Limpieza", icon: "🧹" },
    { id: "aseo", label: "Aseo", icon: "🧴" },
    { id: "otros", label: "Otros", icon: "📦" }
  ];

  function uid(prefix) {
    return (prefix || "id") + "_" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  }

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function startOfDay(date) {
    var d = date ? new Date(date) : new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function isoDate(date) {
    var d = startOfDay(date);
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
  }

  function addDays(date, n) {
    var d = startOfDay(date);
    d.setDate(d.getDate() + n);
    return d;
  }

  function mondayOf(date) {
    var d = startOfDay(date);
    var day = d.getDay();
    var diff = day === 0 ? -6 : 1 - day;
    return addDays(d, diff);
  }

  function weekDates(date) {
    var mon = mondayOf(date);
    var out = [];
    for (var i = 0; i < 7; i++) out.push(isoDate(addDays(mon, i)));
    return out;
  }

  function itemById(state, id) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function recipeById(state, id) {
    for (var i = 0; i < state.recipes.length; i++) {
      if (state.recipes[i].id === id) return state.recipes[i];
    }
    return null;
  }

  function levelFromQty(item) {
    var cap = item.capacity > 0 ? item.capacity : item.packQty || 1;
    var r = item.qty / cap;
    if (r <= 0.02) return 0;
    if (r <= 0.32) return 1;
    if (r <= 0.62) return 2;
    if (r <= 0.87) return 3;
    return 4;
  }

  function qtyFromLevel(item, level) {
    var lv = LEVELS[clamp(level, 0, 4)];
    var cap = item.capacity > 0 ? item.capacity : item.packQty || 1;
    return round1(cap * lv.ratio);
  }

  function packCount(item) {
    var p = item.packQty || 1;
    return round1(item.qty / p);
  }

  function formatQty(qty, unit) {
    if (unit === "g" && qty >= 1000) return round1(qty / 1000) + " kg";
    if (unit === "ml" && qty >= 1000) return round1(qty / 1000) + " L";
    if (unit === "ud") return String(Math.round(qty));
    return Math.round(qty) + " " + unit;
  }

  function countLabel(n, label) {
    if (!label) return "";
    if (Math.abs(n - 1) > 0.05) return label;
    var map = {
      paquetes: "paquete",
      latas: "lata",
      bricks: "brick",
      vasitos: "vasito",
      unidades: "unidad",
      huevos: "huevo",
      rebanadas: "rebanada",
      dientes: "diente"
    };
    return map[label] || label;
  }

  function displayStock(item) {
    if (item.kind === "count") {
      var n = Math.round(item.qty);
      return n + " " + countLabel(n, item.packLabel || item.unit);
    }
    if (item.kind === "pack") {
      var n = packCount(item);
      var label = item.packLabel || "paquetes";
      return n + " " + countLabel(n, label);
    }
    return LEVELS[levelFromQty(item)].label;
  }

  function isLow(item) {
    return item.qty <= (item.minQty || 0) + 0.0001;
  }

  function coverageMeals(item, dailyUse) {
    if (!dailyUse || dailyUse <= 0) return null;
    return Math.floor(item.qty / dailyUse);
  }

  function scaleIngredients(recipe, servings) {
    var factor = (servings || recipe.servings) / (recipe.servings || 1);
    return recipe.ingredients.map(function (ing) {
      return { itemId: ing.itemId, qty: round1(ing.qty * factor) };
    });
  }

  function needsForPlan(state, fromDate, days) {
    var needed = {};
    var from = startOfDay(fromDate);
    var people = (state.settings && state.settings.people) || 4;
    for (var d = 0; d < days; d++) {
      var key = isoDate(addDays(from, d));
      var day = (state.plan && state.plan[key]) || {};
      SLOTS.forEach(function (slot) {
        var entry = day[slot.id];
        if (!entry || !entry.recipeId) return;
        var recipe = recipeById(state, entry.recipeId);
        if (!recipe) return;
        var servings = entry.servings || people;
        scaleIngredients(recipe, servings).forEach(function (ing) {
          needed[ing.itemId] = (needed[ing.itemId] || 0) + ing.qty;
        });
      });
    }
    return needed;
  }

  function dailyUseFromPlan(state, itemId, fromDate, days) {
    var needed = needsForPlan(state, fromDate, days);
    return (needed[itemId] || 0) / days;
  }

  function recipeAvailability(state, recipe, servings) {
    var people = servings || (state.settings && state.settings.people) || recipe.servings;
    var ings = scaleIngredients(recipe, people);
    var missing = [];
    var low = [];
    ings.forEach(function (ing) {
      var item = itemById(state, ing.itemId);
      if (!item) {
        missing.push({ itemId: ing.itemId, need: ing.qty, have: 0 });
        return;
      }
      if (item.qty + 0.0001 < ing.qty) {
        missing.push({ itemId: item.id, name: item.name, need: ing.qty, have: item.qty, unit: item.unit });
      } else if (item.qty - ing.qty <= (item.minQty || 0)) {
        low.push({ itemId: item.id, name: item.name });
      }
    });
    var status = "ok";
    if (missing.length) status = missing.length >= 3 ? "no" : "short";
    else if (low.length) status = "tight";
    return { status: status, missing: missing, low: low, ingredients: ings };
  }

  function computeShoppingList(state, fromDate, days) {
    var needed = needsForPlan(state, fromDate, days || 7);
    var rows = [];
    state.items.forEach(function (item) {
      var need = needed[item.id] || 0;
      var safety = item.minQty || 0;
      var projected = item.qty - need;
      var buy = projected >= safety ? 0 : safety - projected;
      if (buy <= 0.0001) return;
      var packs = item.packQty > 0 ? Math.ceil(buy / item.packQty) : 1;
      var buyQty = item.packQty > 0 ? packs * item.packQty : buy;
      rows.push({
        id: "shop_" + item.id,
        itemId: item.id,
        name: item.name,
        aisle: item.aisle,
        emoji: item.emoji,
        kind: item.kind,
        unit: item.unit,
        packLabel: item.packLabel,
        packQty: item.packQty,
        packs: packs,
        buyQty: buyQty,
        reason: need > item.qty ? "menu" : "stock"
      });
    });
    var aisleOrder = ["verduras", "carne", "lacteos", "panaderia", "abarrotes", "especias", "limpieza", "otros"];
    rows.sort(function (a, b) {
      var ia = aisleOrder.indexOf(a.aisle);
      var ib = aisleOrder.indexOf(b.aisle);
      if (ia < 0) ia = 99;
      if (ib < 0) ib = 99;
      if (ia !== ib) return ia - ib;
      return a.name.localeCompare(b.name, "es");
    });
    return rows;
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function setItemQty(state, itemId, qty) {
    var next = cloneState(state);
    var item = itemById(next, itemId);
    if (!item) return next;
    item.qty = round1(Math.max(0, qty));
    item.updatedAt = new Date().toISOString();
    return next;
  }

  function setLevel(state, itemId, level) {
    var item = itemById(state, itemId);
    if (!item) return cloneState(state);
    return setItemQty(state, itemId, qtyFromLevel(item, level));
  }

  function addPacks(state, itemId, n) {
    var item = itemById(state, itemId);
    if (!item) return cloneState(state);
    var add = (item.packQty || 1) * n;
    return setItemQty(state, itemId, item.qty + add);
  }

  function adjustCount(state, itemId, delta) {
    var item = itemById(state, itemId);
    if (!item) return cloneState(state);
    return setItemQty(state, itemId, item.qty + delta);
  }

  function cookRecipe(state, recipeId, servings) {
    var next = cloneState(state);
    var recipe = recipeById(next, recipeId);
    if (!recipe) return next;
    var people = servings || next.settings.people || recipe.servings;
    scaleIngredients(recipe, people).forEach(function (ing) {
      var item = itemById(next, ing.itemId);
      if (!item) return;
      item.qty = round1(Math.max(0, item.qty - ing.qty));
      item.updatedAt = new Date().toISOString();
    });
    next.history = next.history || [];
    next.history.unshift({
      id: uid("h"),
      type: "cook",
      recipeId: recipeId,
      name: recipe.name,
      at: new Date().toISOString()
    });
    return next;
  }

  function receiveShopping(state, row) {
    var item = itemById(state, row.itemId);
    if (!item) return cloneState(state);
    return setItemQty(state, row.itemId, item.qty + (row.buyQty || row.packQty || 0));
  }

  function setMeal(state, dateKey, slotId, recipeId, servings) {
    var next = cloneState(state);
    next.plan = next.plan || {};
    next.plan[dateKey] = next.plan[dateKey] || {};
    if (!recipeId) {
      delete next.plan[dateKey][slotId];
    } else {
      next.plan[dateKey][slotId] = {
        recipeId: recipeId,
        servings: servings || next.settings.people,
        cooked: false
      };
    }
    return next;
  }

  function markCooked(state, dateKey, slotId) {
    var next = cloneState(state);
    if (!next.plan || !next.plan[dateKey] || !next.plan[dateKey][slotId]) return next;
    next.plan[dateKey][slotId].cooked = true;
    return next;
  }

  function cookPlannedMeal(state, dateKey, slotId) {
    var day = state.plan && state.plan[dateKey];
    var entry = day && day[slotId];
    if (!entry || !entry.recipeId || entry.cooked) return cloneState(state);
    var next = cookRecipe(state, entry.recipeId, entry.servings);
    return markCooked(next, dateKey, slotId);
  }

  function addPedido(state, patch) {
    var next = cloneState(state);
    next.pedidos = next.pedidos || [];
    next.pedidos.unshift({
      id: patch.id || uid("ped"),
      text: (patch.text || "").trim(),
      who: patch.who || "Casa",
      group: patch.group || "otros",
      status: "open",
      at: new Date().toISOString()
    });
    return next;
  }

  function closePedido(state, id) {
    var next = cloneState(state);
    var list = next.pedidos || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        list[i].status = "done";
        list[i].doneAt = new Date().toISOString();
      }
    }
    return next;
  }

  function openPedidos(state) {
    return (state.pedidos || []).filter(function (p) { return p.status === "open"; });
  }

  function attachCatalog(state, itemId, product) {
    var next = cloneState(state);
    var item = itemById(next, itemId);
    if (!item || !product) return next;
    item.image = product.image || item.image;
    item.ean = product.ean || item.ean;
    item.brand = product.brand || item.brand;
    item.catalogName = product.name || item.catalogName;
    item.updatedAt = new Date().toISOString();
    return next;
  }

  function upsertItem(state, patch) {
    var next = cloneState(state);
    if (patch.id) {
      var existing = itemById(next, patch.id);
      if (existing) {
        Object.keys(patch).forEach(function (k) {
          existing[k] = patch[k];
        });
        existing.updatedAt = new Date().toISOString();
        return next;
      }
    }
    next.items.push({
      id: patch.id || uid("it"),
      name: patch.name || "Nuevo",
      emoji: patch.emoji || "🧺",
      category: patch.category || "despensa",
      aisle: patch.aisle || "abarrotes",
      kind: patch.kind || "level",
      unit: patch.unit || "g",
      packQty: patch.packQty || 1,
      packLabel: patch.packLabel || "",
      qty: patch.qty || 0,
      capacity: patch.capacity || patch.packQty || 1,
      minQty: patch.minQty || 0,
      image: patch.image || "",
      ean: patch.ean || "",
      brand: patch.brand || "",
      updatedAt: new Date().toISOString()
    });
    return next;
  }

  function loadState(storage) {
    var store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return createDefaultState();
    try {
      var raw = store.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1) return createDefaultState();
      return parsed;
    } catch (e) {
      return createDefaultState();
    }
  }

  function saveState(state, storage) {
    var store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return;
    store.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function item(partial) {
    return Object.assign(
      {
        kind: "level",
        unit: "g",
        packQty: 1,
        packLabel: "",
        qty: 0,
        capacity: 1,
        minQty: 0,
        aisle: "abarrotes",
        category: "despensa"
      },
      partial
    );
  }

  function createDefaultState(now) {
    var today = startOfDay(now);
    var people = 4;

    var items = [
      item({ id: "arroz", name: "Arroz", emoji: "🍚", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 1000, packLabel: "kilo", capacity: 2000, minQty: 400, qty: 1400 }),
      item({ id: "aceite", name: "Aceite", emoji: "🫒", category: "despensa", aisle: "abarrotes", kind: "level", unit: "ml", packQty: 1000, packLabel: "botella", capacity: 1000, minQty: 200, qty: 450 }),
      item({ id: "sal", name: "Sal", emoji: "🧂", category: "especias", aisle: "especias", kind: "level", unit: "g", packQty: 500, packLabel: "paquete", capacity: 500, minQty: 80, qty: 350 }),
      item({ id: "azucar", name: "Azúcar", emoji: "🍬", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 1000, packLabel: "kilo", capacity: 1000, minQty: 200, qty: 600 }),
      item({ id: "harina", name: "Harina", emoji: "🌾", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 1000, packLabel: "kilo", capacity: 1000, minQty: 200, qty: 250 }),
      item({ id: "pasta", name: "Pasta", emoji: "🍝", category: "despensa", aisle: "abarrotes", kind: "pack", unit: "g", packQty: 500, packLabel: "paquetes", capacity: 1500, minQty: 500, qty: 500 }),
      item({ id: "lentejas", name: "Lentejas", emoji: "🟤", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 500, packLabel: "paquete", capacity: 1000, minQty: 200, qty: 700 }),
      item({ id: "frijoles", name: "Frijoles", emoji: "🫘", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 500, packLabel: "paquete", capacity: 1000, minQty: 200, qty: 400 }),
      item({ id: "tomate-lata", name: "Tomate frito / lata", emoji: "🍅", category: "despensa", aisle: "abarrotes", kind: "pack", unit: "g", packQty: 400, packLabel: "latas", capacity: 1200, minQty: 400, qty: 800 }),
      item({ id: "atun", name: "Atún", emoji: "🐟", category: "despensa", aisle: "abarrotes", kind: "pack", unit: "ud", packQty: 1, packLabel: "latas", capacity: 6, minQty: 2, qty: 3 }),
      item({ id: "pan", name: "Pan", emoji: "🍞", category: "despensa", aisle: "panaderia", kind: "count", unit: "ud", packQty: 1, packLabel: "rebanadas", capacity: 16, minQty: 4, qty: 8 }),
      item({ id: "cafe", name: "Café", emoji: "☕", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 250, packLabel: "paquete", capacity: 250, minQty: 40, qty: 120 }),
      item({ id: "avena", name: "Avena", emoji: "🥣", category: "despensa", aisle: "abarrotes", kind: "level", unit: "g", packQty: 500, packLabel: "paquete", capacity: 500, minQty: 80, qty: 300 }),
      item({ id: "cebolla", name: "Cebolla", emoji: "🧅", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 10, minQty: 2, qty: 5 }),
      item({ id: "ajo", name: "Ajo", emoji: "🧄", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "dientes", capacity: 12, minQty: 3, qty: 8 }),
      item({ id: "tomate", name: "Tomate", emoji: "🍅", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 8, minQty: 2, qty: 4 }),
      item({ id: "papa", name: "Papa", emoji: "🥔", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 12, minQty: 3, qty: 6 }),
      item({ id: "zanahoria", name: "Zanahoria", emoji: "🥕", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 8, minQty: 2, qty: 3 }),
      item({ id: "pimiento", name: "Pimiento", emoji: "🫑", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 6, minQty: 1, qty: 2 }),
      item({ id: "limon", name: "Limón", emoji: "🍋", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 8, minQty: 2, qty: 4 }),
      item({ id: "platano", name: "Plátano", emoji: "🍌", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 8, minQty: 2, qty: 3 }),
      item({ id: "manzana", name: "Manzana", emoji: "🍎", category: "verduras", aisle: "verduras", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 8, minQty: 2, qty: 2 }),
      item({ id: "cilantro", name: "Cilantro / perejil", emoji: "🌿", category: "verduras", aisle: "verduras", kind: "level", unit: "ud", packQty: 1, packLabel: "manojo", capacity: 1, minQty: 0.2, qty: 0.6 }),
      item({ id: "huevos", name: "Huevos", emoji: "🥚", category: "nevera", aisle: "lacteos", kind: "count", unit: "ud", packQty: 12, packLabel: "huevos", capacity: 12, minQty: 4, qty: 9 }),
      item({ id: "leche", name: "Leche", emoji: "🥛", category: "nevera", aisle: "lacteos", kind: "pack", unit: "ml", packQty: 1000, packLabel: "bricks", capacity: 2000, minQty: 1000, qty: 1000 }),
      item({ id: "mantequilla", name: "Mantequilla", emoji: "🧈", category: "nevera", aisle: "lacteos", kind: "level", unit: "g", packQty: 250, packLabel: "barra", capacity: 250, minQty: 40, qty: 180 }),
      item({ id: "queso", name: "Queso", emoji: "🧀", category: "nevera", aisle: "lacteos", kind: "level", unit: "g", packQty: 250, packLabel: "pieza", capacity: 400, minQty: 80, qty: 220 }),
      item({ id: "yogurt", name: "Yogur", emoji: "🫙", category: "nevera", aisle: "lacteos", kind: "pack", unit: "ud", packQty: 1, packLabel: "vasitos", capacity: 8, minQty: 2, qty: 4 }),
      item({ id: "pollo", name: "Pollo", emoji: "🍗", category: "nevera", aisle: "carne", kind: "level", unit: "g", packQty: 1000, packLabel: "kilo", capacity: 1200, minQty: 300, qty: 800 }),
      item({ id: "carne", name: "Carne", emoji: "🥩", category: "congelador", aisle: "carne", kind: "level", unit: "g", packQty: 500, packLabel: "paquete", capacity: 1000, minQty: 250, qty: 200 }),
      item({ id: "comino", name: "Comino", emoji: "🫙", category: "especias", aisle: "especias", kind: "level", unit: "g", packQty: 50, packLabel: "bote", capacity: 50, minQty: 8, qty: 30 }),
      item({ id: "pimienta", name: "Pimienta", emoji: "⚫", category: "especias", aisle: "especias", kind: "level", unit: "g", packQty: 50, packLabel: "bote", capacity: 50, minQty: 8, qty: 40 }),
      item({ id: "detergente", name: "Detergente", emoji: "🧺", category: "limpieza", aisle: "limpieza", kind: "pack", unit: "ud", packQty: 1, packLabel: "bolsas", capacity: 3, minQty: 1, qty: 1 }),
      item({ id: "cloro", name: "Lejía", emoji: "🧴", category: "limpieza", aisle: "limpieza", kind: "level", unit: "ml", packQty: 1000, packLabel: "botella", capacity: 2000, minQty: 400, qty: 800 }),
      item({ id: "lavavajilla", name: "Lavavajilla", emoji: "🍽️", category: "limpieza", aisle: "limpieza", kind: "level", unit: "ml", packQty: 750, packLabel: "botella", capacity: 750, minQty: 150, qty: 400 }),
      item({ id: "papel-higienico", name: "Papel higiénico", emoji: "🧻", category: "aseo", aisle: "limpieza", kind: "pack", unit: "ud", packQty: 4, packLabel: "paquetes", capacity: 12, minQty: 4, qty: 8 }),
      item({ id: "jabon", name: "Jabón de tocador", emoji: "🧼", category: "aseo", aisle: "limpieza", kind: "count", unit: "ud", packQty: 1, packLabel: "unidades", capacity: 8, minQty: 2, qty: 3 }),
      item({ id: "shampoo", name: "Shampoo", emoji: "🧴", category: "aseo", aisle: "limpieza", kind: "level", unit: "ml", packQty: 400, packLabel: "botella", capacity: 400, minQty: 80, qty: 180 }),
      item({ id: "pasta-dental", name: "Pasta dental", emoji: "🪥", category: "aseo", aisle: "limpieza", kind: "pack", unit: "ud", packQty: 1, packLabel: "tubos", capacity: 3, minQty: 1, qty: 1 })
    ];

    var recipes = [
      {
        id: "avena",
        name: "Avena con plátano",
        emoji: "🥣",
        mealType: "breakfast",
        minutes: 10,
        servings: 4,
        ingredients: [
          { itemId: "avena", qty: 160 },
          { itemId: "leche", qty: 600 },
          { itemId: "platano", qty: 2 },
          { itemId: "azucar", qty: 20 }
        ]
      },
      {
        id: "huevos-pan",
        name: "Huevos con pan",
        emoji: "🍳",
        mealType: "breakfast",
        minutes: 15,
        servings: 4,
        ingredients: [
          { itemId: "huevos", qty: 4 },
          { itemId: "pan", qty: 4 },
          { itemId: "aceite", qty: 15 },
          { itemId: "mantequilla", qty: 20 }
        ]
      },
      {
        id: "cafe-tostadas",
        name: "Café y tostadas",
        emoji: "☕",
        mealType: "breakfast",
        minutes: 8,
        servings: 4,
        ingredients: [
          { itemId: "cafe", qty: 20 },
          { itemId: "leche", qty: 400 },
          { itemId: "pan", qty: 4 },
          { itemId: "mantequilla", qty: 30 }
        ]
      },
      {
        id: "arroz-pollo",
        name: "Arroz con pollo",
        emoji: "🍗",
        mealType: "lunch",
        minutes: 50,
        servings: 4,
        ingredients: [
          { itemId: "pollo", qty: 800 },
          { itemId: "arroz", qty: 400 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "ajo", qty: 3 },
          { itemId: "pimiento", qty: 1 },
          { itemId: "aceite", qty: 30 },
          { itemId: "comino", qty: 2 },
          { itemId: "sal", qty: 8 }
        ]
      },
      {
        id: "lentejas",
        name: "Lentejas guisadas",
        emoji: "🍲",
        mealType: "lunch",
        minutes: 55,
        servings: 4,
        ingredients: [
          { itemId: "lentejas", qty: 400 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "zanahoria", qty: 2 },
          { itemId: "papa", qty: 2 },
          { itemId: "ajo", qty: 2 },
          { itemId: "aceite", qty: 20 },
          { itemId: "sal", qty: 8 }
        ]
      },
      {
        id: "pasta-tomate",
        name: "Pasta con tomate",
        emoji: "🍝",
        mealType: "lunch",
        minutes: 25,
        servings: 4,
        ingredients: [
          { itemId: "pasta", qty: 400 },
          { itemId: "tomate-lata", qty: 400 },
          { itemId: "ajo", qty: 2 },
          { itemId: "aceite", qty: 20 },
          { itemId: "queso", qty: 40 },
          { itemId: "sal", qty: 6 }
        ]
      },
      {
        id: "frijoles-arroz",
        name: "Frijoles con arroz",
        emoji: "🫘",
        mealType: "lunch",
        minutes: 45,
        servings: 4,
        ingredients: [
          { itemId: "frijoles", qty: 350 },
          { itemId: "arroz", qty: 300 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "ajo", qty: 2 },
          { itemId: "aceite", qty: 20 },
          { itemId: "sal", qty: 6 }
        ]
      },
      {
        id: "sopa-verduras",
        name: "Sopa de verduras",
        emoji: "🥕",
        mealType: "dinner",
        minutes: 35,
        servings: 4,
        ingredients: [
          { itemId: "zanahoria", qty: 2 },
          { itemId: "papa", qty: 2 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "tomate", qty: 1 },
          { itemId: "aceite", qty: 15 },
          { itemId: "sal", qty: 6 }
        ]
      },
      {
        id: "pollo-papas",
        name: "Pollo asado con papas",
        emoji: "🥔",
        mealType: "dinner",
        minutes: 60,
        servings: 4,
        ingredients: [
          { itemId: "pollo", qty: 900 },
          { itemId: "papa", qty: 6 },
          { itemId: "aceite", qty: 25 },
          { itemId: "ajo", qty: 3 },
          { itemId: "limon", qty: 1 },
          { itemId: "sal", qty: 8 },
          { itemId: "pimienta", qty: 2 }
        ]
      },
      {
        id: "tortilla",
        name: "Tortilla de papas",
        emoji: "🟡",
        mealType: "dinner",
        minutes: 40,
        servings: 4,
        ingredients: [
          { itemId: "huevos", qty: 6 },
          { itemId: "papa", qty: 4 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "aceite", qty: 80 },
          { itemId: "sal", qty: 5 }
        ]
      },
      {
        id: "ensalada",
        name: "Ensalada de tomate",
        emoji: "🥗",
        mealType: "dinner",
        minutes: 10,
        servings: 4,
        ingredients: [
          { itemId: "tomate", qty: 4 },
          { itemId: "cebolla", qty: 0.5 },
          { itemId: "aceite", qty: 20 },
          { itemId: "limon", qty: 1 },
          { itemId: "sal", qty: 3 }
        ]
      },
      {
        id: "sandwich",
        name: "Sándwich de queso",
        emoji: "🥪",
        mealType: "dinner",
        minutes: 10,
        servings: 4,
        ingredients: [
          { itemId: "pan", qty: 8 },
          { itemId: "queso", qty: 120 },
          { itemId: "mantequilla", qty: 20 },
          { itemId: "tomate", qty: 1 }
        ]
      },
      {
        id: "carne-guisada",
        name: "Carne guisada",
        emoji: "🥩",
        mealType: "lunch",
        minutes: 70,
        servings: 4,
        ingredients: [
          { itemId: "carne", qty: 700 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "tomate", qty: 2 },
          { itemId: "papa", qty: 3 },
          { itemId: "ajo", qty: 3 },
          { itemId: "aceite", qty: 25 },
          { itemId: "arroz", qty: 300 },
          { itemId: "sal", qty: 8 }
        ]
      },
      {
        id: "yogurt-fruta",
        name: "Yogur con fruta",
        emoji: "🍓",
        mealType: "breakfast",
        minutes: 5,
        servings: 4,
        ingredients: [
          { itemId: "yogurt", qty: 4 },
          { itemId: "manzana", qty: 2 },
          { itemId: "platano", qty: 1 }
        ]
      },
      {
        id: "lomo-saltado",
        name: "Lomo saltado",
        emoji: "🥩",
        mealType: "lunch",
        minutes: 40,
        servings: 4,
        ingredients: [
          { itemId: "carne", qty: 600 },
          { itemId: "papa", qty: 6 },
          { itemId: "tomate", qty: 2 },
          { itemId: "cebolla", qty: 2 },
          { itemId: "arroz", qty: 400 },
          { itemId: "aceite", qty: 30 },
          { itemId: "sal", qty: 8 }
        ]
      },
      {
        id: "aji-gallina",
        name: "Ají de gallina",
        emoji: "🐔",
        mealType: "lunch",
        minutes: 55,
        servings: 4,
        ingredients: [
          { itemId: "pollo", qty: 800 },
          { itemId: "pan", qty: 4 },
          { itemId: "leche", qty: 300 },
          { itemId: "cebolla", qty: 1 },
          { itemId: "aceite", qty: 20 },
          { itemId: "arroz", qty: 300 },
          { itemId: "sal", qty: 8 }
        ]
      }
    ];

    var plan = {};
    function put(offset, slot, recipeId) {
      var key = isoDate(addDays(today, offset));
      plan[key] = plan[key] || {};
      plan[key][slot] = { recipeId: recipeId, servings: people };
    }
    put(0, "breakfast", "huevos-pan");
    put(0, "lunch", "lentejas");
    put(0, "dinner", "ensalada");
    put(1, "breakfast", "avena");
    put(1, "lunch", "arroz-pollo");
    put(1, "dinner", "pasta-tomate");
    put(2, "breakfast", "cafe-tostadas");
    put(2, "lunch", "frijoles-arroz");
    put(2, "dinner", "sopa-verduras");

    return {
      version: 1,
      settings: {
        cookName: "Mamá",
        people: people,
        household: ["Mamá", "Papá", "Hijo"],
        onboarded: false
      },
      items: items,
      recipes: recipes,
      plan: plan,
      shoppingChecked: {},
      pedidos: [
        { id: "ped_demo1", text: "Papel higiénico", who: "Papá", group: "aseo", status: "open", at: new Date().toISOString() },
        { id: "ped_demo2", text: "Se acaba el detergente", who: "Mamá", group: "limpieza", status: "open", at: new Date().toISOString() }
      ],
      history: [],
      createdAt: new Date().toISOString()
    };
  }

  function lowStockItems(state) {
    return state.items.filter(isLow);
  }

  function mealsForDay(state, dateKey) {
    var day = (state.plan && state.plan[dateKey]) || {};
    return SLOTS.map(function (slot) {
      var entry = day[slot.id];
      var recipe = entry && entry.recipeId ? recipeById(state, entry.recipeId) : null;
      return {
        slot: slot,
        entry: entry || null,
        recipe: recipe,
        availability: recipe ? recipeAvailability(state, recipe, entry && entry.servings) : null
      };
    });
  }

  function missingForDay(state, dateKey) {
    var seen = {};
    var list = [];
    mealsForDay(state, dateKey).forEach(function (m) {
      if (!m.availability || (m.entry && m.entry.cooked)) return;
      m.availability.missing.forEach(function (miss) {
        if (seen[miss.itemId]) return;
        seen[miss.itemId] = true;
        var it = itemById(state, miss.itemId);
        list.push(it ? it.name : miss.name || miss.itemId);
      });
    });
    return list;
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    LEVELS: LEVELS,
    SLOTS: SLOTS,
    GROUPS: GROUPS,
    uid: uid,
    isoDate: isoDate,
    addDays: addDays,
    mondayOf: mondayOf,
    weekDates: weekDates,
    startOfDay: startOfDay,
    itemById: itemById,
    recipeById: recipeById,
    levelFromQty: levelFromQty,
    qtyFromLevel: qtyFromLevel,
    packCount: packCount,
    formatQty: formatQty,
    countLabel: countLabel,
    displayStock: displayStock,
    isLow: isLow,
    coverageMeals: coverageMeals,
    scaleIngredients: scaleIngredients,
    needsForPlan: needsForPlan,
    dailyUseFromPlan: dailyUseFromPlan,
    recipeAvailability: recipeAvailability,
    computeShoppingList: computeShoppingList,
    setItemQty: setItemQty,
    setLevel: setLevel,
    addPacks: addPacks,
    adjustCount: adjustCount,
    cookRecipe: cookRecipe,
    receiveShopping: receiveShopping,
    setMeal: setMeal,
    markCooked: markCooked,
    cookPlannedMeal: cookPlannedMeal,
    upsertItem: upsertItem,
    addPedido: addPedido,
    closePedido: closePedido,
    openPedidos: openPedidos,
    attachCatalog: attachCatalog,
    loadState: loadState,
    saveState: saveState,
    createDefaultState: createDefaultState,
    lowStockItems: lowStockItems,
    mealsForDay: mealsForDay,
    missingForDay: missingForDay,
    cloneState: cloneState
  };
});
