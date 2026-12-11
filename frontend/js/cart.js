import { APP_CONFIG, isSupabaseConfigured } from "./config.js";
import { getSupabaseClient } from "./supabase.js";

const STORAGE_PREFIX = "campusbite_cart_";

function getStorageKey(userId) {
  return `${STORAGE_PREFIX}${userId || "guest"}`;
}

export function readLocalCart(userId) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((i) => i && i.food_item_id && Number.isInteger(Number(i.quantity)) && Number(i.quantity) >= 1)
      .map((i) => ({
        food_item_id: String(i.food_item_id),
        name: String(i.name || ""),
        price: Number(i.price || 0),
        image_url: String(i.image_url || "assets/images/food-placeholder.svg"),
        is_available: i.is_available !== false,
        quantity: Math.min(APP_CONFIG.MAX_ITEM_QTY, Math.max(1, Number(i.quantity))),
      }));
  } catch {
    return [];
  }
}

export function writeLocalCart(userId, items) {
  try {
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(items));
  } catch (err) {
    console.warn("Unable to write local cart:", err);
  }
}

export function getCartTotalQuantity(items) {
  return items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
}

export function calculateCartSubtotal(items) {
  const total = items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
  return Math.round(total * 100) / 100;
}

export function updateHeaderCartBadge(itemsOrCount) {
  const count = Array.isArray(itemsOrCount) ? getCartTotalQuantity(itemsOrCount) : Number(itemsOrCount || 0);
  const badge = document.getElementById("header-cart-count");
  if (badge) {
    const prev = Number(badge.textContent || 0);
    badge.textContent = String(count);
    if (count > prev) {
      badge.classList.add("is-bumped");
      window.setTimeout(() => badge.classList.remove("is-bumped"), 220);
    }
  }
  document.querySelectorAll("[data-cart-badge]").forEach((el) => {
    el.textContent = String(count);
    el.hidden = count <= 0;
  });
}

/**
 * Syncs persistent DB cart (carts + cart_items) and refreshes prices/availability
 * directly against food_items so stale client prices are never displayed.
 */
export async function loadAndSyncCart(userId) {
  if (!userId) return [];

  let items = readLocalCart(userId);
  if (!isSupabaseConfigured()) {
    updateHeaderCartBadge(items);
    return items;
  }

  const supabase = getSupabaseClient();

  try {
    // Ensure a carts row exists and fetch DB cart_items
    let { data: cartRow } = await supabase
      .from("carts")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();

    if (!cartRow) {
      const { data: createdCart } = await supabase
        .from("carts")
        .upsert({ user_id: userId }, { onConflict: "user_id" })
        .select("id")
        .maybeSingle();
      cartRow = createdCart;
    }

    if (cartRow?.id) {
      const { data: dbCartItems } = await supabase
        .from("cart_items")
        .select("food_item_id, quantity, food_items(id, name, price, image_url, is_available, is_archived)")
        .eq("cart_id", cartRow.id);

      if (dbCartItems && dbCartItems.length > 0) {
        items = dbCartItems
          .filter((row) => row.food_items && !row.food_items.is_archived)
          .map((row) => ({
            food_item_id: row.food_item_id,
            name: row.food_items.name,
            price: Number(row.food_items.price),
            image_url: row.food_items.image_url,
            is_available: Boolean(row.food_items.is_available),
            quantity: Math.min(APP_CONFIG.MAX_ITEM_QTY, Math.max(1, Number(row.quantity))),
          }));
        writeLocalCart(userId, items);
      } else if (items.length > 0) {
        // Hydrate fresh prices from food_items for local items
        const ids = items.map((i) => i.food_item_id);
        const { data: freshFoods } = await supabase
          .from("food_items")
          .select("id, name, price, image_url, is_available, is_archived")
          .in("id", ids);

        if (freshFoods) {
          const map = new Map(freshFoods.map((f) => [f.id, f]));
          items = items
            .filter((i) => map.has(i.food_item_id) && !map.get(i.food_item_id).is_archived)
            .map((i) => {
              const f = map.get(i.food_item_id);
              return {
                food_item_id: f.id,
                name: f.name,
                price: Number(f.price),
                image_url: f.image_url,
                is_available: Boolean(f.is_available),
                quantity: i.quantity,
              };
            });
          writeLocalCart(userId, items);
        }
      }
    }
  } catch (err) {
    console.warn("Cart DB sync fallback to local cache:", err);
  }

  updateHeaderCartBadge(items);
  return items;
}

