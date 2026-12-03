# Five days on Wikipedia: four sandbox profiles

Make a short narrated MP4 covering five completed UTC days. One Agent needs network access. The other three use software already installed in their ActorTemplates. **Whisper transcribes speech; Piper generates the voice.** Whisper is optional if captions are not needed.

## Configure the Actors

Use an enabled [Substrate connection](../../docs/substrate-sandbox.md) and the Agents sandbox. Prepare the following templates in the connection's Atespace, each with the sandbox daemon and a writable workspace. The names in [profiles.json](profiles.json) are example template names; replace them with yours. Mount no n8n or control-plane credentials inside the Actors.

| Agent | Template contents | Workspace egress | Input → output |
| --- | --- | --- | --- |
| Research | Python 3 or curl, CA trust | TLS to `en.wikipedia.org:443` only | UTC dates → `stories.json` |
| Cards | Python, Pillow and a licensed font | None | `stories.json` → `01.png` … `05.png` |
| Voice | Piper, a licensed voice and its config; optionally Whisper and local model weights | None | `stories.json` → `01.wav` … `05.wav`, optional captions |
| Render | FFmpeg with H.264/AAC encoding and ffprobe | None | five cards + five WAVs → `digest.mp4` |

Set `N8N_AGENTS_SUBSTRATE_PROFILES` to the **JSON contents** of `profiles.json` on each n8n process and restart. This list supplies software choices only. In **Agent builder → Build → Actor configuration → Configure Actor**, choose a template for each Agent. For Research, enter `en.wikipedia.org` in the egress field. For Cards, Voice and Render, leave the field empty for offline use. These are choices for this production, not template restrictions: any of the four Agents can instead use `*` or a list of [hostname patterns](../../docs/substrate-sandbox.md#per-agent-workspace-profiles). Apply the configuration and publish each Agent.

Create a fifth Agent as producer and configure the four Agents above as its sub-agents. Enable sandbox file exchange (`137_agent_sandbox_files`). To run Cards and Voice concurrently, enable Agent background tasks and use background delegation for these two steps. Give the producer no external tools it does not need. An Actor's egress policy governs commands **inside that Actor**; the model provider, workflow tools and integrations run separately.

## Run the production

1. **Research.** Use the five days ending yesterday, UTC. For each day request the English Wikipedia page `Portal:Current events/YYYY Month D` through `https://en.wikipedia.org/w/api.php`. Use `action=query`, `format=json`, `prop=revisions`, `rvprop=ids|timestamp|content` and `rvslots=main`; send an identifying Wikimedia User-Agent. This is an editorial digest of current events, not a count of all Wikipedia edits. Pick one notable, sourced event per day. Write `outputs/stories.json` with `date`, `headline`, `narration`, and `source` (a revision permalink) per scene. Flag missing pages or insufficient evidence instead of inventing an event. Use original summaries and retain attribution.
2. **Fork.** Delegate Cards and Voice in parallel. Pass the returned `stories.json` **file ID** to both children. Have each call `import_files`; use the returned local input path. Cards generates five 1280×720 PNG title cards with a headline, date and source credit. Voice synthesizes the same five narration strings with its preloaded Piper voice. Optionally run Whisper on the WAVs for timed captions. Both children write under `outputs/` and return file IDs to the producer.
3. **Join.** Wait for both children and verify that every date has one card and one audio track. Pass the ten file IDs to Render, which imports them into its own workspace. A path such as `outputs/01.png` in Cards does **not** exist in Render. Keep the assets within the instance file-transfer limits.
4. **Render.** For each scene, run the following with the paths returned by `import_files` (shown here for scene 01). Use fixed local clip names in chronological order for the concat list.

   ```sh
   ffmpeg -y -loop 1 -framerate 25 -i inputs/01.png -i inputs/01.wav \
     -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 -ac 1 -shortest clip01.mp4
   # After all five clips: clips.txt contains one line per clip, e.g. file 'clip01.mp4'.
   mkdir -p outputs
   ffmpeg -y -f concat -safe 1 -i clips.txt -c copy -movflags +faststart outputs/digest.mp4
   ffprobe -v error -show_entries stream=codec_type,codec_name:format=duration outputs/digest.mp4
   ```

5. **Deliver.** Return the MP4 file ID, the five source links and the date range. Confirm that playback includes all five scenes and audible narration. In a disposable run, also check that Wikipedia is reachable from Research and unreachable from Render, and that `ffmpeg -version` works in Render without a download. This recipe requires live templates, a model connection and Substrate; unit tests do not produce the final video.
