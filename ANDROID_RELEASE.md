# CampusBite — Android APK & Automated GitHub Releases Guide

CampusBite includes a native Android WebView wrapper (`android/`) that packages the live production frontend hosted on Vercel (`https://college-canteen-frontend-beta.vercel.app`) as an installable Android application without duplicating frontend code or altering backend/database/payment services.

---

## 1. Android Application Architecture & Features

- **Application Name:** `CampusBite`
- **Package ID (`applicationId`):** `com.radhethakur.campusbite`
- **Hosted Web App URL (`BuildConfig.APP_URL`):** `https://college-canteen-frontend-beta.vercel.app`
- **Minimum / Target SDK:** Android 7.0 (`minSdk 24`) to Android 15 (`targetSdk 35`)

### Native & WebView Capabilities
- **Splash Screen & Launcher Icon:** Uses Android 12+ `androidx.core:core-splashscreen` (`Theme.CampusBite.Splash`) paired with Saffron Kitchen adaptive vector icons (`mipmap-anydpi-v26`) and legacy PNG mipmap fallbacks (`mipmap-mdpi` through `xxxhdpi`).
- **Back Navigation:** `OnBackPressedCallback` steps back inside open checkout verification dialogs or WebView navigation history before showing a 2-second `"Press back again to exit CampusBite"` prompt on root screens.
- **Loading & Network Handling:** Determinate progress bar, branded initial loading overlay, pull-to-refresh (`SwipeRefreshLayout`, locked while checkout dialogs are open), `ConnectivityManager.NetworkCallback` observer, and a dedicated native Offline / Connection Error view with **Retry Connection** and **Network Settings** buttons.
- **Razorpay, UPI & 3DS Support:** Allows `https://*.razorpay.com` checkout iframes and handles bank 3DS / NetBanking popups cleanly via `WebChromeClient.onCreateWindow`; intercepts `upi://`, `tez://`, `phonepe://`, `paytmmp://`, `bhim://`, `gpay://`, and sanitized `intent://` links to launch installed UPI apps (with `<queries>` visibility declared for Android 11+).
- **PDF Receipts & File Uploads:**
  - Supports `<input type="file">` image selection (`admin-menu.html`) via `WebChromeClient.onShowFileChooser`.
  - Captures client-generated `blob:` PDF downloads from jsPDF (`receipt.html`) through a one-time-token-gated `@JavascriptInterface` restricted strictly to the trusted `college-canteen-frontend-beta.vercel.app` HTTPS origin, saves to `Downloads/CampusBite/` (`MediaStore.Downloads` on Android 10+), and opens the PDF via `FileProvider`.
- **Security Hardening:**
  - `usesCleartextTraffic="false"` and `@xml/network_security_config` enforce HTTPS with system certificates (`MIXED_CONTENT_NEVER_ALLOW`).
  - `allowBackup="false"` protects persisted Supabase Auth tokens and WebView cookies (`setAcceptThirdPartyCookies` enabled for Razorpay sessions).
  - `allowFileAccess="false"`, `allowFileAccessFromFileURLs="false"`, `allowUniversalAccessFromFileURLs="false"`, Safe Browsing enabled, and `setWebContentsDebuggingEnabled(false)` in all release builds.

---

## 2. Building a Debug APK Locally

### Prerequisites
- **Java Development Kit (JDK) 17**
- **Android SDK** (`Platform 35` and `Build-Tools 35.0.0`, set via `ANDROID_HOME` or `android/local.properties`)

### Build Commands (Windows PowerShell)
```powershell
cd android
.\gradlew.bat assembleDebug
```

### Build Commands (macOS / Linux)
```bash
cd android
chmod +x ./gradlew
./gradlew assembleDebug
```

The debug APK is generated at:
`android/app/build/outputs/apk/debug/app-debug.apk`

> **Note:** Debug builds use the automatic Android debug certificate and are only for local development/testing. Never distribute debug or unsigned APKs to users.

---

## 3. Generating Your Production Release Keystore

You need **one permanent signing keystore** to publish `com.radhethakur.campusbite`. Keep this `.jks` file backed up securely offline — Android requires **the exact same signing certificate and package ID** for every future update (`v1.0.1`, `v1.1.0`, `v2.0.0`). Never commit `.jks` files or passwords into Git.

Run `keytool` (included with JDK 17) outside your repository directory, e.g. in `C:\keys\` or `~/keys/`:

```powershell
mkdir C:\keys
keytool -genkeypair `
  -v `
  -keystore C:\keys\campusbite-release.jks `
  -alias campusbite `
  -keyalg RSA `
  -keysize 2048 `
  -validity 10000
