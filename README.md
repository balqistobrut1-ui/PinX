# PINX

Native Android inspiration feed built with Kotlin and Jetpack Compose.

## Current build: 0.1.0
- Dark Pinterest-inspired interface and two-column staggered grid
- Search that updates the Home feed using demo pin metadata
- Explore topic shortcuts
- Save/unsave pins and Saved tab
- Pin detail dialog and basic profile stats

## Stack
Kotlin 2.0.21, Android Gradle Plugin 8.7.3, Jetpack Compose Material 3, Coil.

## Build
Requires JDK 17 and Android SDK 35.

```bash
gradle assembleDebug
```

APK: `app/build/outputs/apk/debug/app-debug.apk`

## Roadmap
1. Room persistence for bookmarks and search history
2. Real image/GIF search provider integration
3. Short-video pins with autoplay while visible
4. Personalized ranking and related pins
5. Account, settings and moderation controls

Live search providers and video feeds are not wired yet; current content is demo data.
