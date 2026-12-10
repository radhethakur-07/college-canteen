import { getSupabaseClient } from "./supabase.js";
import { initAdminPageShell } from "./admin.js";
import {
  clearFormErrors,
  cloneTemplate,
  confirmAction,
  formatCurrency,
  setFieldError,
  showToast,
} from "./utils.js";

async function initAdminMenuPage() {
  const auth = await initAdminPageShell();
  if (!auth) return;

  const supabase = getSupabaseClient();
  const form = document.getElementById("food-item-form");
  const formHeading = document.getElementById("food-form-heading");
  const idInput = document.getElementById("food-id");
  const nameInput = document.getElementById("food-name");
  const catSelect = document.getElementById("food-category");
  const priceInput = document.getElementById("food-price");
  const prepInput = document.getElementById("food-prep-time");
  const descInput = document.getElementById("food-description");
  const fileInput = document.getElementById("food-image-file");
  const urlInput = document.getElementById("food-image-url");
  const previewImg = document.getElementById("food-image-preview");
  const availCheck = document.getElementById("food-is-available");
  const featCheck = document.getElementById("food-is-featured");
  const vegCheck = document.getElementById("food-is-veg");
  const saveBtn = document.getElementById("save-food-btn");
  const saveLabel = document.getElementById("save-food-btn-label");
  const cancelEditBtn = document.getElementById("cancel-edit-btn");

  const searchInput = document.getElementById("menu-admin-search");
  const filterCatSelect = document.getElementById("menu-admin-category-filter");
  const showArchivedCheck = document.getElementById("show-archived-checkbox");
  const tbody = document.getElementById("admin-menu-tbody");

  let categories = [];
  let items = [];

  function populateCategoryDropdowns() {
    catSelect.replaceChildren(new Option("Select category…", ""));
    filterCatSelect.replaceChildren(new Option("All Categories", "all"));
    for (const c of categories) {
      catSelect.appendChild(new Option(c.name, c.id));
      filterCatSelect.appendChild(new Option(c.name, c.id));
    }
  }

  function resetForm() {
    clearFormErrors(form);
    idInput.value = "";
    nameInput.value = "";
    catSelect.value = "";
    priceInput.value = "";
    prepInput.value = "10";
    descInput.value = "";
    fileInput.value = "";
    urlInput.value = "";
    previewImg.src = "assets/images/food-placeholder.svg";
    availCheck.checked = true;
    featCheck.checked = false;
    vegCheck.checked = true;
    formHeading.textContent = "Add Food Item";
    saveLabel.textContent = "Save Food Item";
    cancelEditBtn.hidden = true;
  }

  function startEditItem(item) {
    clearFormErrors(form);
    idInput.value = item.id;
    nameInput.value = item.name;
    catSelect.value = item.category_id;
    priceInput.value = String(item.price);
    prepInput.value = String(item.prep_time_minutes || 10);
    descInput.value = item.description || "";
    urlInput.value = item.image_url || "";
    previewImg.src = item.image_url || "assets/images/food-placeholder.svg";
    availCheck.checked = Boolean(item.is_available);
    featCheck.checked = Boolean(item.is_featured);
    vegCheck.checked = item.is_veg !== false;
    formHeading.textContent = `Edit: ${item.name}`;
    saveLabel.textContent = "Update Food Item";
    cancelEditBtn.hidden = false;
    nameInput.focus();
  }

  document.getElementById("new-item-reset-btn")?.addEventListener("click", resetForm);
  cancelEditBtn?.addEventListener("click", resetForm);

  urlInput?.addEventListener("input", () => {
    const v = String(urlInput.value || "").trim();
    previewImg.src = v || "assets/images/food-placeholder.svg";
  });

  // Upload image to Supabase Storage bucket "food-images" when selected
  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      showToast("Unsupported File", "Use PNG, JPG, or WEBP images only.", "error");
      fileInput.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast("File Too Large", "Maximum food image size is 5 MB.", "error");
      fileInput.value = "";
      return;
    }

    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const filePath = `menu/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    saveBtn.disabled = true;
    saveLabel.textContent = "Uploading Image…";
    try {
      const { error: uploadErr } = await supabase.storage
        .from("food-images")
        .upload(filePath, file, { upsert: false, contentType: file.type });

      if (uploadErr) throw uploadErr;

      const { data: pubData } = supabase.storage.from("food-images").getPublicUrl(filePath);
      if (pubData?.publicUrl) {
        urlInput.value = pubData.publicUrl;
        previewImg.src = pubData.publicUrl;
        showToast("Image Uploaded", "Food photo uploaded to Supabase Storage.", "success");
      }
    } catch (err) {
      showToast("Upload Error", err.message || "Could not upload image.", "error");
    } finally {
      saveBtn.disabled = false;
      saveLabel.textContent = idInput.value ? "Update Food Item" : "Save Food Item";
    }
  });

  async function fetchCatalog() {
    const [catRes, itemsRes] = await Promise.all([
      supabase.from("food_categories").select("*").order("display_order", { ascending: true }),
      supabase
        .from("food_items")
        .select("*, food_categories(name)")
        .order("is_archived", { ascending: true })
        .order("created_at", { ascending: false }),
    ]);

    if (catRes.error) throw catRes.error;
    if (itemsRes.error) throw itemsRes.error;

    categories = catRes.data || [];
    items = itemsRes.data || [];
  }

  function renderTable() {
    const q = String(searchInput?.value || "").trim().toLowerCase();
    const catId = filterCatSelect?.value || "all";
    const showArchived = Boolean(showArchivedCheck?.checked);

    const filtered = items.filter((item) => {
      if (!showArchived && item.is_archived) return false;
      if (catId !== "all" && item.category_id !== catId) return false;
      if (q && !`${item.name} ${item.description}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const frag = document.createDocumentFragment();
    for (const item of filtered) {
      const row = cloneTemplate("tpl-admin-menu-row");
      const img = row.querySelector("[data-slot='image']");
      img.src = item.image_url || "assets/images/food-placeholder.svg";
      img.alt = item.name;

      row.querySelector("[data-slot='name']").textContent = item.name;
      row.querySelector("[data-slot='meta']").textContent = `${item.prep_time_minutes || 10} mins${
        item.is_featured ? " \u2022 Featured" : ""
      }${item.is_archived ? " \u2022 Archived" : ""}`;
      row.querySelector("[data-slot='category']").textContent = item.food_categories?.name || "Menu";
      row.querySelector("[data-slot='price']").textContent = formatCurrency(item.price);

      const availBadge = row.querySelector("[data-slot='availability']");
      if (item.is_archived) {
        availBadge.textContent = "Archived";
        availBadge.classList.add("badge-neutral");
      } else {
        availBadge.textContent = item.is_available ? "Available" : "Sold Out";
        availBadge.classList.add(item.is_available ? "badge-success" : "badge-danger");
      }

      row.querySelector("[data-action='edit']").addEventListener("click", () => startEditItem(item));

      const toggleBtn = row.querySelector("[data-action='toggle-avail']");
      toggleBtn.textContent = item.is_available ? "Mark Sold Out" : "Mark Available";
      toggleBtn.disabled = item.is_archived;
      toggleBtn.addEventListener("click", async () => {
        const nextAvail = !item.is_available;
        const { error } = await supabase
          .from("food_items")
          .update({ is_available: nextAvail })
          .eq("id", item.id);
        if (error) {
          showToast("Update Failed", error.message, "error");
          return;
        }
        await fetchCatalog();
        renderTable();
        showToast("Availability Updated", `${item.name} is now ${nextAvail ? "Available" : "Sold Out"}.`, "success");
      });

      const archiveBtn = row.querySelector("[data-action='archive']");
      archiveBtn.textContent = item.is_archived ? "Restore" : "Archive";
      archiveBtn.addEventListener("click", async () => {
        const nextArchived = !item.is_archived;
        const ok = await confirmAction({
          title: nextArchived ? `Archive ${item.name}?` : `Restore ${item.name}?`,
          message: nextArchived
            ? "Archived items are hidden from students and teachers while preserving historical receipts."
            : "Restoring makes this dish visible in the menu again.",
          confirmLabel: nextArchived ? "Archive Item" : "Restore Item",
          danger: nextArchived,
        });
        if (!ok) return;

        const { error } = await supabase
          .from("food_items")
          .update({ is_archived: nextArchived, is_available: nextArchived ? false : item.is_available })
          .eq("id", item.id);

        if (error) {
          showToast("Error", error.message, "error");
          return;
        }
        await fetchCatalog();
        renderTable();
        showToast("Catalog Updated", `${item.name} ${nextArchived ? "archived" : "restored"}.`, "success");
      });

      const deleteBtn = row.querySelector("[data-action='delete']");
      deleteBtn?.addEventListener("click", async () => {
        const ok = await confirmAction({
          title: `Permanently Delete ${item.name}?`,
          message:
            "This permanently deletes the menu item. If it appears in historical orders, use Archive instead.",
          confirmLabel: "Delete Item",
          danger: true,
        });
        if (!ok) return;

        const { error } = await supabase.from("food_items").delete().eq("id", item.id);
        if (error) {
          showToast(
            "Cannot Delete",
            error.code === "23503"
              ? "This dish is linked to existing orders. Archive it instead."
              : error.message,
            "error"
          );
          return;
        }
        await fetchCatalog();
        renderTable();
        showToast("Item Deleted", `${item.name} was permanently deleted.`, "success");
      });

      frag.appendChild(row);
    }
    tbody.replaceChildren(frag);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearFormErrors(form);

    const name = String(nameInput.value || "").trim();
    const categoryId = catSelect.value;
    const price = Number(priceInput.value);
    const prepTime = Number(prepInput.value || 10);
    const description = String(descInput.value || "").trim();
    const imageUrl = String(urlInput.value || "").trim();

    let invalid = false;
    if (name.length < 2) {
      setFieldError(nameInput, "Food name is required.");
      invalid = true;
    }
    if (!categoryId) {
      setFieldError(catSelect, "Select a category.");
      invalid = true;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setFieldError(priceInput, "Enter a valid positive price.");
      invalid = true;
    }
    if (!imageUrl) {
      setFieldError(urlInput, "Upload an image or provide an image URL.");
      invalid = true;
    }
    if (invalid) return;

    const payload = {
      name,
      category_id: categoryId,
      price: Math.round(price * 100) / 100,
      prep_time_minutes: Math.max(1, Math.min(120, Math.round(prepTime))),
      description,
      image_url: imageUrl,
      is_available: availCheck.checked,
      is_featured: featCheck.checked,
      is_veg: vegCheck.checked,
    };

    saveBtn.disabled = true;
    try {
      if (idInput.value) {
        const { error } = await supabase.from("food_items").update(payload).eq("id", idInput.value);
        if (error) throw error;
        showToast("Item Updated", `${name} updated across all menus.`, "success");
      } else {
        const { error } = await supabase.from("food_items").insert(payload);
        if (error) throw error;
        showToast("Item Added", `${name} added to live menu.`, "success");
      }
      resetForm();
      await fetchCatalog();
      renderTable();
    } catch (err) {
      showToast("Save Error", err.message || "Could not save food item.", "error");
    } finally {
      saveBtn.disabled = false;
    }
  });

  try {
    await fetchCatalog();
    populateCategoryDropdowns();
    renderTable();
  } catch (err) {
    showToast("Catalog Error", err.message || "Could not load catalog.", "error");
  }

  searchInput?.addEventListener("input", renderTable);
  filterCatSelect?.addEventListener("change", renderTable);
  showArchivedCheck?.addEventListener("change", renderTable);
}

initAdminMenuPage();
