import { APP_CONFIG, isSupabaseConfigured } from "./config.js";
import { getSupabaseClient } from "./supabase.js";
import { getDashboardUrlForRole, logoutCurrentUser, requireAuthenticatedProfile } from "./auth.js";
import { addItemToCart, loadAndSyncCart } from "./cart.js";
import { cloneTemplate, formatCurrency, initSharedShell, renderIcons, showToast } from "./utils.js";

/**
 * Initializes the shared interactive menu catalog on student-dashboard.html and teacher-dashboard.html.
 */
export async function initMenuCatalog(userId) {
  const searchInput = document.getElementById("menu-search-input");
  const sortSelect = document.getElementById("menu-sort-select");
  const availableCheckbox = document.getElementById("available-only-checkbox");
  const categoryPillsWrap = document.getElementById("category-pills");
  const featuredSection = document.getElementById("featured-section");
  const featuredGrid = document.getElementById("featured-food-grid");
  const featuredCountBadge = document.getElementById("featured-count-badge");
  const allGrid = document.getElementById("all-food-grid");
  const allCountBadge = document.getElementById("all-menu-count-badge");
  const emptyState = document.getElementById("menu-empty-state");
  const resetFiltersBtn = document.getElementById("reset-menu-filters-btn");

  if (!allGrid || !isSupabaseConfigured()) return;

  // Render skeleton placeholders while loading
  const skels = document.createDocumentFragment();
  for (let i = 0; i < 4; i++) {
    skels.appendChild(cloneTemplate("tpl-skeleton-card"));
  }
  allGrid.replaceChildren(skels);

  const supabase = getSupabaseClient();
  let categories = [];
  let foodItems = [];
  let activeCategory = "all";

  async function fetchCatalog() {
    const [catRes, itemRes] = await Promise.all([
      supabase
        .from("food_categories")
        .select("*")
        .eq("is_active", true)
        .order("display_order", { ascending: true }),
      supabase
        .from("food_items")
        .select("*, food_categories(id, name, slug)")
        .eq("is_archived", false)
        .order("name", { ascending: true }),
    ]);

    if (catRes.error) throw catRes.error;
    if (itemRes.error) throw itemRes.error;

    categories = catRes.data || [];
    foodItems = itemRes.data || [];
  }

  function renderCategoryPills() {
    if (!categoryPillsWrap) return;
    const frag = document.createDocumentFragment();

    const makePill = (name, slug) => {
      const clone = cloneTemplate("tpl-category-pill");
      const btn = clone.querySelector("button");
      btn.textContent = name;
      btn.dataset.slug = slug;
      btn.setAttribute("aria-pressed", String(activeCategory === slug));
      btn.addEventListener("click", () => {
        activeCategory = slug;
        renderCategoryPills();
        renderMenuGrids();
      });
      return clone;
    };

    frag.appendChild(makePill("All", "all"));
    for (const cat of categories) {
      frag.appendChild(makePill(cat.name, cat.slug));
    }

    categoryPillsWrap.replaceChildren(frag);
  }

  function buildFoodCardNode(item) {
    const cardFrag = cloneTemplate("tpl-food-card");
    const card = cardFrag.querySelector(".food-card");
    const img = card.querySelector("[data-slot='image']");
    const detailsLink = card.querySelector("[data-slot='details-link']");
    const titleLink = card.querySelector("[data-slot='title-link']");
    const nameEl = card.querySelector("[data-slot='name']");
    const priceEl = card.querySelector("[data-slot='price']");
    const descEl = card.querySelector("[data-slot='description']");
    const catEl = card.querySelector("[data-slot='category']");
    const availEl = card.querySelector("[data-slot='availability']");
    const prepEl = card.querySelector("[data-slot='prep-time']");
    const dietEl = card.querySelector("[data-slot='diet-tag']");
    const qtyEl = card.querySelector("[data-slot='qty']");
    const decBtn = card.querySelector("[data-action='dec']");
    const incBtn = card.querySelector("[data-action='inc']");
    const addBtn = card.querySelector("[data-action='add-to-cart']");
    const addLabel = card.querySelector("[data-slot='btn-label']");

    const detailsUrl = `food-details.html?id=${encodeURIComponent(item.id)}`;
    if (detailsLink) detailsLink.href = detailsUrl;
    if (titleLink) titleLink.href = detailsUrl;

    if (img) {
      img.src = item.image_url || "assets/images/food-placeholder.svg";
      img.alt = item.name;
    }
    if (nameEl) nameEl.textContent = item.name;
    if (priceEl) priceEl.textContent = formatCurrency(item.price);
    if (descEl) descEl.textContent = item.description || "Freshly prepared in the campus kitchen.";
    if (catEl) catEl.textContent = item.food_categories?.name || "Menu";
    if (prepEl) prepEl.textContent = `~${item.prep_time_minutes || 10} mins`;
    if (dietEl) dietEl.textContent = item.is_veg === false ? "Non-Veg" : "Pure Veg";

    if (availEl) {
      availEl.textContent = item.is_available ? "Available" : "Sold Out";
      availEl.classList.add(item.is_available ? "badge-success" : "badge-danger");
    }

    let qty = 1;
    if (!item.is_available) {
      card.classList.add("food-card--soldout");
      if (decBtn) decBtn.disabled = true;
      if (incBtn) incBtn.disabled = true;
      if (addBtn) addBtn.disabled = true;
      if (addLabel) addLabel.textContent = "Sold Out";
    } else {
      decBtn?.addEventListener("click", () => {
        if (qty > 1) {
          qty -= 1;
          qtyEl.textContent = String(qty);
        }
      });
      incBtn?.addEventListener("click", () => {
        if (qty < APP_CONFIG.MAX_ITEM_QTY) {
          qty += 1;
          qtyEl.textContent = String(qty);
        }
      });
      addBtn?.addEventListener("click", async () => {
        addBtn.disabled = true;
        try {
          await addItemToCart(userId, item, qty);
          showToast("Added to Cart", `${qty} x ${item.name} added.`, "success", 2500);
          qty = 1;
          qtyEl.textContent = "1";
        } catch (err) {
          showToast("Unable to Add", err.message, "error");
        } finally {
          addBtn.disabled = false;
        }
      });
    }

    return cardFrag;
  }

  function renderMenuGrids() {
    const query = String(searchInput?.value || "").trim().toLowerCase();
    const sortBy = String(sortSelect?.value || "featured");
    const availableOnly = Boolean(availableCheckbox?.checked);

    let filtered = foodItems.filter((item) => {
      if (availableOnly && !item.is_available) return false;
      if (activeCategory !== "all" && item.food_categories?.slug !== activeCategory) return false;
      if (query) {
        const hay = `${item.name} ${item.description} ${item.food_categories?.name || ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === "newest") return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      if (sortBy === "price-asc") return Number(a.price) - Number(b.price);
      if (sortBy === "price-desc") return Number(b.price) - Number(a.price);
      if (sortBy === "prep-asc") return Number(a.prep_time_minutes || 10) - Number(b.prep_time_minutes || 10);
      if (a.is_available !== b.is_available) return a.is_available ? -1 : 1;
      if (a.is_featured !== b.is_featured) return a.is_featured ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    // Featured Section (shown when viewing All without search query)
    if (featuredSection && featuredGrid) {
      const showFeatured = activeCategory === "all" && !query;
      const featuredItems = foodItems.filter((item) => item.is_featured && (!availableOnly || item.is_available));
      if (showFeatured && featuredItems.length > 0) {
        featuredSection.hidden = false;
        const featFrag = document.createDocumentFragment();
        featuredItems.forEach((item) => featFrag.appendChild(buildFoodCardNode(item)));
        featuredGrid.replaceChildren(featFrag);
        if (featuredCountBadge) featuredCountBadge.textContent = `${featuredItems.length} items`;
        renderIcons(featuredGrid);
      } else {
        featuredSection.hidden = true;
      }
    }

    if (allCountBadge) {
      allCountBadge.textContent = `${filtered.length} item${filtered.length === 1 ? "" : "s"}`;
    }

    if (filtered.length === 0) {
      allGrid.replaceChildren();
      if (emptyState) emptyState.hidden = false;
    } else {
      if (emptyState) emptyState.hidden = true;
      const allFrag = document.createDocumentFragment();
      filtered.forEach((item) => allFrag.appendChild(buildFoodCardNode(item)));
      allGrid.replaceChildren(allFrag);
      renderIcons(allGrid);
    }
  }

  searchInput?.addEventListener("input", renderMenuGrids);
  sortSelect?.addEventListener("change", renderMenuGrids);
  availableCheckbox?.addEventListener("change", renderMenuGrids);
  resetFiltersBtn?.addEventListener("click", () => {
    activeCategory = "all";
    if (searchInput) searchInput.value = "";
    if (availableCheckbox) availableCheckbox.checked = false;
    if (sortSelect) sortSelect.value = "featured";
    renderCategoryPills();
    renderMenuGrids();
  });

  try {
    await fetchCatalog();
    renderCategoryPills();
    renderMenuGrids();

    // Realtime availability & price updates from admin catalog edits
    supabase
      .channel("menu-catalog-live")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "food_items" },
        async () => {
          await fetchCatalog();
          renderMenuGrids();
        }
      )
      .subscribe();
  } catch (err) {
    console.error("Failed to load food catalog:", err);
    allGrid.replaceChildren();
    if (emptyState) emptyState.hidden = false;
    showToast("Catalog Error", "Could not load food items from database.", "error");
  }
}

/* ============================================================================
   Dedicated Food Details Page Controller (food-details.html)
   ============================================================================ */
async function initFoodDetailsPage() {
  const detailsCard = document.getElementById("food-details-card");
  const loadingEl = document.getElementById("food-details-loading");
  const errorEl = document.getElementById("food-details-error");
  if (!detailsCard || !loadingEl) return;

  initSharedShell();

  const auth = await requireAuthenticatedProfile(["student", "teacher", "admin"]);
  if (!auth) return;

  const { user, profile } = auth;
  const dashUrl = getDashboardUrlForRole(profile.role);
  ["portal-brand-link", "nav-menu-link", "mobile-menu-link", "bottom-menu-link", "back-to-menu-link", "error-back-link"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.href = dashUrl;
  });

  document.getElementById("logout-btn")?.addEventListener("click", logoutCurrentUser);
  document.getElementById("mobile-logout-btn")?.addEventListener("click", logoutCurrentUser);
  await loadAndSyncCart(user.id);

  const params = new URLSearchParams(window.location.search);
  const foodId = params.get("id");
  if (!foodId) {
    loadingEl.hidden = true;
    if (errorEl) errorEl.hidden = false;
    return;
  }

  try {
    const supabase = getSupabaseClient();
    const { data: item, error } = await supabase
      .from("food_items")
      .select("*, food_categories(name)")
      .eq("id", foodId)
      .eq("is_archived", false)
      .maybeSingle();

    loadingEl.hidden = true;
    if (error || !item) {
      if (errorEl) errorEl.hidden = false;
      return;
    }

    document.title = `${item.name} — CampusBite College Canteen`;
    const imgEl = document.getElementById("detail-image");
    if (imgEl) {
      imgEl.src = item.image_url || "assets/images/food-placeholder.svg";
      imgEl.alt = item.name;
    }
    document.getElementById("detail-category").textContent = item.food_categories?.name || "Menu";
    document.getElementById("detail-name").textContent = item.name;
    document.getElementById("detail-description").textContent =
      item.description || "Freshly prepared at the college canteen counter.";
    document.getElementById("detail-price").textContent = formatCurrency(item.price);
    document.getElementById("detail-prep-time").textContent = `~${item.prep_time_minutes || 10} mins`;
    document.getElementById("detail-diet").textContent = item.is_veg === false ? "Non-Veg" : "Pure Veg";

    const availBadge = document.getElementById("detail-availability");
    availBadge.textContent = item.is_available ? "Available" : "Sold Out";
    availBadge.classList.remove("badge-success", "badge-danger");
    availBadge.classList.add(item.is_available ? "badge-success" : "badge-danger");

    let qty = 1;
    const qtyEl = document.getElementById("detail-qty-value");
    const decBtn = document.getElementById("detail-qty-dec");
    const incBtn = document.getElementById("detail-qty-inc");
    const addBtn = document.getElementById("detail-add-cart-btn");

    if (!item.is_available) {
      decBtn.disabled = true;
      incBtn.disabled = true;
      addBtn.disabled = true;
      addBtn.querySelector("span").textContent = "Currently Sold Out";
    } else {
      decBtn.addEventListener("click", () => {
        if (qty > 1) {
          qty -= 1;
          qtyEl.textContent = String(qty);
        }
      });
      incBtn.addEventListener("click", () => {
        if (qty < APP_CONFIG.MAX_ITEM_QTY) {
          qty += 1;
          qtyEl.textContent = String(qty);
        }
      });
      addBtn.addEventListener("click", async () => {
        addBtn.disabled = true;
        try {
          await addItemToCart(user.id, item, qty);
          showToast("Added to Cart", `${qty} x ${item.name} added to your cart.`, "success");
        } catch (err) {
          showToast("Unable to Add", err.message, "error");
        } finally {
          addBtn.disabled = false;
        }
      });
    }

    detailsCard.hidden = false;
    renderIcons(detailsCard);
  } catch (err) {
    console.error("Food details load error:", err);
    loadingEl.hidden = true;
    if (errorEl) errorEl.hidden = false;
  }
}

initFoodDetailsPage();
