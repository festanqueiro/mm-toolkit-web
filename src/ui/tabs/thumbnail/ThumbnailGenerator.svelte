<script lang="ts">
  import { reselectHint } from "../../../engine/history";
  import { VIDEO_EXTENSIONS } from "../../../engine/media-kind";
  import { LOGO_MODES, type LogoMode } from "../../../engine/thumbnail/pixels";
  import { BADGE_MAX, thumbRequirements } from "../../../engine/thumbnail/rules";
  import { SWATCHES } from "../../../engine/thumbnail/template";
  import { formatTimestamp } from "../../../engine/time";
  import { pickFiles } from "../../../io/pick";
  import Icon from "../../Icon.svelte";
  import DropZone from "../../components/DropZone.svelte";
  import ExportFolder from "../../components/ExportFolder.svelte";
  import RailAction from "../../components/RailAction.svelte";
  import RailBlock from "../../components/RailBlock.svelte";
  import RailError from "../../components/RailError.svelte";
  import RailResults from "../../components/RailResults.svelte";
  import SetupSection from "../../components/SetupSection.svelte";
  import ToolLayout from "../../components/ToolLayout.svelte";
  import { openHistory } from "../../history.svelte";
  import { routes } from "../../routes";
  import { app } from "../../state.svelte";
  import FeedTile from "./FeedTile.svelte";
  import ThumbCanvas from "./ThumbCanvas.svelte";
  import { thumbnail as st } from "./state.svelte";

  $effect(() => {
    if (app.settingsLoaded) st.restore();
  });

  const subtitle = routes.find((r) => r.path === "thumbnail")!.subtitle;
  const videoAccept = VIDEO_EXTENSIONS.join(",");
  const logoAccept = "image/*,.png,.jpg,.jpeg,.webp,.gif,.svg";
  const MODE_LABELS: Record<LogoMode, string> = { original: "Original", white: "White", black: "Black" };
  const sourceOk = $derived(st.source?.ok === true);
  const req = $derived(thumbRequirements({ sourceOk, outputOk: st.folder.ok, running: st.running }));

  async function chooseSource() {
    const picked = await pickFiles({ accept: videoAccept });
    if (picked.files[0]) await st.setSource(picked.files[0].file);
  }
  async function chooseLogo() {
    const picked = await pickFiles({ accept: logoAccept });
    if (picked.files[0]) await st.setLogo(picked.files[0].file);
  }
  const dropped = (handler: (file: File) => Promise<void>) => (transfer: DataTransfer) => {
    const file = transfer.files[0];
    if (file) void handler(file);
  };

  function textInput(key: "title" | "badge" | "subtitle") {
    return (event: Event & { currentTarget: HTMLInputElement }) => {
      const kept = st.setText(key, event.currentTarget.value);
      if (kept !== event.currentTarget.value) event.currentTarget.value = kept;
    };
  }
</script>

