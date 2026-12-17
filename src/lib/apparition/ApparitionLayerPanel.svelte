<script lang="ts">
  /**
   * Inspector for Apparition 3D layers: a Forge Specter, a Stage of several
   * objects, or a system made in Apparition Studio. The Studio, the library
   * and the Stage outliner live here and never on GPU Shader layers.
   */
  import GPULayerPanel from '../components/GPULayerPanel.svelte';
</script>

<div data-help-page="apparition-3d">
  <GPULayerPanel kind="apparition" />
</div>
