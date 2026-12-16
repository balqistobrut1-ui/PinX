# PINX

Native Android inspiration feed built with Kotlin and Jetpack Compose.

## Current development: 0.3.0
- Dark Pinterest-inspired UI with a two-column staggered pin grid
- Live image search and fresh feed using the Danbooru read API
- Search terms update the Home feed
- Safe-only provider query: `rating:g` is always enforced by the app
- Automatic pagination as the user scrolls
- Manual feed refresh, loading state and retry state
- Persistent recent search history (up to 20 terms)
- Persistent saved post IDs
- Explore topic shortcuts and pin detail view

## Build
Requires JDK 17 and Android SDK 35.

```bash
gradle assembleDebug
```

## Media provider
PINX currently reads public post metadata from the Danbooru API:
- `GET /posts.json`
- Query terms are sent as tags
- The app enforces `rating:g` and ignores user-supplied rating overrides
- Only image formats (JPG, JPEG, PNG, GIF and WebP) are displayed

Provider documentation: https://shima.donmai.us/wiki_pages/api%3Aposts

## Current limitations
- GIF animation decoding and short-video playback are not wired yet.
- Saved IDs persist, but the saved-post cache still needs to store full pin metadata for display after app restart.
- Related-pin ranking, collections and content settings remain in development.
- The provider's availability, moderation and tag quality are external dependencies.

## Next milestones
1. Cache complete saved pin records and add collections
2. Add GIF playback and short-video pins with visible-item autoplay
3. Add related-pin recommendations and stronger moderation controls
4. Add age-aware content settings before any expanded content modes
