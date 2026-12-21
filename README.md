<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/3c47b323-07f8-4a1a-ac1b-6ddc33b2d01e

## Run Locally

**Prerequisites:**  Node.js


++Hoss

1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Android APK updates

The GitHub Actions workflow creates a signed release APK with a version code that increases on each workflow run. Add these repository Actions secrets so every APK uses the same signing key:

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Create a keystore locally with `keytool -genkeypair -v -keystore linguadaily-release.jks -alias linguadaily -keyalg RSA -keysize 2048 -validity 10000`. On Windows PowerShell, convert it to Base64 with `[Convert]::ToBase64String([IO.File]::ReadAllBytes("linguadaily-release.jks"))` and save that value as `ANDROID_KEYSTORE_BASE64`. Store the alias and passwords as the other secrets. Never commit the keystore or its passwords.

The previous workflow produced debug APKs signed with a temporary GitHub Actions key, which cannot be reused for updates. Android will require uninstalling that old build once to switch to the new persistent release key. After that migration, install each new APK directly over the previous version.
