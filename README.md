# PINX

Native Android inspiration feed built with Kotlin and Jetpack Compose.

## Current build: 0.2.0
- Dark Pinterest-inspired UI with a two-column staggered pin grid
- Search and Explore topic shortcuts
- Persistent saved pins using Preferences DataStore
- Persistent recent search history (up to 20 terms), shown as tappable chips
- Saved and Profile tabs
- Pin detail dialog

## Build
Requires JDK 17 and Android SDK 35.

```bash
gradle assembleDebug
```

APK: `app/build/outputs/apk/debug/app-debug.apk`

## Current limitation
Search currently filters bundled demo metadata only. It does not yet call a live image/GIF/video provider. Search terms with no demo matches show an honest empty state rather than fabricated search results.

## Next milestones
1. Connect a real image/GIF provider with user-supplied API credentials
2. Add short-video pins and visible-item autoplay
3. Add pagination, related-pin ranking and pull-to-refresh
4. Add media moderation and 18+ access controls where applicable
