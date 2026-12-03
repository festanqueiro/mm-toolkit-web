<script lang="ts">
  /** The thumbnail at YouTube feed size with a mock video-length label, to judge it at real size. */
  import { thumbnail as st } from "./state.svelte";

  const W = 320;
  const H = 180;
  let canvas: HTMLCanvasElement | undefined = $state();

  $effect(() => {
    void st.previewTick;
    const source = st.previewCanvas;
    const ctx = canvas?.getContext("2d");
    if (!ctx || !source) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, W, H);
    // YouTube-style length label (content, not UI chrome).
    ctx.font = "600 11px system-ui, sans-serif";
    const label = "1:01:03";
    const w = ctx.measureText(label).width + 8;
    ctx.fillStyle = "rgba(0,0,0,0.8)";
    ctx.beginPath();
    ctx.roundRect(W - w - 6, H - 22, w, 16, 3);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(label, W - w - 2, H - 14);
  });
</script>

<canvas bind:this={canvas} class="tile" width={W} height={H} data-testid="feed-tile">Thumbnail at YouTube feed size</canvas>

<style>
  .tile {
    display: block;
    width: 100%;
    max-width: 320px;
    height: auto;
    aspect-ratio: 16 / 9;
    border-radius: 8px;
  }
</style>
