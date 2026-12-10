-- ============================================================================
-- Migration 003: Seed Categories, Initial Food Items & Storage Bucket Policies
-- ============================================================================

-- Seed Food Categories
INSERT INTO public.food_categories (name, slug, description, display_order)
VALUES
  ('Breakfast', 'breakfast', 'Fresh morning plates, dosas, poha, and quick breakfast classics.', 1),
  ('Snacks', 'snacks', 'Crispy samosas, vada pav, and savory break-time bites.', 2),
  ('Fast Food', 'fast-food', 'Grilled kathi rolls, burgers, and hot toasted sandwiches.', 3),
  ('Beverages', 'beverages', 'Cold coffee frappes, masala chai, and chilled mango lassi.', 4),
  ('Meals', 'meals', 'Filling campus thalis, chole bhature, and hearty lunch combos.', 5),
  ('Desserts', 'desserts', 'Warm gulab jamun and sweet campus treats.', 6)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    description = EXCLUDED.description,
    display_order = EXCLUDED.display_order;

-- Seed Food Items (referencing assets/images/ local food photography)
INSERT INTO public.food_items (
  name,
  description,
  category_id,
  price,
  image_url,
  prep_time_minutes,
  is_veg,
  is_featured,
  is_available
)
SELECT v.name, v.description, c.id, v.price, v.image_url, v.prep_time_minutes, v.is_veg, v.is_featured, v.is_available
FROM (
  VALUES
    (
      'Crispy Masala Dosa',
      'Golden fermented crepe stuffed with spiced potato masala, served with fresh coconut chutney and hot sambar.',
      'breakfast',
      65.00,
      'assets/images/food-masala-dosa.jpg',
      8,
      true,
      true,
      true
    ),
    (
      'Kanda Poha & Cutting Chai',
      'Light flattened rice tempered with mustard seeds, onions, peanuts, and sev, paired with hot cardamom masala chai.',
      'breakfast',
      40.00,
      'assets/images/food-poha-chai.jpg',
      5,
      true,
      false,
      true
    ),
    (
      'Mumbai Vada Pav (2 Pcs)',
      'Buttered soft ladi pav stuffed with golden spiced batata vada, green mint chutney, dry garlic chutney, and fried chili.',
      'snacks',
      35.00,
      'assets/images/food-vada-pav.jpg',
      4,
      true,
      true,
      true
    ),
    (
      'Punjabi Samosa Platter (2 Pcs)',
      'Flaky spiced potato and green pea samosas served hot with tangy tamarind and fresh mint-coriander chutneys.',
      'snacks',
      30.00,
      'assets/images/food-samosa-platter.jpg',
      4,
      true,
      false,
      true
    ),
    (
      'Paneer Tikka Kathi Roll',
      'Char-grilled paneer tikka cubes, crisp pickled onions, and mint yogurt wrapped inside a flaky laccha paratha.',
      'fast-food',
      95.00,
      'assets/images/food-paneer-roll.jpg',
      10,
      true,
      true,
      true
    ),
    (
      'Crispy Veg Cheese Burger',
      'Herb-crusted vegetable patty with melted cheddar, crisp lettuce, and tomato on a toasted brioche bun with potato wedges.',
      'fast-food',
      85.00,
      'assets/images/food-veg-burger.jpg',
      9,
      true,
      false,
      true
    ),
    (
      'Campus Cold Coffee Frappe',
      'Chilled espresso blended with creamy milk, cane sugar, and dusted with dark cocoa.',
      'beverages',
      55.00,
      'assets/images/food-cold-coffee.jpg',
      4,
      true,
      true,
      true
    ),
    (
      'Alphonso Mango Lassi',
      'Thick churned yogurt smoothie blended with ripe Alphonso mango pulp, topped with saffron and chopped pistachios.',
      'beverages',
      60.00,
      'assets/images/food-mango-lassi.jpg',
      4,
      true,
      false,
      true
    ),
    (
      'College Special Veg Thali',
      'Balanced campus lunch featuring dal tadka, paneer butter masala, jeera rice, 2 butter rotis, boondi raita, and salad.',
      'meals',
      130.00,
      'assets/images/food-veg-thali.jpg',
      12,
      true,
      true,
      true
    ),
    (
      'Amritsari Chole Bhature',
      'Two puffed golden bhature served with slow-simmered spiced chickpeas, pickled pink onions, and lime.',
      'meals',
      105.00,
      'assets/images/food-chole-bhature.jpg',
      10,
      true,
      false,
      true
    ),
    (
      'Warm Saffron Gulab Jamun (3 Pcs)',
      'Melt-in-mouth khoya dumplings soaked in warm cardamom-rose syrup, finished with slivered pistachios.',
      'desserts',
      50.00,
      'assets/images/food-gulab-jamun.jpg',
      3,
      true,
      true,
      true
    )
) AS v(name, description, category_slug, price, image_url, prep_time_minutes, is_veg, is_featured, is_available)
JOIN public.food_categories c ON c.slug = v.category_slug
WHERE NOT EXISTS (
  SELECT 1 FROM public.food_items fi WHERE lower(fi.name) = lower(v.name)
);

-- ----------------------------------------------------------------------------
-- Supabase Storage Bucket & Policies for Admin Food Image Uploads
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'food-images',
  'food-images',
  true,
  5242880,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "Public read access for food images"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'food-images');

CREATE POLICY "Admin upload access for food images"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'food-images' AND public.is_admin());

CREATE POLICY "Admin update access for food images"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'food-images' AND public.is_admin())
  WITH CHECK (bucket_id = 'food-images' AND public.is_admin());

CREATE POLICY "Admin delete access for food images"
  ON storage.objects FOR DELETE
  USING (bucket_id = 'food-images' AND public.is_admin());
