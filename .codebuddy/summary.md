# Project Summary

## Overview

This project appears to be a language-learning application centered on daily vocabulary and idioms. Its frontend is built with React and TypeScript, and it includes screens and supporting modules for language content, pronunciation, speech, notifications, usage tracking, and Firebase integration. A small TypeScript server layer provides translation and text-to-speech functionality.

## Languages, Frameworks, and Main Libraries

- **TypeScript** — used for the frontend, server code, and application logic.
- **TSX / React** — used to build the application interface and reusable components.
- **Vite** — frontend development and build tooling.
- **Firebase** — configured in the project, with a client integration and Firestore security rules.
- **Capacitor** — configured for native-app integration.
- **CSS** — application styling is in `src/data/index.css`.
- **ESLint** — configured for code-quality checks.

The dependency details and exact library versions are specified in `package.json`.

## Purpose and Main Functionality

The project appears to help users learn languages through daily words and idioms. The source tree includes:

- Application screens and UI components.
- Data catalogs for languages, daily vocabulary, and idioms.
- Speech and pronunciation utilities.
- Notification and usage-tracking modules.
- Firebase client integration.
- Server-side translation and text-to-speech modules.

This description is inferred from filenames and project structure; the available file listing does not expose the implementation details or full documentation.

## Build, Configuration, and Project Files

- `/package.json` — project metadata, dependencies, and available scripts.
- `/vite.config.ts` — Vite configuration.
- `/tsconfig.json` — TypeScript configuration.
- `/eslint.config.mjs` — ESLint configuration.
- `/capacitor.config.json` — Capacitor configuration.
- `/firebase-applet-config.json` — Firebase app configuration.
- `/firebase-blueprint.json` — Firebase-related project configuration.
- `/firestore.rules` — Firestore security rules.
- `/index.html` — HTML entry point used by the frontend build.
- `/metadata.json` — project or application metadata.
- `/server.ts` — server entry point.
- `/README.md` — project-level documentation and setup information.

## Source Code Directories

- `/src/` — main frontend application source.
  - `/src/App.tsx` — top-level application component.
  - `/src/main.tsx` — frontend entry point.
  - `/src/components/` — interface components, including error handling and language-learning screens.
  - `/src/data/` — language, vocabulary, and idiom data, along with application styles.
  - `/src/lib/` — Firebase, notifications, pronunciation, speech, and usage-tracking utilities.
- `/server/` — server-side functionality.
  - `/server/translator.ts` — translation-related module.
  - `/server/tts.ts` — text-to-speech module.

## Documentation

- `/README.md` is the documentation file visible in the project listing. It is the likely starting point for project setup, usage, and development instructions.