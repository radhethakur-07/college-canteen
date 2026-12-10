import { isSupabaseConfigured } from "./config.js";
import { getSupabaseClient } from "./supabase.js";
import { cloneTemplate, formatCurrency, initSharedShell, renderIcons } from "./utils.js";

async function loadLandingMenuPreview() {
  const grid = document.getElementById("preview-menu-grid");
  const emptyState = document.getElementById("preview-empty-state");
  const emptyMsg = document.getElementById("preview-empty-msg");
  if (!grid || !emptyState) return;

  if (!isSupabaseConfigured()) {
    emptyState.hidden = false;
    return;
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from("food_items")
      .select("id, name, description, price, image_url, is_available, is_featured, food_categories(name)")
      .eq("is_archived", false)
      .order("is_featured", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(8);

    if (error) throw error;

    if (!data || data.length === 0) {
      emptyMsg.textContent = "No canteen menu items have been published yet.";
      emptyState.hidden = false;
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of data) {
      const card = cloneTemplate("tpl-preview-dish");
      const img = card.querySelector("[data-slot='image']");
      const nameEl = card.querySelector("[data-slot='name']");
      const priceEl = card.querySelector("[data-slot='price']");
      const descEl = card.querySelector("[data-slot='description']");
      const catEl = card.querySelector("[data-slot='category']");
      const availEl = card.querySelector("[data-slot='availability']");

      if (img) {
        img.src = item.image_url || "assets/images/food-placeholder.svg";
        img.alt = item.name;
      }
      if (nameEl) nameEl.textContent = item.name;
      if (priceEl) priceEl.textContent = formatCurrency(item.price);
      if (descEl) descEl.textContent = item.description || "Freshly prepared at the campus kitchen.";
      if (catEl) catEl.textContent = item.food_categories?.name || "Menu";
      if (availEl) {
        availEl.textContent = item.is_available ? "Available" : "Sold Out";
        availEl.classList.add(item.is_available ? "badge-success" : "badge-danger");
      }
      fragment.appendChild(card);
    }

    grid.replaceChildren(fragment);
    emptyState.hidden = true;
    renderIcons(grid);
  } catch (err) {
    console.error("Landing menu preview error:", err);
    emptyMsg.textContent = "Unable to connect to Supabase menu catalog right now.";
    emptyState.hidden = false;
  }
}

initSharedShell();
loadLandingMenuPreview();
