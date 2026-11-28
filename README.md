# SillyTavern Mobile

An Android app that runs the real [SillyTavern](https://github.com/SillyTavern/SillyTavern) server on your phone
and puts a cleaner, phone-first chat interface on top of it. The full SillyTavern UI is still one tap away
(Settings → Advanced → Open full SillyTavern) for groups, lorebooks, extensions and everything else.

## Install
Open the latest release on the **Releases** page on your phone, download `SillyTavern-mobile-N.apk`, and open it.
Android will ask you to allow installs from your browser or file manager the first time.
New builds install over old ones and keep your characters, chats and settings.

The first launch unpacks about 300 MB and takes a minute or two. Later launches take a few seconds.

## What's in the mobile view
- Characters: grid or list view, sort by recent or A–Z, search, sharp thumbnails, card import (PNG, JSON, YAML, CHARX, BYAF)
- Create (next to Import): new characters, groups, lorebooks (entries with keywords, position, depth, chance), presets with their prompt list (reorder, add, in-chat prompts) and a Save preset button, regex scripts, personas
- Group chats: create and edit groups, mute members, reply order (natural, in order, take turns, you choose), "Choose who replies", one card or all members' cards
- Regex scripts: SillyTavern's Regex extension (global, preset and character scripts, display-only and prompt-only, depth limits, try-it box); scripts that come with a card or preset run only after you allow them
- Character pictures (off until turned on): emotion images picked per reply (by the model or from words), character backgrounds per chat, and RisuAI-style `{{img::name}}` / `{{bg::name}}` pictures in messages; uses SillyTavern's sprite folders, so CHARX and RisuAI cards bring theirs
- Memory summary (off until turned on; offered when a chat outgrows the context): older messages are summarised and sent instead, stored like SillyTavern's Summarize so the full UI uses it too
- Backup: one .zip of all your data (same layout as SillyTavern's own backup), restore it in the app, and undo the last restore
- Picture attachments for models that can see images (shrunk before sending; tap to view full screen)
- Interactive messages: buttons, sliders, text and password fields, checkboxes, dropdowns and text fields in replies work; changes wait for a ✅ and are saved into the message, with a [Chose: …] line added to your next message. Optional sandboxed apps (```html blocks with scripts; no network or app access) and editable prompt guides
- Gibberish guard: stops a reply as soon as it turns into multilingual "token soup", keeps the good part and offers to try again
- Optional separate model for "Write my reply for me"
- Chat with streaming, swipes (swipe the last reply sideways, or use the arrows), edit, delete, regenerate, continue, branch, and "write my reply"
- Chat tree: every saved chat and swipe of a character as one zoomable tree; tap a message to preview it, jump to it, or continue from there as a new branch
- Chat list per character: new, export (.jsonl or .txt to Downloads/SillyTavern), import (.jsonl, plus .json from Agnai, CAI Tools, oobabooga, RisuAI, Kobold Lite), open, rename, delete
- Character editor: name, picture, description, greetings (including alternatives), personality, scenario, example dialogue, system prompt override, post-history instructions, character note, tags; export as .png card or .json
- Personas: create, pick, edit
- Presets: pick, adjust the common samplers, save
- Connection: OpenRouter or any OpenAI-compatible API (base URL + key + model); per-model OpenRouter provider choice and a filter for compressed versions
- Advanced: more samplers, the preset's prompt list, utility prompts (impersonation, continue, empty message, formats), custom API body/headers, server log

Lorebooks are applied with basic keyword matching in the mobile view.
For exact SillyTavern behaviour (recursion, budgets, timed effects) use the full UI.

## How it works
- `android/` – a small Kotlin app: a foreground service starts Node.js and SillyTavern on `127.0.0.1:18000`, and a WebView shows the UI.
- Node.js comes from Termux's Android build (`scripts/fetch_termux_node.py`); the executable ships as `libnode.so` so Android allows running it.
- `scripts/prepare_st.sh` downloads SillyTavern (pinned by `ST_VERSION`), applies small patches (`scripts/patch_st.mjs`), adds `mobile-ui/`, installs dependencies and zips it into the APK.
- `.github/workflows/build.yml` builds the APK, boots it in an Android emulator as a smoke test, and publishes a release.

## Updating SillyTavern
Change `ST_VERSION` in `scripts/prepare_st.sh` and push. If a patch in `patch_st.mjs` no longer applies, the build fails and says which one.

## Building locally
Needs Node 20+, Python 3, zip, JDK 17, Gradle 8.10 and the Android SDK:
```
bash scripts/prepare_st.sh
cd android && gradle assembleRelease
```

SillyTavern is AGPL-3.0; this project is too.