```

Answer the prompts carefully and remember BOTH the **keystore password** and the **key password** (you can use the same strong password or distinct ones).

### Convert the Keystore to Base64
**Windows PowerShell:**
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\keys\campusbite-release.jks")) | Set-Clipboard
```

**macOS / Linux:**
```bash
base64 -i ~/keys/campusbite-release.jks | tr -d '\n'
```

*(Optionally confirm your local release build on your machine without committing secrets by setting env vars `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` and running `.\gradlew.bat assembleRelease`.)*

---

## 4. Configuring GitHub Repository Secrets

Open your GitHub repository: **Settings → Secrets and variables → Actions → New repository secret** and add these **4 exact secrets**:

| Secret Name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Single-line Base64 output from Step 3 |
| `ANDROID_KEYSTORE_PASSWORD` | Password used for `campusbite-release.jks` |
| `ANDROID_KEY_ALIAS` | `campusbite` (or the `-alias` you chose) |
| `ANDROID_KEY_PASSWORD` | Key password for the alias |

`.github/workflows/android-release.yml` refuses to build or publish an unsigned APK if any of these four secrets are missing.

---

## 5. Automated Semantic Versioning & Release Pipeline

`.github/workflows/android-release.yml` automatically triggers whenever a semantic version tag matching `v*.*.*` (`v1.0.0`, `v1.0.1`, `v1.1.0`, `v2.0.0`, etc.) is pushed:

1. **Semantic Version Mapping:**
   - Tag `vMAJOR.MINOR.PATCH` sets:
     - `versionName` = `MAJOR.MINOR.PATCH`
     - `versionCode` = `MAJOR * 1,000,000 + MINOR * 1,000 + PATCH`
   - Examples: `v1.0.0` → `1000000`, `v1.0.1` → `1000001`, `v1.1.0` → `1001000`, `v2.0.0` → `2000000`.
2. **Checks & Signed Build:** Runs `node scripts/verify-static.mjs`, decodes the keystore strictly into `$RUNNER_TEMP`, and executes `./gradlew --no-daemon assembleRelease` with R8 code & resource shrinking enabled.
3. **Verification & Checksum:** Verifies the APK signature via Android SDK `apksigner verify --verbose --print-certs`, inspects `aapt2 dump badging`, outputs `CampusBite-v<VERSION>.apk`, and generates `CampusBite-v<VERSION>.apk.sha256`.
4. **Cleanup & Release Publishing:** Deletes the temporary keystore from `$RUNNER_TEMP` (`if: always()`), creates the GitHub Release, generates release notes, and attaches both the signed `.apk` and `.apk.sha256` files.

A companion workflow (`.github/workflows/android-ci.yml`) runs `assembleDebug` and `lintDebug` on PRs and pushes to `main` touching `android/` or workflow files.

---

## 6. Exact Commands to Publish Your First Release (`v1.0.0`)

After configuring the 4 GitHub Secrets above:

```powershell
# 1. Stage and commit the Android & workflow changes (never add *.jks files!)
git status
git add .
git commit -m "Add CampusBite Android wrapper and automated APK release pipeline"
git push origin main

# 2. Tag semantic release v1.0.0 and push the tag to trigger GitHub Actions
git tag v1.0.0
git push origin v1.0.0
```

Watch progress in your GitHub repository under the **Actions** tab. Once green (~2–3 minutes), the signed APK and `.sha256` file appear automatically under **Releases**.

### Publishing Future Updates (`v1.0.1`, `v1.1.0`, `v2.0.0`)
```powershell
git add .
git commit -m "Release v1.0.1 updates"
git push origin main
git tag v1.0.1
git push origin v1.0.1
```

---

## 7. How Users Download, Verify & Update the APK

1. Open the GitHub Releases page: `https://github.com/radhethakur-07/college-canteen/releases/latest`
2. Download `CampusBite-v<VERSION>.apk` onto your Android device (Android 7.0+).
3. *(Optional integrity check)* Verify the file hash matches `CampusBite-v<VERSION>.apk.sha256`:
   ```powershell
   Get-FileHash .\CampusBite-v1.0.0.apk -Algorithm SHA256
   ```
4. Tap the downloaded `.apk` file. If Android prompts **For your security, your phone currently isn't allowed to install unknown apps from this source**, enable it once for your browser / Files app and tap **Install**.
5. **Installing Updates:** Because every release uses `com.radhethakur.campusbite`, the same signing keystore, and an increasing `versionCode`, users simply download the newer `CampusBite-v*.apk` and tap **Update** — preserving existing login sessions cleanly.
