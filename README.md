# SillyTavern Mobile

An Android app that runs the real [SillyTavern](https://github.com/SillyTavern/SillyTavern) server on your phone
and puts a cleaner, phone-first chat interface on top of it. No computer, Termux or command line needed.
The full SillyTavern UI is still one tap away (Settings → Advanced → Open full SillyTavern) for extensions and anything else
the mobile view doesn't cover.

This is an unofficial, community project; it isn't made or supported by the SillyTavern team.
Please report problems here, not to them.

## Install
Needs Android 8 or newer on a 64-bit ARM phone (nearly every phone from the last several years).

Open the latest release on the **Releases** page on your phone, download `SillyTavern-mobile-N.apk`, and open it.
Android will ask you to allow installs from your browser or file manager the first time.
New builds install over old ones and keep your characters, chats and settings.

The first launch unpacks about 300 MB and takes a minute or two. Later launches take a few seconds.

## What's in the mobile view
- Characters: grid or list view, sort by recent or A–Z, search, sharp thumbnails, card import (PNG, JSON, YAML, CHARX, BYAF)
- Create (next to Import): new characters (unfinished ones are kept as drafts), the full editor for existing characters (also by long-pressing a character), groups, lorebooks (entries with keywords, position, depth, chance), presets with their prompt list (reorder, add, in-chat prompts) and a Save preset button, regex scripts, personas
- Group chats: create and edit groups, mute members, reply order (natural, in order, take turns, you choose), "Choose who replies", one card or all members' cards
- Regex scripts: SillyTavern's Regex extension (global, preset and character scripts, display-only and prompt-only, depth limits, try-it box); scripts that come with a card or preset run only after you allow them
- Character pictures (off until turned on): emotion images picked per reply (by the model or from words), character backgrounds per chat, and RisuAI-style `{{img::name}}` / `{{bg::name}}` pictures in messages; uses SillyTavern's sprite folders, so CHARX and RisuAI cards bring theirs
- Memory summary (off until turned on; offered when a chat outgrows the context): older messages are summarised and sent instead, stored like SillyTavern's Summarize so the full UI uses it too
- Backup: one .zip of all your data (same layout as SillyTavern's own backup), restore it in the app, and undo the last restore
- Picture attachments for models that can see images (shrunk before sending; tap to view full screen)
- Interactive messages: buttons, sliders, text and password fields, checkboxes, dropdowns and text fields in replies work; changes wait for a ✅ and are saved into the message, with a [Chose: …] line added to your next message. Optional sandboxed apps (```html blocks with scripts; no network or app access) and editable prompt guides
- Scenario Crafter (chat → ⋯ menu): writes a fresh opening, a new version of the last reply, or a plot twist from tropes, moods, twists or your own idea, with tone, context options and an optional scenario note kept in the prompt. Ported from the [Scenario Crafter](https://github.com/mokimoko/SillyTavern-ScenarioCrafter) extension by mokimoko (see Credits)
- Full UI round trip: "Open this chat in full SillyTavern" (chat → ⋯ menu) opens the same chat there, for extensions and anything else; the "Mobile view" button saves and brings you back to that chat
- Gibberish guard: stops a reply as soon as it turns into multilingual "token soup" or loops the same phrases, keeps the good part and offers to try again
- On-device models: run a small .gguf model on the phone with the bundled llama.cpp (Settings → Connection → On this phone); pick a file or download one from Hugging Face, no key or internet needed while chatting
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

## Privacy and security
- Everything stays on your phone: characters, chats and API keys live in the app's private storage. Messages go only to the AI provider you choose (or nowhere, with an on-device model).
- The SillyTavern server listens only on `127.0.0.1` and requires a random password made for each install, so other apps on the phone can't read your data through it.
- Model replies are sanitised before they are shown. Optional "apps" in replies run in a sandbox with no network and no access to the app.
- Regex scripts that come inside a card or preset run only after you allow them.
- Backups go to Downloads/SillyTavern. API keys are left out unless you tick the box, so be careful where you share a backup that includes them.

## How it works
- `android/` – a small Kotlin app: a foreground service starts Node.js and SillyTavern on `127.0.0.1:18000`, and a WebView shows the UI.
- `mobile-ui/` – the phone interface (plain ES modules, no build step), served by SillyTavern at `/mobile/`.
- On-device models use `llama-server` from Termux's llama.cpp package, started on `127.0.0.1:18081` when needed.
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
Release builds are signed with a key from the environment (`STM_KEYSTORE_FILE`, `STM_KEYSTORE_PASSWORD`, `STM_KEY_ALIAS`, `STM_KEY_PASSWORD`);
in CI these come from repository secrets. A build signed with your own key can't install over the official releases
(Android requires the same key), so uninstall first or use a different package name.

## Credits
- [SillyTavern](https://github.com/SillyTavern/SillyTavern) by the SillyTavern team (AGPL-3.0): the server and full UI this app runs.
- [Scenario Crafter](https://github.com/mokimoko/SillyTavern-ScenarioCrafter) by mokimoko (© 2026 nrahis, MIT): the scenario prompts, tropes, moods, tones and plot twists in `mobile-ui/scenario-crafter/` and the prompt design in `mobile-ui/scenario.js` come from this extension. Its licence is in `mobile-ui/scenario-crafter/LICENSE.txt`. The scenario note uses the extension's own chat key, so the extension in the full UI and this port understand each other's notes.
- Node.js and llama.cpp builds from [Termux](https://github.com/termux/termux-packages).

SillyTavern is AGPL-3.0; this project is too.
