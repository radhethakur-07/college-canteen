import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const backendDir = path.join(rootDir, "backend");

const errors = [];

function walkFiles(dir, result = []) {
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "tests") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, result);
    else result.push(full);
  }
  return result;
}

const allFiles = walkFiles(rootDir);

// 1. Zero TypeScript / TSX / JSX files anywhere
const forbiddenExts = [".ts", ".tsx", ".jsx"];
for (const f of allFiles) {
  if (forbiddenExts.includes(path.extname(f).toLowerCase())) {
    errors.push(`Forbidden non-JS/HTML/CSS extension found: ${path.relative(rootDir, f)}`);
  }
}

// 2. Check all frontend JS files for HTML markup, forbidden secrets, and valid JS syntax
const frontendJsFiles = allFiles.filter(
  (f) =>
    f.startsWith(path.join(frontendDir, "js")) &&
    !f.includes(`${path.sep}vendor${path.sep}`) &&
    f.endsWith(".js")
);

const htmlMarkupPattern = /<\/?[a-z][a-z0-9-]*(\s[^>]*)?>/i;
const domHtmlMethodPattern = /\.(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write\b/;
const secretPattern =
  /(SUPABASE_SERVICE_ROLE_KEY|BREVO_API_KEY|RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET|ADMIN_BOOTSTRAP_SECRET|OTP_PEPPER|xkeysib-)/i;

for (const f of frontendJsFiles) {
  const rel = path.relative(rootDir, f);
  const content = fs.readFileSync(f, "utf8");

  if (domHtmlMethodPattern.test(content)) {
    errors.push(`HTML DOM injection API used in ${rel}`);
  }

  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    const stringMatches = line.match(/(["'`])(?:\\.|(?!\1).)*\1/g) || [];
    for (const strLit of stringMatches) {
      if (htmlMarkupPattern.test(strLit)) {
        errors.push(`HTML markup found inside JS string literal in ${rel}:${idx + 1}: ${strLit}`);
      }
    }
  });

  if (secretPattern.test(content) && !rel.endsWith("config.js")) {
    errors.push(`Potential server secret reference in frontend JS ${rel}`);
  }

  try {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  } catch (err) {
    errors.push(`Syntax error in ${rel}: ${err.stderr?.toString() || err.message}`);
  }
}

// 3. Check all backend JS files for valid Node ES module syntax
const backendJsFiles = allFiles.filter(
  (f) => f.startsWith(backendDir) && f.endsWith(".js")
);
for (const f of backendJsFiles) {
  const rel = path.relative(rootDir, f);
  try {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  } catch (err) {
    errors.push(`Syntax error in backend file ${rel}: ${err.stderr?.toString() || err.message}`);
  }
}

// 4. Verify all frontend HTML pages, local links, and no public Admin registration link
const htmlFiles = allFiles.filter(
  (f) => f.startsWith(frontendDir) && path.extname(f).toLowerCase() === ".html"
);
const requiredPages = [
  "index.html",
  "login.html",
  "register.html",
  "student-dashboard.html",
  "teacher-dashboard.html",
  "food-details.html",
  "cart.html",
  "checkout.html",
  "receipt.html",
  "order-tracking.html",
  "order-history.html",
  "admin-dashboard.html",
  "admin-users.html",
  "admin-menu.html",
  "admin-orders.html",
];

for (const reqPage of requiredPages) {
  if (!fs.existsSync(path.join(frontendDir, reqPage))) {
    errors.push(`Missing required frontend HTML page: frontend/${reqPage}`);
  }
}

for (const f of htmlFiles) {
  const rel = path.relative(rootDir, f);
  const html = fs.readFileSync(f, "utf8");

  if (/role=admin|admin registration|register as admin/i.test(html)) {
    errors.push(`Public admin registration reference detected in ${rel}`);
  }

  const assetRefs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const ref of assetRefs) {
    if (
      ref.startsWith("http://") ||
      ref.startsWith("https://") ||
      ref.startsWith("#") ||
      ref.startsWith("mailto:")
    ) {
      continue;
    }
    const cleanRef = ref.split("?")[0].split("#")[0];
    if (!cleanRef) continue;
    const targetPath = path.resolve(frontendDir, cleanRef);
    if (!fs.existsSync(targetPath)) {
      errors.push(`Broken local asset/page link in ${rel}: "${ref}"`);
    }
  }
}

// 5. Verify SQL migration completeness inside backend/supabase/migrations
const sqlText = allFiles
  .filter((f) => f.startsWith(path.join(backendDir, "supabase", "migrations")) && f.endsWith(".sql"))
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");

const expectedSqlSymbols = [
  "public.profiles",
  "public.food_categories",
  "public.food_items",
  "public.carts",
  "public.cart_items",
  "public.orders",
  "public.order_items",
  "public.payments",
  "public.order_status_history",
  "public.otp_verifications",
  "public.admin_audit_logs",
  "public.order_token_seq",
  "public.create_order_atomic",
  "public.confirm_razorpay_order",
  "public.mark_razorpay_order_failed",
  "public.get_admin_dashboard_metrics",
  "ENABLE ROW LEVEL SECURITY",
  "food-images",
];

for (const sym of expectedSqlSymbols) {
  if (!sqlText.includes(sym)) {
    errors.push(`Missing expected SQL schema/security object: ${sym}`);
  }
}

for (const m of sqlText.matchAll(/'(assets\/images\/[^']+)'/g)) {
  const imgPath = path.join(frontendDir, m[1]);
  if (!fs.existsSync(imgPath)) {
    errors.push(`Seed SQL references missing image file: frontend/${m[1]}`);
  }
}

console.log(
  `Checked ${htmlFiles.length} HTML files, ${frontendJsFiles.length} frontend JS modules, ${backendJsFiles.length} backend JS modules.`
);
if (errors.length > 0) {
  console.error("STATIC VERIFICATION FAILED:\n - " + errors.join("\n - "));
  process.exit(1);
}
console.log(
  "STATIC VERIFICATION PASSED: 0 errors, 0 HTML-in-JS violations, 0 broken links, 0 TypeScript files."
);