async function syncItemToDatabase(userId, foodItemId, quantity) {
  if (!userId || !isSupabaseConfigured()) return;
  try {
    const supabase = getSupabaseClient();
    let { data: cartRow } = await supabase
      .from("carts")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();

    if (!cartRow) {
      const { data: created } = await supabase
        .from("carts")
        .upsert({ user_id: userId }, { onConflict: "user_id" })
        .select("id")
        .maybeSingle();
      cartRow = created;
    }

    if (!cartRow?.id) return;

    if (quantity <= 0) {
      await supabase
        .from("cart_items")
        .delete()
        .eq("cart_id", cartRow.id)
        .eq("food_item_id", foodItemId);
    } else {
      await supabase.from("cart_items").upsert(
        {
          cart_id: cartRow.id,
          food_item_id: foodItemId,
          quantity: Math.min(APP_CONFIG.MAX_ITEM_QTY, quantity),
        },
        { onConflict: "cart_id,food_item_id" }
      );
    }
  } catch (err) {
    console.warn("DB cart item sync warning:", err);
  }
}

export async function addItemToCart(userId, foodItem, addQty = 1) {
  if (!foodItem?.is_available) {
    throw new Error(`${foodItem?.name || "This item"} is currently sold out.`);
  }

  const items = readLocalCart(userId);
  const existing = items.find((i) => i.food_item_id === foodItem.id);
  const nextQty = Math.min(
    APP_CONFIG.MAX_ITEM_QTY,
    (existing ? existing.quantity : 0) + Math.max(1, Number(addQty || 1))
  );

  if (existing) {
    existing.quantity = nextQty;
    existing.name = foodItem.name;
    existing.price = Number(foodItem.price);
    existing.image_url = foodItem.image_url;
    existing.is_available = Boolean(foodItem.is_available);
  } else {
    items.push({
      food_item_id: foodItem.id,
      name: foodItem.name,
      price: Number(foodItem.price),
      image_url: foodItem.image_url,
      is_available: Boolean(foodItem.is_available),
      quantity: nextQty,
    });
  }

  writeLocalCart(userId, items);
  updateHeaderCartBadge(items);
  await syncItemToDatabase(userId, foodItem.id, nextQty);
  return items;
}

export async function setCartItemQuantity(userId, foodItemId, quantity) {
  let items = readLocalCart(userId);
  const clamped = Number(quantity);

  if (!Number.isFinite(clamped) || clamped <= 0) {
    items = items.filter((i) => i.food_item_id !== foodItemId);
    writeLocalCart(userId, items);
    updateHeaderCartBadge(items);
    await syncItemToDatabase(userId, foodItemId, 0);
    return items;
  }

  const targetQty = Math.min(APP_CONFIG.MAX_ITEM_QTY, Math.floor(clamped));
  const target = items.find((i) => i.food_item_id === foodItemId);
  if (target) {
    target.quantity = targetQty;
  }
  writeLocalCart(userId, items);
  updateHeaderCartBadge(items);
  await syncItemToDatabase(userId, foodItemId, targetQty);
  return items;
}

export async function clearUserCart(userId) {
  writeLocalCart(userId, []);
  updateHeaderCartBadge(0);
  if (!userId || !isSupabaseConfigured()) return;
  try {
    const supabase = getSupabaseClient();
    const { data: cartRow } = await supabase
      .from("carts")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();

    if (cartRow?.id) {
      await supabase.from("cart_items").delete().eq("cart_id", cartRow.id);
    }
  } catch (err) {
    console.warn("Clear DB cart warning:", err);
  }
}
