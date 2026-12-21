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

The GitHub Actions workflow creates a debug APK with an increasing version code. It caches the generated debug signing key and refreshes the cache twice a week, so new APKs use the same signature without requiring signing secrets.

This debug APK is for direct testing and installation, not Google Play distribution. The previous workflow used a temporary signing key that cannot be reused. Android may require uninstalling that old build once to switch to the cached key; after that, new APKs can be installed directly over the previous version.
