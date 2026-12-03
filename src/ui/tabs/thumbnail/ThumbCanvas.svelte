<script lang="ts">
  /** The live thumbnail at full output size, scaled to the column. Drag pans the photo. */
  import { coverRect, clampCrop } from "../../../engine/thumbnail/layout";
  import { THUMB_H, THUMB_W } from "../../../engine/thumbnail/template";
  import { thumbnail as st } from "./state.svelte";

  let canvas: HTMLCanvasElement | undefined = $state();
  let badgeBox = $state("");
  let frameId = 0;

  $effect(() => {
    // Touch everything the drawing depends on, so any change schedules a redraw.
    const scene = st.scene;
    const ready = st.fontsReady;
    if (!canvas || !ready) return;
    cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(() => {
      const ctx = canvas!.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      const layout = st.render(ctx);
      void scene;
      const b = layout.badge?.box;
      badgeBox = b ? [b.x, b.y, b.w, b.h].join(",") : "";
      st.previewCanvas = canvas!;
      st.previewTick++;
    });
    return () => cancelAnimationFrame(frameId);
  });

  let drag: { x: number; y: number; panX: number; panY: number; id: number } | null = null;

  function down(event: PointerEvent) {
    if (!st.frame || !canvas) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, panX: st.crop.panX, panY: st.crop.panY, id: event.pointerId };
  }

  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId || !st.frame || !canvas) return;
    const scale = THUMB_W / canvas.clientWidth;
    const { width, height } = st.frame;
    const r = coverRect(width, height, st.crop);
    // Moving the photo by d output px moves the source window by d·sw/W source px.
    const slackX = (width - r.sw) / 2;
    const slackY = (height - r.sh) / 2;
    const dx = (event.clientX - drag.x) * scale;
    const dy = (event.clientY - drag.y) * scale;
    st.setCrop(
      clampCrop({
        zoom: st.crop.zoom,
        panX: slackX > 0 ? drag.panX - (dx * r.sw) / THUMB_W / slackX : 0,
        panY: slackY > 0 ? drag.panY - (dy * r.sh) / THUMB_H / slackY : 0,
      }),
    );
  }

  function up(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = null;
  }
</script>

<canvas
  bind:this={canvas}
  class="thumb"
  class:draggable={!!st.frame}
  width={THUMB_W}
  height={THUMB_H}
  data-testid="thumb-canvas"
  data-badge-box={badgeBox || undefined}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>Thumbnail preview</canvas>

<style>
  .thumb {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 9;
    border-radius: 8px;
    background: var(--surface-2, transparent);
    touch-action: none;
  }
  .draggable {
    cursor: grab;
  }
  .draggable:active {
    cursor: grabbing;
  }
</style>