<ToolLayout title="YouTube Thumbnail Generator" {subtitle} icon="image">
  {#snippet setup()}
    <SetupSection title="Source">
      <DropZone title="Source video" filled={sourceOk} disabled={st.running} ondropped={dropped((f) => st.setSource(f))}>
        {#snippet icon()}<span class="tile" aria-hidden="true"><Icon name="movie" size={26} /></span>{/snippet}
        {#if st.source}
          <span class="zone-file" title={st.source.file.name}>{st.source.file.name}</span>
          <p class="status" class:ok={sourceOk} class:warn={!st.source.checking && !sourceOk} data-testid="source-status">
            {st.source.checking ? "Checking…" : st.source.message}
          </p>
        {:else}
          <span class="zone-hint" class:reselect={st.pendingSource} data-testid="source-hint">{st.pendingSource ? reselectHint([st.pendingSource]) : "Drop a video here"}</span>
        {/if}
        {#snippet actions()}
          <button type="button" class="btn" disabled={st.running} onclick={chooseSource}>Choose…</button>
        {/snippet}
      </DropZone>
      {#if sourceOk}
        <div class="scrub">
          <button type="button" class="btn" aria-label="Previous frame" onclick={() => st.step(-1)}>◀︎</button>
          <input
            type="range"
            class="range"
            aria-label="Frame position"
            min="0"
            max={st.duration}
            step="any"
            value={st.time}
            oninput={(e) => st.seek(Number(e.currentTarget.value))}
          />
          <button type="button" class="btn" aria-label="Next frame" onclick={() => st.step(1)}>▶︎</button>
          <span class="time" data-testid="frame-time">{formatTimestamp(st.time)}</span>
        </div>
      {/if}
    </SetupSection>

    <SetupSection title="Frame">
      <ThumbCanvas />
      <div class="row">
        <label class="label" for="thumb-zoom">Zoom</label>
        <input
          id="thumb-zoom"
          type="range"
          class="range"
          min="100"
          max="300"
          step="1"
          disabled={!st.frame}
          value={Math.round(st.crop.zoom * 100)}
          oninput={(e) => st.setCrop({ ...st.crop, zoom: Number(e.currentTarget.value) / 100 })}
        />
        <span class="time">{Math.round(st.crop.zoom * 100)} %</span>
        <button type="button" class="btn" disabled={!st.frame} onclick={() => st.setCrop({ zoom: 1, panX: 0, panY: 0 })}>Reset</button>
      </div>
      <p class="hint">Drag the picture to choose what shows.</p>
    </SetupSection>

    <SetupSection title="Logo">
      <DropZone title="Logo" filled={!!st.logo} disabled={st.running} ondropped={dropped((f) => st.setLogo(f))}>
        {#snippet icon()}<span class="tile" aria-hidden="true"><Icon name="image" size={26} /></span>{/snippet}
        {#if st.logoStatus}
          {#if st.logo}<span class="zone-file" title={st.logo.name}>{st.logo.name}</span>{/if}
          <p class="status" class:ok={st.logoStatus.ok} class:warn={!st.logoStatus.ok} data-testid="logo-status">{st.logoStatus.message}</p>
        {:else}
          <span class="zone-hint">Drop a logo (PNG with transparency works best)</span>
        {/if}
        {#snippet actions()}
          <button type="button" class="btn" disabled={st.running} onclick={chooseLogo}>Choose…</button>
          {#if st.logo}<button type="button" class="btn" disabled={st.running} onclick={() => st.setLogo(null)}>Remove</button>{/if}
        {/snippet}
      </DropZone>
      {#if st.logoNote}<p class="hint" data-testid="logo-note">{st.logoNote}</p>{/if}
      <fieldset class="modes">
        <legend>Logo colour</legend>
        {#each LOGO_MODES as mode (mode)}
          <label class="check">
            <input type="radio" name="logo-mode" value={mode} checked={st.logoMode === mode} onchange={() => st.setLogoMode(mode)} />
            <span>{MODE_LABELS[mode]}</span>
          </label>
        {/each}
      </fieldset>
    </SetupSection>

    <SetupSection title="Text">
      <div class="fields">
        <label class="label" for="thumb-title">Title</label>
        <input id="thumb-title" class="input" placeholder="Artist name" value={st.text.title} oninput={textInput("title")} />
        <label class="label" for="thumb-badge">Badge</label>
        <input id="thumb-badge" class="input" placeholder="LIVE DJ SET" maxlength={BADGE_MAX} value={st.text.badge} oninput={textInput("badge")} />
        <label class="label" for="thumb-subtitle">Subtitle</label>
        <input id="thumb-subtitle" class="input" placeholder="Event name 2026" value={st.text.subtitle} oninput={textInput("subtitle")} />
      </div>
    </SetupSection>

    <SetupSection title="Style">
      <div class="swatches" role="group" aria-label="Badge colour">
        {#each SWATCHES as colour (colour)}
          <button
            type="button"
            class="swatch"
            class:selected={st.badgeColour === colour}
            style:background={colour}
            aria-label={`Badge colour ${colour}`}
            aria-pressed={st.badgeColour === colour}
            onclick={() => st.setBadgeColour(colour)}
          ></button>
        {/each}
        <input type="color" class="picker" aria-label="Custom badge colour" value={st.badgeColour.toLowerCase()} oninput={(e) => st.setBadgeColour(e.currentTarget.value)} />
      </div>
      <label class="check">
        <input type="checkbox" checked={st.boost} onchange={(e) => st.setBoost(e.currentTarget.checked)} />
        <span>Boost colours</span>
      </label>
    </SetupSection>
  {/snippet}

  {#snippet rail()}
    <RailBlock title="Preview">
      <FeedTile />
    </RailBlock>
    <RailBlock title="Export">
      <div class="stack">
        <span class="label" id="thumb-export-label">Export folder</span>
        <ExportFolder folder={st.folder} disabled={st.running} downloads="Thumbnails are saved to your browser's Downloads folder." labelId="thumb-export-label" />
      </div>
    </RailBlock>
  {/snippet}

  {#snippet action()}
    <RailAction
      progress={st.progress}
      running={st.running}
      cancelling={false}
      warnings={st.warnings}
      requirement={req}
      label="Export Thumbnail"
      progressLabel="Thumbnail export progress"
      onstatus={st.lastJobId && !st.running ? () => openHistory(st.lastJobId) : null}
      onclear={() => st.clear()}
      oncancel={() => {}}
      onstart={() => st.exportThumbnail()}
    />
  {/snippet}

  {#snippet after()}
    <RailError title="Thumbnail export failed" failure={st.failure} ondismiss={() => (st.failure = null)} />
    <RailResults results={st.results} savedTo={st.savedTo} historyId={st.lastJobId} />
  {/snippet}
</ToolLayout>

<style>
  .scrub,
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 10px;
  }
  .range {
    flex: 1;
    min-width: 0;
  }
  .time {
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    min-width: 4.5em;
    text-align: right;
  }
  .label {
    font-weight: 600;
  }
  .hint {
    margin: 6px 0 0;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .fields {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 8px 12px;
    align-items: center;
  }
  .modes {
    display: flex;
    gap: 16px;
    margin: 10px 0 0;
    padding: 0;
    border: 0;
  }
  .modes legend {
    font-weight: 600;
    margin-bottom: 6px;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-bottom: 10px;
  }
  .swatch {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    border: 1px solid var(--border);
    cursor: pointer;
    padding: 0;
  }
  .swatch.selected {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .picker {
    width: 40px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: none;
  }
  .stack {
    display: grid;
    gap: 8px;
  }
</style>
